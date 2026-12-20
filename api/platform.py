"""Role-scoped standalone platform APIs. No external service is required."""
import csv
import asyncio
import contextlib
import logging
import hashlib
import io
import json
import os
import re
import secrets
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Literal, Optional
from urllib.parse import urlsplit

import bcrypt
from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, or_, update
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from api import mail
from models import (ActivityLog, Assignment, Course, FormationProfile, Module, Organization, Progress,
                    QuizAttempt, QuizQuestion, Team, Translation, User)
from models.config import GlobalConfig
from models.email_template import EmailTemplate
from api.content import SUPPORTED_LANGUAGES, SUPPORTED_TYPES, LangCode, localized, module_title, parse_content, content_version
from api.languages import ContentLangCode, UiLangCode, content_chain, lookup_chain, ui_language
from api.messages import has_language, message
from api.models import NativeAttempt, NativeProgress
from api.platform_models import (CourseException, CourseExam, EmailOutbox, ExamAttempt, ExamGrant, MediaAsset, Notification,
                                 ProfileCourse, QuestionVersion, TeamManager, UserSecurity, utcnow)
from api import exams

ROOT = Path(__file__).resolve().parents[1]
EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]+$")

# Models that carry their own organization_id column.
_DIRECTLY_SCOPED = (User, Team, Course, FormationProfile, QuizQuestion, ActivityLog, GlobalConfig, EmailTemplate)


def _entity_organization_id(session, model, row):
    """Resolve which Organization a row belongs to, including models scoped only via a join."""
    if model in _DIRECTLY_SCOPED:
        return row.organization_id
    if model in (Module, Assignment):
        course = session.get(Course, row.course_id)
        return course.organization_id if course else None
    if model in (Notification, EmailOutbox, MediaAsset, QuestionVersion, UserSecurity, Progress, QuizAttempt):
        target = session.get(User, row.user_id) if row.user_id is not None else None
        return target.organization_id if target else None
    if model is CourseException:
        if row.team_id is not None:
            team = session.get(Team, row.team_id)
            return team.organization_id if team else None
        target = session.get(User, row.user_id) if row.user_id is not None else None
        return target.organization_id if target else None
    if model is TeamManager:
        team = session.get(Team, row.team_id)
        return team.organization_id if team else None
    if model is ProfileCourse:
        profile = session.get(FormationProfile, row.profile_id)
        return profile.organization_id if profile else None
    return None


def get_org_config(session, organization_id):
    row = session.exec(select(GlobalConfig).where(GlobalConfig.organization_id == organization_id)).first() \
        if organization_id is not None else None
    return row or GlobalConfig(organization_id=organization_id)


def content_language(session, user, requested=None):
    """Course content language for `user`: an explicit ?lang= first, then course_lang → ui_lang →
    organization default → French (api/languages.content_chain)."""
    return content_chain(user, get_org_config(session, user.organization_id).default_lang if user else None, requested)


def make_admin_guard(current_user):
    def admin(user=Depends(current_user)):
        if user.role != "admin":
            raise HTTPException(403, "Administrator access required")
        return user
    return admin


def make_manager_guard(current_user):
    def manager(user=Depends(current_user)):
        if user.role not in ("manager", "admin"):
            raise HTTPException(403, "Manager access required")
        return user
    return manager


def make_author_guard(current_user):
    """Course authors: the SUPERADMIN (shared catalog) and each Organization's ADMIN (its own courses)."""
    def author(user=Depends(current_user)):
        if user.role not in ("superadmin", "admin"):
            raise HTTPException(403, "Administrator access required")
        return user
    return author


def make_superadmin_guard(current_user):
    def superadmin(user=Depends(current_user)):
        if user.role != "superadmin":
            raise HTTPException(403, "Superadmin access required")
        return user
    return superadmin


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class UserInput(Input):
    email: str = Field(min_length=3, max_length=255)
    name: str = Field(min_length=1, max_length=150)
    role: Literal["user", "manager", "admin"] = "user"
    team_id: Optional[int] = None
    lang: Optional[UiLangCode] = None  # deprecated alias of ui_lang, still accepted (CSV imports)
    ui_lang: Optional[UiLangCode] = None
    course_lang: Optional[ContentLangCode] = None
    is_active: bool = True
    password: Optional[str] = None


class UserPatch(Input):
    email: Optional[str] = None
    name: Optional[str] = None
    role: Optional[Literal["user", "manager", "admin"]] = None
    team_id: Optional[int] = None
    lang: Optional[UiLangCode] = None  # deprecated alias of ui_lang
    ui_lang: Optional[UiLangCode] = None
    course_lang: Optional[ContentLangCode] = None  # null = same language as the interface
    is_active: Optional[bool] = None
    password: Optional[str] = None


class TeamInput(Input):
    name: str = Field(min_length=1, max_length=150)
    level: int = Field(ge=1, le=3)
    manager_ids: list[int] = Field(default_factory=list)


class ExceptionInput(Input):
    course_id: int
    team_id: Optional[int] = None
    user_id: Optional[int] = None
    mode: Literal["include", "exclude"]


class MemberCourseInput(Input):
    course_id: int
    is_mandatory: bool = True
    deadline: Optional[date] = None


class CourseInput(Input):
    title: str = Field(min_length=1, max_length=255)
    description: str = ""
    category: str = Field(default="other", max_length=100)
    level: int = Field(default=1, ge=1, le=3)
    status: Literal["draft"] = "draft"
    kind: Literal["course", "simulation", "exam"] = "course"  # fixed at creation


class CoursePatch(Input):
    title: Optional[str] = Field(default=None, min_length=1, max_length=255)
    description: Optional[str] = None
    category: Optional[str] = Field(default=None, max_length=100)
    level: Optional[int] = Field(default=None, ge=1, le=3)


class ModuleInput(Input):
    title: str = Field(min_length=1, max_length=255)
    content_type: str = Field(max_length=20)
    content: Optional[dict] = None
    article_fr: Optional[str] = None
    article_en: Optional[str] = None
    content_url_fr: Optional[str] = None
    content_url_en: Optional[str] = None
    order_index: Optional[int] = Field(default=None, ge=0)


class AssignmentInput(Input):
    course_id: int
    team_id: int
    is_mandatory: bool = True
    deadline: Optional[date] = None


class QuestionInput(Input):
    module_id: Optional[int] = None
    # Exam pool question: the course it belongs to and, optionally, the module it covers (never with module_id).
    exam_course_id: Optional[int] = None
    exam_module_id: Optional[int] = None
    category: str = "other"
    level: int = Field(default=1, ge=1, le=3)
    question_text: str = Field(min_length=1)
    question_type: Literal["mcq_single", "mcq_multiple", "true_false", "scenario"]
    choices: list[str] = Field(default_factory=list)
    correct_answer: Any
    explanation_text: str = ""
    explanation_video_url_fr: Optional[str] = None
    explanation_video_url_en: Optional[str] = None
    explanation_course_ref: Optional[str] = None
    score: int = Field(default=1, ge=1, le=100)


class ConfigInput(Input):
    company_name: Optional[str] = Field(default=None, min_length=1, max_length=255)
    logo_url: Optional[str] = None
    logo_url_dark: Optional[str] = None
    default_lang: Optional[UiLangCode] = None
    min_pass_score: Optional[int] = Field(default=None, ge=0, le=100)
    session_duration: Optional[int] = Field(default=None, ge=1, le=720)


class CSVInput(Input):
    csv: str = Field(max_length=10_000_000)
    dry_run: bool = True
    allow_partial: bool = False


class ProfilePatch(Input):
    name: Optional[str] = Field(default=None, min_length=1, max_length=150)
    lang: Optional[UiLangCode] = None  # deprecated alias of ui_lang
    ui_lang: Optional[UiLangCode] = None
    course_lang: Optional[ContentLangCode] = None  # null = same language as the interface
    appearance: Optional[Literal["light", "dark"]] = None
    email_notification_frequency: Optional[Literal["all", "urgent_only", "none"]] = None


class PasswordInput(Input):
    current_password: str
    new_password: str


class ResetRequest(Input):
    email: str


class ResetConfirm(Input):
    token: str
    password: str


def public_user(user, session=None):
    fields = ("id", "email", "name", "role", "organization_id", "team_id", "lang", "ui_lang", "course_lang", "appearance",
              "email_notification_frequency", "is_active", "created_at", "last_login")
    result = {key: getattr(user, key) for key in fields}
    if session is not None:
        team = session.get(Team, user.team_id) if user.team_id else None
        result["team_name"] = team.name if team else None
    return result


def safe_url(url):
    if not url:
        return url
    if url.startswith("/") and not url.startswith("//") and "\\" not in url:
        return url
    if urlsplit(url).scheme in ("http", "https"):
        return url
    raise HTTPException(422, "Use an HTTP(S) URL or a local media URL")


def password_hash(password):
    if not isinstance(password, str) or len(password) < 12 or len(password.encode()) > 72:
        raise HTTPException(422, "Password must contain at least 12 characters and at most 72 UTF-8 bytes")
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


LEVELS = {1: "ESSENTIAL", 2: "REINFORCED", 3: "ADVANCED"}


def managed_team_ids(session, user_id):
    """Teams this user supervises. Supervision is a relation, not membership: it never makes the
    user a collaborator of those teams, but it does give them those teams' training."""
    return sorted(set(session.exec(select(TeamManager.team_id).where(TeamManager.user_id == user_id)).all()))


def team_ids_for_manager(session, user):
    """Teams a manager may supervise in the management UI (every team of the org for an admin)."""
    if user.role == "admin":
        return [t.id for t in session.exec(select(Team).where(Team.organization_id == user.organization_id)).all()]
    return managed_team_ids(session, user.id)


def collaborators_query(team_ids):
    """Active collaborators of the given teams: members (User.team_id), minus the managers of that
    same team — a manager alone never raises a team's collaborator count."""
    supervising = select(TeamManager.user_id).where(TeamManager.team_id == User.team_id)
    return select(User).where(User.team_id.in_(team_ids), User.is_active == True,
                              User.role.in_(("user", "manager")), User.id.not_in(supervising))


def learning_teams(session, user):
    """Teams whose training this user receives: the team they belong to plus every team they manage."""
    ids = set(managed_team_ids(session, user.id))
    if user.team_id:
        ids.add(user.team_id)
    return list(session.exec(select(Team).where(Team.id.in_(ids)))) if ids else []


def effective_level(session, user):
    """Highest level among the user's learning teams; None when they have none."""
    return max((team.level for team in learning_teams(session, user)), default=None)


def published_courses(session, organization_id=None):
    """Published courses an Organization's members can be given: the shared catalog plus the
    Organization's own courses, never another Organization's."""
    return list(session.exec(select(Course).where(Course.status == "published",
        Course.organization_id.in_(course_owner_ids(session, organization_id)))).all())


def course_owner_ids(session, organization_id):
    """Organizations whose courses (and their modules and questions) a member of `organization_id` may
    read: the shared catalog, plus their own. A SUPERADMIN (no Organization) only sees the catalog."""
    return {platform_organization_id(session)} | ({organization_id} if organization_id else set())


def author_organization_id(session, user):
    """Where an author's courses live: the shared catalog for a SUPERADMIN, the Organization for an ADMIN.
    An ADMIN of the platform's own "default" Organization never authors: that Organization holds the
    shared catalog, which only the SUPERADMIN changes."""
    catalog_id = platform_organization_id(session)
    if user.role == "superadmin":
        return catalog_id
    if user.role != "admin" or not user.organization_id or user.organization_id == catalog_id:
        raise HTTPException(403, "The shared catalogue is managed by the platform superadmin")
    return user.organization_id


def team_course_ids(session, team, courses=None):
    """Courses attributed to a team: every course at or below its level, plus its inclusions (admin
    exceptions, and Assignment rows, which may predate levels), minus its exclusions. Exceptions
    never change the level itself."""
    courses = published_courses(session, team.organization_id) if courses is None else courses
    published = {course.id for course in courses}
    exceptions = session.exec(select(CourseException).where(CourseException.team_id == team.id)).all()
    ids = {course.id for course in courses if course.level <= team.level}
    ids |= published & set(session.exec(select(Assignment.course_id).where(Assignment.team_id == team.id)).all())
    ids |= published & {row.course_id for row in exceptions if row.mode == "include"}
    ids -= {row.course_id for row in exceptions if row.mode == "exclude"}
    return ids


def user_course_ids(session, user, courses=None):
    """Every course attributed to a user, as a set so that several teams granting the same course
    never produce duplicate attributions: union of their learning teams' courses, plus their personal
    inclusions (including manual assignments by a manager), minus their personal exclusions."""
    courses = published_courses(session, user.organization_id) if courses is None else courses
    ids = set()
    for team in learning_teams(session, user):
        ids |= team_course_ids(session, team, courses)
    personal = session.exec(select(CourseException).where(CourseException.user_id == user.id)).all()
    ids |= {row.course_id for row in personal if row.mode == "include"} & {course.id for course in courses}
    ids -= {row.course_id for row in personal if row.mode == "exclude"}
    return ids


def course_settings(session, user, course_id):
    """(is_mandatory, deadline) for one attributed course: a personal assignment wins, then the
    member team's Assignment, then the earliest deadline among the teams the user manages."""
    personal = session.exec(select(CourseException).where(CourseException.user_id == user.id,
        CourseException.course_id == course_id, CourseException.mode == "include")).first()
    if personal and personal.deadline:
        return personal.is_mandatory, personal.deadline
    if user.team_id:
        row = session.exec(select(Assignment).where(Assignment.team_id == user.team_id,
                                                    Assignment.course_id == course_id)).first()
        if row:
            return row.is_mandatory, row.deadline
    managed = managed_team_ids(session, user.id)
    rows = list(session.exec(select(Assignment).where(Assignment.team_id.in_(managed),
                                                      Assignment.course_id == course_id)).all()) if managed else []
    if rows:
        dated = [row for row in rows if row.deadline]
        chosen = min(dated, key=lambda row: row.deadline) if dated else rows[0]
        return any(row.is_mandatory for row in rows), chosen.deadline
    if personal:
        return personal.is_mandatory, None
    return True, None


def course_issues(session, course, user=None):
    if course.kind == "exam":  # a thematic exam has no module, only the pools of its source courses
        return [] if exams.pool(session, course) else ["No exam questions"]
    modules = session.exec(select(Module).where(Module.course_id == course.id).order_by(Module.order_index, Module.id)).all()
    if not modules:
        return ["No learning modules"]
    issues = []
    for module in modules:
        if module.content_type not in SUPPORTED_TYPES:
            issues.append(f"{module.title}: unsupported format {module.content_type}")
            continue
        hydrate_questions(session, module, user)
        try:
            parse_content(module, "fr")
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            issues.append(f"{module.title}: {str(exc)[:200]}")
    return issues


def platform_organization_id(session):
    return session.exec(select(Organization.id).where(Organization.slug == "default")).one()


def simulations_enabled(session, organization_id):
    organization = session.get(Organization, organization_id) if organization_id else None
    return organization is None or organization.simulations_enabled is not False


def can_access_course(session, user, course, attributed=None):
    """Admins may open any course (previews, support); everyone else only what is attributed to them.
    Pass `attributed` (from user_course_ids) when checking many courses for the same user."""
    if course_issues(session, course, user):
        return False
    if course.kind == "simulation" and not simulations_enabled(session, user.organization_id):
        return False
    if user.role == "admin":
        return course.organization_id in course_owner_ids(session, user.organization_id)
    return course.id in (user_course_ids(session, user) if attributed is None else attributed)


def hydrate_questions(session, module, user=None):
    if module.id is None:
        module.__dict__["_native_quiz_questions"] = []
        return module
    query = select(QuizQuestion).where(QuizQuestion.module_id == module.id).order_by(QuizQuestion.id)
    if user and user.role != "admin":
        level = effective_level(session, user)
        if level is not None:
            query = query.where(QuizQuestion.level <= level)
    module.__dict__["_native_quiz_questions"] = list(session.exec(query).all())
    return module


def bulk_field(session, scope, scope_ids, field, lang, block_id=""):
    """Batch-load one field's translated value for many rows of the same scope at once, keyed by
    scope_id — used by list/dashboard views to stay at O(1) queries instead of N+1 (see the plan's
    "Pourquoi pas une clé composite en string" section). Returns {}; callers must fall back to the
    canonical value for any scope_id missing from the result (never a required lookup)."""
    chain = lookup_chain(lang)
    if not chain or not scope_ids:
        return {}
    rows = session.exec(select(Translation.scope_id, Translation.lang, Translation.value).where(
        Translation.scope == scope, Translation.scope_id.in_(scope_ids),
        Translation.block_id == block_id, Translation.field == field, Translation.lang.in_(chain))).all()
    # Walk the fallback chain (api/languages.content_chain): the first language that has the field wins.
    best = {}
    for scope_id, row_lang, value in sorted(rows, key=lambda row: chain.index(row[1]), reverse=True):
        best[scope_id] = value
    return best


def course_field(session, course, field, lang):
    """Single-row convenience wrapper around bulk_field, for the many one-off call sites (emails,
    notifications, CSV/PDF reports) that only ever need one course's translated title/description."""
    return bulk_field(session, "course", [course.id], field, lang).get(course.id, getattr(course, field))


def module_translations(session, module, lang):
    """Build the nested translations dict api/content.py's `parse_content()` expects for ONE
    module: `{"module": {field: value}, "blocks": {block_id: {field: value}},
    "questions": {question_id: {field: value}}}`. Requires `hydrate_questions()` to have already
    populated `module.__dict__["_native_quiz_questions"]` if attached questions matter here.
    Returns {} for the source language — there is never a row to look up."""
    chain = lookup_chain(lang)
    if not chain:
        return {}
    question_ids = [q.id for q in module.__dict__.get("_native_quiz_questions", [])]
    conditions = [(Translation.scope == "module") & (Translation.scope_id == module.id),
                  (Translation.scope == "block") & (Translation.scope_id == module.id)]
    if question_ids:
        conditions.append((Translation.scope == "question") & (Translation.scope_id.in_(question_ids)))
    rows = session.exec(select(Translation).where(Translation.lang.in_(chain), or_(*conditions))).all()
    result = {"module": {}, "blocks": {}, "questions": {}}
    # Lowest-priority language first, so the preferred language overwrites its fallbacks field by field.
    for row in sorted(rows, key=lambda row: chain.index(row.lang), reverse=True):
        if row.scope == "module":
            result["module"][row.field] = row.value
        elif row.scope == "block":
            result["blocks"].setdefault(row.block_id, {})[row.field] = row.value
        else:
            result["questions"].setdefault(row.scope_id, {})[row.field] = row.value
    return result


def _course_own_targets(course):
    targets = [("course", course.id, "", "title", course.title)]
    if course.description:
        targets.append(("course", course.id, "", "description", course.description))
    return targets


def _block_targets(module_id, block):
    """The translatable (scope, scope_id, block_id, field, canonical_value) targets for ONE
    LearningBlock dict (as parsed from a module's article_fr JSON) — field names match
    api/learning_schema.py's block shape and models/translation.py's Translation.field scheme."""
    targets = []
    for field in ("title", "body", "transcript", "explanation"):
        if block.get(field):
            targets.append(("block", module_id, block["id"], field, block[field]))
    if block.get("kind") == "scenario" and block.get("steps"):
        # A scenario's situation/decisions/debrief live in steps[0], not the flat fields above —
        # matches the field names api/learning_schema.py's public_learning_content() resolves
        # translations against (only steps[0] plays this pass; see its scenario branch).
        step = block["steps"][0]
        if step.get("situation_body"):
            targets.append(("block", module_id, block["id"], "situation_body", step["situation_body"]))
        if step.get("decisions"):
            targets.append(("block", module_id, block["id"], "choices",
                json.dumps([decision["label"] for decision in step["decisions"]], ensure_ascii=False)))
        if step.get("debrief_body"):
            targets.append(("block", module_id, block["id"], "debrief_body", step["debrief_body"]))
    if block.get("choices"):
        targets.append(("block", module_id, block["id"], "choices", json.dumps(block["choices"], ensure_ascii=False)))
    for card in block.get("cards", []):
        if card.get("front"):
            targets.append(("block", module_id, block["id"], f"cards.{card['id']}.front", card["front"]))
        if card.get("back"):
            targets.append(("block", module_id, block["id"], f"cards.{card['id']}.back", card["back"]))
    for item in block.get("items", []):
        if item.get("title"):
            targets.append(("block", module_id, block["id"], f"items.{item['id']}.title", item["title"]))
        if item.get("body"):
            targets.append(("block", module_id, block["id"], f"items.{item['id']}.body", item["body"]))
    return targets


def _module_blocks(module):
    if module.content_type != "learning_blocks":
        return []
    try:
        return json.loads(module.article_fr or "{}").get("blocks", [])
    except (ValueError, AttributeError):
        return []


def _simulation(module):
    if module.content_type != "simulation":
        return None
    from api import simulation
    try:
        return simulation.load(module.article_fr or "{}")
    except ValueError:
        return None


def _module_own_targets(session, module):
    targets = [("module", module.id, "", "title", module.title)]
    for block in _module_blocks(module):
        targets.extend(_block_targets(module.id, block))
    content = _simulation(module)
    if content is not None:
        from api import simulation
        targets.extend(simulation.translation_targets(module.id, content))
    for question in session.exec(select(QuizQuestion).where(QuizQuestion.module_id == module.id)).all():
        targets.extend(_question_targets(question))
    return targets


def _question_targets(question):
    targets = [("question", question.id, "", "question_text", question.question_text)]
    if question.explanation_text:
        targets.append(("question", question.id, "", "explanation_text", question.explanation_text))
    if question.choices:
        targets.append(("question", question.id, "", "choices", json.dumps(question.choices, ensure_ascii=False)))
    return targets


def translation_targets(session, scope, scope_id, block_id=None):
    """Enumerate every (scope, scope_id, block_id, field, canonical_value) translatable target for
    a course, a single module, or a single block — the single source of truth both the translation
    dashboard (GET) and "Générer les traductions" (POST, one LLM call per scope+lang, not per field)
    build on, so they can never disagree about what there is to translate."""
    if scope == "course":
        course = session.get(Course, scope_id)
        if not course:
            return []
        targets = _course_own_targets(course)
        modules = session.exec(select(Module).where(Module.course_id == course.id)
                               .order_by(Module.order_index, Module.id)).all()
        for module in modules:
            targets.extend(_module_own_targets(session, module))
        for question in session.exec(select(QuizQuestion).where(QuizQuestion.exam_course_id == course.id).order_by(QuizQuestion.id)).all():
            targets.extend(_question_targets(question))
        return targets
    if scope == "module":
        module = session.get(Module, scope_id)
        return _module_own_targets(session, module) if module else []
    if scope == "block":
        module = session.get(Module, scope_id)
        if not module or not block_id:
            return []
        if module.content_type == "simulation":
            return [target for target in _module_own_targets(session, module) if target[0] == "block" and target[2] == block_id]
        block = next((b for b in _module_blocks(module) if b.get("id") == block_id), None)
        return _block_targets(module.id, block) if block else []
    return []


def target_key(scope, scope_id, block_id, field):
    """Unique path for one translation target inside an AI batch — a course's title, its modules'
    titles and its questions' fields all share block_id="" and names like "title", so the scope and
    owning id must be part of the key or they would overwrite each other."""
    return f"{scope}:{scope_id}:{block_id}:{field}"


def valid_translation(field, canonical, value):
    """A "choices" translation must be a JSON list of non-empty strings, one per canonical choice,
    so answer indices stay aligned; every other field just needs non-empty text."""
    if not isinstance(value, str) or not value.strip():
        return False
    if field != "choices":
        return True
    from api.learning_schema import translated_choices
    canonical_list = json.loads(canonical)
    decoded = translated_choices(value, canonical_list)
    return decoded is not canonical_list


def pending_targets(session, targets, lang):
    """The targets that still need a translation in `lang`: none yet, marked outdated, or translated from a
    French text that has changed since. Reviewed and generated translations of the current text are kept,
    so a new generation never overwrites human work or pays twice for the same field."""
    if not targets:
        return []
    rows = {(row.scope, row.scope_id, row.block_id, row.field): row for row in session.exec(select(Translation).where(
        Translation.lang == lang, Translation.scope.in_({t[0] for t in targets}),
        Translation.scope_id.in_({t[1] for t in targets}))).all()}
    pending = []
    for target in targets:
        row = rows.get(target[:4])
        if row is None or row.status == "outdated" or row.source_hash != hashlib.sha256(target[4].encode()).hexdigest():
            pending.append(target)
    return pending


def apply_generated_translations(session, targets, translated_by_key, lang, status="generated"):
    """Upsert one Translation row per target found in `translated_by_key` (keyed by target_key()).
    Used by both AI-generation endpoints (status="generated"). Invalid model output for a field is
    skipped, leaving that field "missing" rather than storing something that can't render."""
    for scope, scope_id, block_id, field, canonical in targets:
        key = target_key(scope, scope_id, block_id, field)
        if key not in translated_by_key or not valid_translation(field, canonical, translated_by_key[key]):
            continue
        row = session.exec(select(Translation).where(Translation.scope == scope, Translation.scope_id == scope_id,
            Translation.block_id == block_id, Translation.field == field, Translation.lang == lang)).first()
        if not row:
            row = Translation(scope=scope, scope_id=scope_id, block_id=block_id, field=field, lang=lang)
        row.value = translated_by_key[key]
        row.status = status
        row.source_hash = hashlib.sha256(canonical.encode()).hexdigest()
        row.updated_at = utcnow()
        session.add(row)


def mark_outdated(session, scope, scope_id, field, new_value, block_id=""):
    """Call whenever a canonical (French) field changes: compare `new_value`'s hash against each
    dependent translation's stored `source_hash` and flip mismatches to status="outdated" WITHOUT
    deleting `value` — the last-known translation stays visible/usable until someone regenerates or
    corrects it (see the plan's translation-status section)."""
    new_hash = hashlib.sha256(new_value.encode()).hexdigest()
    rows = session.exec(select(Translation).where(Translation.scope == scope, Translation.scope_id == scope_id,
        Translation.block_id == block_id, Translation.field == field, Translation.source_hash != new_hash)).all()
    for row in rows:
        if row.status != "outdated":
            row.status = "outdated"
            session.add(row)


def seed_reviewed_translation(session, scope, scope_id, field, canonical, english, block_id=""):
    """Insert one status="reviewed" Translation row for pre-existing, hand-authored English content
    — used when seeding the bundled catalog/demo fixtures (api/cli.py, api/demo.py), never for
    AI output (that's apply_generated_translations(), status="generated"). No-ops when there is
    nothing to seed or the English text is identical to the French (nothing to translate)."""
    if not english or english == canonical:
        return
    session.add(Translation(scope=scope, scope_id=scope_id, block_id=block_id, field=field, lang="en",
        value=english, status="reviewed", source_hash=hashlib.sha256(canonical.encode()).hexdigest(),
        updated_at=utcnow()))


def mark_module_blocks_outdated(session, module_id, old_raw, new_raw):
    """Diff two `learning_blocks` JSON blobs (old/new `Module.article_fr`) and flip outdated any
    translation whose French source field actually changed — called from patch_module() before the
    new JSON overwrites the old one. A block that's brand-new in `new_raw` has no translations yet,
    so it's skipped; a block that disappeared is left alone (its translations become orphaned but
    harmless, matching this system's "never delete on the strength of a diff" stance elsewhere)."""
    try:
        old_blocks = {block["id"]: block for block in json.loads(old_raw or "{}").get("blocks", [])}
        new_blocks = {block["id"]: block for block in json.loads(new_raw or "{}").get("blocks", [])}
    except (ValueError, AttributeError, TypeError):
        return
    for block_id, block in new_blocks.items():
        old_block = old_blocks.get(block_id)
        if old_block is None:
            continue
        for field in ("title", "body", "transcript", "explanation"):
            if field in block and block.get(field) != old_block.get(field):
                mark_outdated(session, "block", module_id, field, str(block[field]), block_id=block_id)
        if block.get("kind") == "scenario" and block.get("steps") and old_block.get("steps"):
            new_step, old_step = block["steps"][0], old_block["steps"][0]
            if new_step.get("situation_body") != old_step.get("situation_body"):
                mark_outdated(session, "block", module_id, "situation_body",
                    new_step.get("situation_body", ""), block_id=block_id)
            if new_step.get("debrief_body") != old_step.get("debrief_body"):
                mark_outdated(session, "block", module_id, "debrief_body",
                    new_step.get("debrief_body", ""), block_id=block_id)
            new_labels = [decision["label"] for decision in new_step.get("decisions", [])]
            old_labels = [decision["label"] for decision in old_step.get("decisions", [])]
            if new_labels != old_labels:
                mark_outdated(session, "block", module_id, "choices",
                    json.dumps(new_labels, ensure_ascii=False), block_id=block_id)
        if block.get("choices") != old_block.get("choices"):
            mark_outdated(session, "block", module_id, "choices",
                json.dumps(block.get("choices", []), ensure_ascii=False), block_id=block_id)
        for card in block.get("cards", []):
            old_card = next((c for c in old_block.get("cards", []) if c.get("id") == card.get("id")), None)
            if old_card:
                for side in ("front", "back"):
                    if card.get(side) != old_card.get(side):
                        mark_outdated(session, "block", module_id, f"cards.{card['id']}.{side}", card[side], block_id=block_id)
        for item in block.get("items", []):
            old_item = next((i for i in old_block.get("items", []) if i.get("id") == item.get("id")), None)
            if old_item:
                for side in ("title", "body"):
                    if item.get(side) != old_item.get(side):
                        mark_outdated(session, "block", module_id, f"items.{item['id']}.{side}", item[side], block_id=block_id)


def mark_simulation_outdated(session, module_id, old_raw, new_raw):
    """Same contract as mark_module_blocks_outdated, for a simulation: every text whose French changed
    flips its translations to outdated (new elements have none yet, removed ones are left alone)."""
    from api import simulation
    try:
        old = {target[2:4]: target[4] for target in simulation.translation_targets(module_id, simulation.load(old_raw))}
        new = simulation.translation_targets(module_id, simulation.load(new_raw))
    except ValueError:
        return
    for _, _, block_id, field, value in new:
        if (block_id, field) in old and old[(block_id, field)] != value:
            mark_outdated(session, "block", module_id, field, value, block_id=block_id)


def revoke_sessions(session, user_id):
    if session.bind.dialect.name == "postgresql":
        from sqlalchemy.dialects.postgresql import insert
    else:
        from sqlalchemy.dialects.sqlite import insert
    statement = insert(UserSecurity).values(user_id=user_id, session_version=1)
    statement = statement.on_conflict_do_update(index_elements=["user_id"],
        set_={"session_version": UserSecurity.session_version + 1})
    session.exec(statement)


def audit(session, user, action, target_type=None, target_id=None, details=None, organization_id=None):
    """`user=None` records a system action (scheduled job); pass its `organization_id` to keep it in that
    organisation's log."""
    session.add(ActivityLog(organization_id=organization_id if organization_id is not None else user.organization_id if user else None,
                            user_id=user.id if user else None, action=action,
                            target_type=target_type, target_id=target_id, details=details))


def render_email(session, template_type, user, subject, body, context=None):
    template = session.exec(select(EmailTemplate).where(EmailTemplate.organization_id == user.organization_id,
        EmailTemplate.type == template_type)).first() if template_type else None
    lang = ui_language(user)
    # Organization templates are written in French and English. For another language that ships its
    # own catalog, the translated default text is kept; otherwise the French template applies.
    if template and (lang in ("fr", "en") or not has_language(lang)):
        subject = localized(template.subject_fr, template.subject_en, lang)
        body = localized(template.body_fr, template.body_en, lang)
    values = {"user_name": user.name, "email": user.email, "course_title": "", "deadline": "", "score": "",
              "login_url": os.environ.get("SENSI_PUBLIC_URL", "http://localhost:8001").rstrip("/") + "/learn/"}
    values.update(context or {})
    for key, value in values.items():
        placeholder = "{{" + key + "}}"
        subject, body = subject.replace(placeholder, str(value)), body.replace(placeholder, str(value))
    return subject.replace("\r", " ").replace("\n", " ")[:255], body


def queue_notice(session, user, key, title, body, link="/learn/#/", template_type=None, context=None):
    prior = session.exec(select(Notification).where(Notification.user_id == user.id,
                                                    Notification.event_key == key)).first()
    if prior:
        return prior
    notice = Notification(user_id=user.id, event_key=key, title=title, body=body, link=link)
    session.add(notice)
    origin = os.environ.get("SENSI_PUBLIC_URL", "http://localhost:8001").rstrip("/")
    absolute_link = origin + link if link.startswith("/") else link
    subject, email_body = render_email(session, template_type, user, title, f"{body}\n\n{absolute_link}",
                                       {"login_url": absolute_link, **(context or {})})
    mail.queue_and_send(session, user_id=user.id, event_key=f"{user.id}:{key}",
                        recipient=user.email, subject=subject, body=email_body, lang=ui_language(user))
    return notice


def csv_response(rows, filename):
    output = io.StringIO()
    if rows:
        writer = csv.DictWriter(output, fieldnames=list(rows[0]))
        writer.writeheader()
        for row in rows:
            safe = {}
            for key, value in row.items():
                value = "" if value is None else str(value)
                safe[key] = "'" + value if value.startswith(("=", "+", "-", "@", "\t", "\r")) else value
            writer.writerow(safe)
    return Response("\ufeff" + output.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


def pdf_response(title, lines, filename):
    from reportlab.pdfgen import canvas
    from reportlab.lib.pagesizes import A4
    buffer = io.BytesIO()
    document = canvas.Canvas(buffer, pagesize=A4)
    document.setTitle(title)
    y = 795
    document.setFont("Helvetica-Bold", 18)
    document.drawString(45, y, title[:75])
    y -= 40
    document.setFont("Helvetica", 11)
    for line in lines:
        for start in range(0, max(len(line), 1), 95):
            if y < 55:
                document.showPage()
                document.setFont("Helvetica", 11)
                y = 795
            document.drawString(45, y, line[start:start + 95])
            y -= 18
    document.save()
    return Response(buffer.getvalue(), media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"'})


def register_platform(app, session_dependency, current_user, same_origin):
    router = APIRouter(prefix="/api/native")
    SessionDep = Depends(session_dependency)
    UserDep = Depends(current_user)
    writes = [Depends(same_origin)]

    admin = make_admin_guard(current_user)
    manager = make_manager_guard(current_user)
    superadmin = make_superadmin_guard(current_user)

    AdminDep = Depends(admin)
    ManagerDep = Depends(manager)
    SuperadminDep = Depends(superadmin)
    AuthorDep = Depends(make_author_guard(current_user))

    def require(session, model, entity_id, user):
        if model is MediaAsset:
            if not isinstance(entity_id, str) or not re.fullmatch(r"[a-f0-9]{32}", entity_id):
                raise HTTPException(404, "Record not found")
        elif type(entity_id) is not int or entity_id <= 0:
            raise HTTPException(422, "A positive integer record ID is required")
        row = session.get(model, entity_id)
        if not row:
            raise HTTPException(404, "Record not found")
        if model in (Course, QuizQuestion, Module):
            # The shared catalog plus the user's own Organization; never another Organization's content.
            if _entity_organization_id(session, model, row) not in course_owner_ids(session, user.organization_id):
                raise HTTPException(404, "Record not found")
        elif user.role != "superadmin" and _entity_organization_id(session, model, row) != user.organization_id:
            raise HTTPException(404, "Record not found")
        return row

    def owned(session, model, entity_id, user):
        """A course, module or question the author may change: the catalog for the SUPERADMIN, the
        Organization's own content for an ADMIN (catalog courses are read-only for them)."""
        row = require(session, model, entity_id, user)
        if _entity_organization_id(session, model, row) != author_organization_id(session, user):
            raise HTTPException(403, "Shared catalogue content is read-only; duplicate the course to adapt it")
        return row

    def readable(session, course_id, user):
        """A course an author may open: their own (any status) or a published course of the shared catalog."""
        course = require(session, Course, course_id, user)
        if course.organization_id != author_organization_id(session, user) and course.status != "published":
            raise HTTPException(404, "Record not found")
        return course

    def check_authoring_quota(session, user, count, *kinds):
        """An Organization's own courses respect its course quota and its simulations switch."""
        if user.role == "superadmin":
            return
        organization = session.get(Organization, user.organization_id)
        if "simulation" in kinds and organization and organization.simulations_enabled is False:
            raise HTTPException(403, "Simulations are not enabled for this organization")
        if organization and organization.max_courses:
            existing = len(session.exec(select(Course.id).where(Course.organization_id == organization.id)).all())
            if existing + count > organization.max_courses:
                raise HTTPException(422, f"This organization has reached its course limit ({organization.max_courses})")

    def commit(session):
        try:
            session.commit()
        except IntegrityError:
            session.rollback()
            raise HTTPException(409, "This record conflicts with an existing record") from None

    def course_modules(session, course_id):
        return list(session.exec(select(Module).where(Module.course_id == course_id)
                                 .order_by(Module.order_index, Module.id)).all())

    def module_dto(module):
        result = module.model_dump()
        result.pop("_native_quiz_questions", None)
        if module.content_type in ("phishing_sim", "interactive_slides", "learning_blocks", "simulation"):
            try:
                result["content"] = json.loads(module.article_fr or "{}")
            except ValueError:
                result["content"] = {}
        return result

    def course_dto(session, course, detailed=False):
        modules = course_modules(session, course.id)
        assignments = list(session.exec(select(Assignment).where(Assignment.course_id == course.id)).all())
        issues = course_issues(session, course)
        result = {**course.model_dump(), "modules_count": len(modules), "assignments_count": len(assignments),
                  "compatible": not issues, "issues": issues,
                  "requires_conversion": any(module.content_type not in SUPPORTED_TYPES for module in modules),
                  "exam_pool_count": session.exec(select(func.count()).select_from(QuizQuestion).where(QuizQuestion.exam_course_id == course.id)).one()}
        result["description"] = result["description"] or ""
        if detailed:
            result["modules"] = [module_dto(module) for module in modules]
            result["assignments"] = [assignment.model_dump() for assignment in assignments]
        return result

    def module_values(data):
        values = data.model_dump(exclude_unset=True)
        content = values.pop("content", None)
        if values.get("content_type") not in SUPPORTED_TYPES:
            raise HTTPException(422, "Unsupported learning module type")
        if content is not None:
            values.update(article_fr=json.dumps(content, ensure_ascii=False), article_en="__interactive__")
        for field in ("content_url_fr", "content_url_en"):
            if field in values:
                safe_url(values[field])
        return values

    def check_module_kind(course, content_type):
        """A simulation course holds only simulation modules, and a course never holds one."""
        if course.kind == "exam":
            raise HTTPException(422, "An exam has no modules: its questions come from the pools of its source courses")
        if (course.kind == "simulation") != (content_type == "simulation"):
            raise HTTPException(422, "A simulation holds simulation modules only" if course.kind == "simulation"
                                else "Simulation modules belong to a simulation, not to a course")

    def validate_module(session, module):
        hydrate_questions(session, module)
        try:
            parse_content(module, "fr")
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            raise HTTPException(422, f"Module {module.title}: {str(exc)[:300]}") from None
        if module.content_type == "simulation":
            # Publication and imports also refuse what would be unfair or unplayable (learner reads stay lenient).
            from api import simulation
            errors = simulation.quality_errors(simulation.load(module.article_fr))
            if errors:
                raise HTTPException(422, f"Module {module.title}: " + "; ".join(
                    f"{issue['element']}: {issue['message']}" for issue in errors)[:600])

    def learner_courses(session, user, lang, courses=None):
        courses = sorted(published_courses(session, user.organization_id) if courses is None else courses, key=lambda course: course.id)
        attributed = user_course_ids(session, user, courses)
        accessible = [course for course in courses if can_access_course(session, user, course, attributed)]
        # Batched once per call (not per course/module) — this helper is itself called once per team
        # member from scoped_members()/dashboard_data(), so an N+1 here would become an N*M fan-out.
        modules_by_course = {course.id: course_modules(session, course.id) for course in accessible}
        course_titles = bulk_field(session, "course", [c.id for c in accessible], "title", lang)
        course_descriptions = bulk_field(session, "course", [c.id for c in accessible], "description", lang)
        all_module_ids = [module.id for modules in modules_by_course.values() for module in modules]
        module_titles = bulk_field(session, "module", all_module_ids, "title", lang)
        result = []
        for course in accessible:
            modules = modules_by_course[course.id]
            rows = []
            for module in modules:
                records = session.exec(select(Progress).where(Progress.user_id == user.id,
                                                              Progress.module_id == module.id)).all()
                pct = max((record.completion_pct for record in records), default=0)
                native = session.exec(select(NativeProgress).where(NativeProgress.user_id == user.id, NativeProgress.module_id == module.id)).first()
                if native:
                    hydrate_questions(session, module, user)
                    pct = native.completion_pct if native.content_version == content_version(module) else 0
                rows.append({"id": module.id, "title": module_titles.get(module.id, module.title),
                             "type": module.content_type, "completion_pct": pct})
            assigned = course.id in attributed
            is_mandatory, deadline = course_settings(session, user, course.id) if assigned else (False, None)
            # An active final exam is one more step of the course (done once passed); a thematic exam is only that.
            exam = exams.summary(session, user, course) if course.kind in ("course", "exam") else None
            steps = [row["completion_pct"] for row in rows] + ([100 if exam["passed"] else 0] if exam else [])
            pct = round(sum(steps) / len(steps), 2) if steps else 0
            if exam:
                exam["locked"] = course.kind == "course" and any(row["completion_pct"] < 100 for row in rows)
            started = pct or (exam and (exam["attempts_used"] or exam["in_progress"]))
            result.append({"id": course.id, "title": course_titles.get(course.id, course.title),
                "description": course_descriptions.get(course.id, course.description),
                "category": course.category, "level": course.level, "kind": course.kind, "modules": rows, "completion_pct": pct,
                "assigned": assigned, "is_mandatory": is_mandatory, "exam": exam,
                "deadline": deadline, "overdue": bool(deadline and deadline < date.today() and pct < 100),
                "status": "completed" if pct >= 100 else "in_progress" if started else "todo"})
        # A thematic exam opens once the modules of its source courses are done (when it requires them).
        by_id = {row["id"]: row for row in result}
        for row in result:
            if row["kind"] == "exam" and row["exam"]:
                settings = session.get(CourseExam, row["id"])
                sources = [by_id[source] for source in (settings.source_course_ids or []) if source in by_id]
                row["exam"]["locked"] = bool(settings.require_sources_completed) and any(
                    any(module["completion_pct"] < 100 for module in source["modules"]) for source in sources)
                row["exam"]["sources"] = [{"id": source["id"], "title": source["title"],
                    "done": all(module["completion_pct"] >= 100 for module in source["modules"])} for source in sources]
        return result

    def passed_exam(session, user, course):
        """The first passed attempt of the course's active exam; None when it has no active exam or it is not passed."""
        if not exams.active(session, course):
            return None
        return next((attempt for attempt in exams.attempts_of(session, user.id, course.id) if attempt.passed), None)

    def verified_course(session, user, course_id):
        course = session.get(Course, course_id)
        if course is not None and course.kind == "exam":
            return passed_exam(session, user, course) is not None
        if course is not None and exams.active(session, course) and passed_exam(session, user, course) is None:
            return False  # an active final exam must be passed for the course to be complete
        modules = course_modules(session, course_id)
        if not modules:
            return False
        for module in modules:
            hydrate_questions(session, module, user)
            record = session.exec(select(NativeProgress).where(NativeProgress.user_id == user.id,
                                                               NativeProgress.module_id == module.id)).first()
            if not record or record.completion_pct < 100 or record.content_version != content_version(module):
                return False
        return True

    def completion_evidence(session, user, course_id):
        """Use immutable passing attempts, never the mutable practice draft."""
        if not verified_course(session, user, course_id):
            return None
        course = session.get(Course, course_id)
        exam_attempt = passed_exam(session, user, course) if course else None
        if course is not None and course.kind == "exam":
            return {"completed_at": exam_attempt.submitted_at, "average_score": exam_attempt.score,
                    "fingerprint": hashlib.sha256(f"exam:{course_id}:{exam_attempt.id}".encode()).hexdigest()[:24]}
        versions, scores, dates = [], [], []
        for module in course_modules(session, course_id):
            hydrate_questions(session, module, user)
            version = content_version(module)
            versions.append(version)
            attempts = session.exec(select(NativeAttempt).where(
                NativeAttempt.user_id == user.id, NativeAttempt.module_id == module.id,
                NativeAttempt.content_version == version).order_by(
                    NativeAttempt.created_at.desc(), NativeAttempt.id.desc())).all()
            passed = next((attempt for attempt in attempts
                if attempt.response.get("result", {}).get("passed") is True), None)
            if passed is None:
                return None
            result = passed.response["result"]
            dates.append(passed.created_at)
            if result.get("max_score", 0) > 0:
                scores.append(result["score"])
        if exam_attempt is not None:  # the final exam counts in the certificate's date, score and fingerprint
            dates.append(exam_attempt.submitted_at)
            scores.append(exam_attempt.score)
            versions.append(f"exam:{exam_attempt.id}")
        return {"completed_at": max(dates),
                "average_score": round(sum(scores) / len(scores), 2) if scores else None,
                "fingerprint": hashlib.sha256("|".join(versions).encode()).hexdigest()[:24]}

    def course_completed(session, user, course_id):
        course = session.get(Course, course_id)
        if course is None or course.kind == "simulation":  # no certificate for simulations (score and status instead)
            return
        evidence = completion_evidence(session, user, course_id)
        if not evidence:
            return
        title = message(ui_language(user), "notice.certificateAvailable")
        course_lang = content_language(session, user)
        course_title = course_field(session, course, "title", course_lang)
        queue_notice(session, user, f"certificate:{course_id}:{evidence['fingerprint']}", title, course_title,
            f"/api/native/courses/{course_id}/certificate?lang={course_lang}", "certificate",
            {"course_title": course_title, "score": evidence["average_score"] if evidence["average_score"] is not None else "—"})

    app.state.course_completed = course_completed

    def user_stats(session, user):
        # Courses only: simulations have their own badges and results; exams count for certificates.
        all_courses = learner_courses(session, user, user.lang)
        courses = [course for course in all_courses if course["kind"] == "course"]
        attempts = session.exec(select(QuizAttempt).where(QuizAttempt.user_id == user.id, QuizAttempt.max_score > 0)).all()
        complete = sum(course["completion_pct"] >= 100 for course in courses)
        return {"assigned_count": sum(course["assigned"] for course in courses), "completed_count": complete,
                "certificates_count": sum(verified_course(session, user, course["id"]) for course in all_courses if course["kind"] in ("course", "exam")),
                "average_score": round(sum(a.score for a in attempts) / len(attempts), 2) if attempts else None}

    @router.get("/brand")
    def brand(user=UserDep, session: Session = SessionDep):
        config = get_org_config(session, user.organization_id)
        return {**{key: getattr(config, key) for key in
                   ("company_name", "logo_url", "logo_url_dark", "default_lang", "min_pass_score")},
                "simulations_enabled": simulations_enabled(session, user.organization_id),
                # An ADMIN of the catalog's own Organization has no Studio (only the SUPERADMIN changes the catalog).
                "can_author_courses": user.role == "superadmin" or (user.role == "admin" and user.organization_id != platform_organization_id(session))}

    @router.get("/courses")
    def courses(lang: LangCode | None = None, user=UserDep, session: Session = SessionDep):
        return {"courses": learner_courses(session, user, content_language(session, user, lang))}

    def simulation_badges(session, user):
        """One badge per simulation offered to the learner, earned once it is passed (no certificate for simulations)."""
        badges = []
        for course in learner_courses(session, user, content_language(session, user)):
            if course["kind"] != "simulation":
                continue
            module_ids = [module["id"] for module in course["modules"]]
            first_pass = session.exec(select(QuizAttempt.attempted_at).where(QuizAttempt.user_id == user.id, QuizAttempt.passed == True,
                QuizAttempt.module_id.in_(module_ids or [-1])).order_by(QuizAttempt.attempted_at)).first()
            earned = course["completion_pct"] >= 100
            badges.append({"course_id": course["id"], "title": course["title"], "category": course["category"],
                           "completion_pct": course["completion_pct"], "earned": earned, "earned_at": first_pass if earned else None})
        return badges

    @router.get("/profile")
    def profile(user=UserDep, session: Session = SessionDep):
        return {"user": public_user(user, session), "stats": user_stats(session, user),
                "simulation_badges": simulation_badges(session, user)}

    @router.patch("/profile", dependencies=writes)
    def update_profile(data: ProfilePatch, user=UserDep, session: Session = SessionDep):
        values = data.model_dump(exclude_unset=True)
        alias = values.pop("lang", None)
        if alias is not None and values.get("ui_lang") is None:
            values["ui_lang"] = alias
        for key, value in values.items():
            if value is None and key != "course_lang":  # course_lang null = same as the interface
                raise HTTPException(422, "Profile values cannot be null")
            setattr(user, key, value.strip() if key == "name" else value)
        if not user.name:
            raise HTTPException(422, "Name is required")
        audit(session, user, "user.update_profile", "user", user.id)
        session.add(user)
        commit(session)
        return {"user": public_user(user, session)}

    @router.post("/profile/password", dependencies=writes)
    def update_password(data: PasswordInput, user=UserDep, session: Session = SessionDep):
        try:
            valid = bcrypt.checkpw(data.current_password.encode(), user.hashed_password.encode())
        except ValueError:
            valid = False
        if not valid:
            raise HTTPException(400, "Current password is incorrect")
        user.hashed_password = password_hash(data.new_password)
        revoke_sessions(session, user.id)
        user.reset_token = None
        user.reset_token_expires = None
        session.add(user)
        audit(session, user, "user.change_password", "user", user.id)
        commit(session)
        return {"ok": True}

    @router.post("/password-reset/request", dependencies=writes)
    def request_reset(data: ResetRequest, request: Request, session: Session = SessionDep):
        app.state.check_auth_identity(request, data.email, limit=5)
        user = session.exec(select(User).where(User.email == data.email.strip().lower(), User.is_active == True)).first()
        if user:
            token = secrets.token_urlsafe(32)
            user.reset_token = hashlib.sha256(token.encode()).hexdigest()
            user.reset_token_expires = utcnow() + timedelta(hours=1)
            session.add(user)
            origin = os.environ.get("SENSI_PUBLIC_URL", "http://localhost:8001").rstrip("/")
            link = f"{origin}/learn/#/reset-password?token={token}"
            lang = ui_language(user)
            subject = message(lang, "email.passwordReset.subject")
            body = message(lang, "email.passwordReset.body", link=link)
            subject, body = render_email(session, "password_reset", user, subject, body, {"login_url": link})
            mail.queue_and_send(session, user_id=user.id, event_key=f"reset:{uuid.uuid4().hex}",
                                recipient=user.email, subject=subject, body=body, immediate=True, lang=lang)
            commit(session)
        return {"ok": True}

    @router.post("/password-reset/confirm", dependencies=writes)
    def confirm_reset(data: ResetConfirm, request: Request, session: Session = SessionDep):
        app.state.check_auth_identity(request, data.token, limit=10)
        token_hash = hashlib.sha256(data.token.encode()).hexdigest()
        user = session.exec(select(User).where(User.reset_token == token_hash, User.is_active == True)).first()
        if not user or not user.reset_token_expires or user.reset_token_expires <= utcnow():
            raise HTTPException(400, "Invalid or expired reset link")
        hashed = password_hash(data.password)
        consumed = session.exec(update(User).where(User.id == user.id, User.reset_token == token_hash,
            User.reset_token_expires > utcnow()).values(hashed_password=hashed, reset_token=None,
                                                       reset_token_expires=None)).rowcount
        if consumed != 1:
            session.rollback()
            raise HTTPException(400, "Invalid or expired reset link")
        revoke_sessions(session, user.id)
        audit(session, user, "user.reset_password", "user", user.id)
        commit(session)
        return {"ok": True}

    @router.get("/notifications")
    def notifications(user=UserDep, session: Session = SessionDep):
        rows = session.exec(select(Notification).where(Notification.user_id == user.id)
                            .order_by(Notification.created_at.desc()).limit(200)).all()
        return {"notifications": [row.model_dump() for row in rows],
                "unread_count": sum(row.read_at is None for row in rows)}

    @router.post("/notifications/{notification_id}/read", dependencies=writes)
    def read_notification(notification_id: int, user=UserDep, session: Session = SessionDep):
        row = require(session, Notification, notification_id, user)
        if row.user_id != user.id:
            raise HTTPException(404, "Notification not found")
        row.read_at = row.read_at or utcnow()
        session.add(row)
        commit(session)
        return {"ok": True}

    @router.post("/notifications/read-all", dependencies=writes)
    def read_all_notifications(user=UserDep, session: Session = SessionDep):
        rows = session.exec(select(Notification).where(Notification.user_id == user.id,
            Notification.read_at.is_(None))).all()
        for row in rows:
            row.read_at = utcnow()
            session.add(row)
        commit(session)
        return {"marked": len(rows)}

    @router.get("/history")
    def history(lang: LangCode | None = None, user=UserDep, session: Session = SessionDep):
        selected = content_language(session, user, lang)
        rows = session.exec(select(QuizAttempt, Module, Course)
                .join(Module, Module.id == QuizAttempt.module_id).join(Course, Course.id == Module.course_id)
                .where(QuizAttempt.user_id == user.id).order_by(QuizAttempt.attempted_at.desc())).all()
        module_titles = bulk_field(session, "module", [module.id for _, module, _ in rows], "title", selected)
        course_titles = bulk_field(session, "course", [course.id for _, _, course in rows], "title", selected)
        attempts = [{**attempt.model_dump(), "module_title": module_titles.get(module.id, module.title),
                    "course_id": course.id, "course_title": course_titles.get(course.id, course.title),
                    "course_kind": course.kind}
                    for attempt, module, course in rows]
        # Exam attempts, in the same list (negative ids keep them apart from module attempts).
        for attempt, course in session.exec(select(ExamAttempt, Course).join(Course, Course.id == ExamAttempt.course_id)
                .where(ExamAttempt.user_id == user.id, ExamAttempt.submitted_at != None)).all():  # noqa: E711
            attempts.append({"id": -attempt.id, "module_id": None, "module_title": "", "course_id": course.id,
                "course_title": course_field(session, course, "title", selected), "course_kind": course.kind, "is_exam": True,
                "score": attempt.score, "raw_score": attempt.raw_score, "max_score": attempt.max_score, "passed": bool(attempt.passed),
                "attempted_at": attempt.submitted_at})
        attempts.sort(key=lambda row: row["attempted_at"], reverse=True)
        certificates = []
        for course in learner_courses(session, user, selected):
            if course["kind"] not in ("course", "exam"):
                continue
            evidence = completion_evidence(session, user, course["id"])
            if course["completion_pct"] >= 100 and evidence:
                certificates.append({"course_id": course["id"], "title": course["title"],
                    "completed_at": evidence["completed_at"],
                    "url": f"/api/native/courses/{course['id']}/certificate?lang={selected}"})
        return {"attempts": attempts, "certificates": certificates}

    @router.get("/courses/{course_id}/certificate")
    def certificate(course_id: int, lang: LangCode | None = None,
                    user=UserDep, session: Session = SessionDep):
        selected = content_language(session, user, lang)
        course = next((row for row in learner_courses(session, user, selected) if row["id"] == course_id), None)
        evidence = completion_evidence(session, user, course_id) if course else None
        if not course or course["kind"] not in ("course", "exam") or course["completion_pct"] < 100 or not evidence:
            raise HTTPException(403, "Complete every module to download the certificate")
        from api.certificates import generate_certificate
        config = get_org_config(session, user.organization_id)
        logo_path = None
        # Only uploaded local images can enter ReportLab; never resolve an arbitrary URL.
        logo = urlsplit(config.logo_url or "")
        match = re.fullmatch(r"/api/native/media/([a-f0-9]{32})/([^/]+)", logo.path)
        if not logo.scheme and not logo.netloc and match:
            asset = session.get(MediaAsset, match[1])
            if asset and asset.filename == match[2] and asset.media_type in {"image/png", "image/jpeg", "image/webp"}:
                candidate = (media_root / asset.storage_name).resolve()
                if candidate.parent == media_root and candidate.is_file() and candidate.stat().st_size < 4_000_000:
                    logo_path = candidate
        document = generate_certificate(user.name, course["title"], config.company_name, selected,
            evidence["completed_at"], evidence["average_score"], logo_path)
        return Response(document, media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="certificate-{course_id}.pdf"'})

    def validate_user_values(session, values, organization_id, existing=None):
        if "email" in values:
            email = (values["email"] or "").strip().lower()
            if not EMAIL_RE.fullmatch(email) or len(email) > 255:
                raise HTTPException(422, "Invalid email address")
            duplicate = session.exec(select(User).where(User.email == email)).first()
            if duplicate and (not existing or duplicate.id != existing.id):
                raise HTTPException(409, "Email address already exists")
            values["email"] = email
        if "name" in values:
            values["name"] = (values["name"] or "").strip()
            if not values["name"] or len(values["name"]) > 150:
                raise HTTPException(422, "Name is required (maximum 150 characters)")
        if values.get("team_id") is not None:
            team = session.get(Team, values["team_id"])
            if not team or team.organization_id != organization_id:
                raise HTTPException(404, "Record not found")
        alias = values.pop("lang", None)
        if alias is not None and values.get("ui_lang") is None:
            values["ui_lang"] = alias
        if "ui_lang" in values and values["ui_lang"] is None:
            values.pop("ui_lang")
        for key in ("role", "is_active"):
            if key in values and values[key] is None:
                raise HTTPException(422, f"{key} cannot be null")
        return values

    def create_user_record(session, values, actor, organization_id=None):
        organization_id = actor.organization_id if organization_id is None else organization_id
        org = session.get(Organization, organization_id) if organization_id is not None else None
        if org and org.max_users is not None:
            current = len(session.exec(select(User).where(User.organization_id == organization_id)).all())
            if current >= org.max_users:
                raise HTTPException(409, f"This organization has reached its user limit ({org.max_users}).")
        values = validate_user_values(session, dict(values), organization_id)
        # New accounts start in the organization's default language unless one was chosen.
        values.setdefault("ui_lang", get_org_config(session, organization_id).default_lang or "fr")
        password = values.pop("password", None) or secrets.token_urlsafe(14)
        user = User(**values, organization_id=organization_id, hashed_password=password_hash(password))
        session.add(user)
        session.flush()
        # Passwords never enter notifications, audit logs, or API responses.
        token = secrets.token_urlsafe(32)
        user.reset_token = hashlib.sha256(token.encode()).hexdigest()
        user.reset_token_expires = utcnow() + timedelta(hours=1)
        origin = os.environ.get("SENSI_PUBLIC_URL", "http://localhost:8001").rstrip("/")
        link = f"{origin}/learn/#/reset-password?token={token}"
        lang = ui_language(user)
        org_name = org.name if org else message(lang, "email.yourOrganization")
        title = message(lang, "email.invitation.subject")
        body = message(lang, "email.invitation.body", name=user.name, organization=org_name, link=link)
        title, body = render_email(session, "invitation", user, title, body, {"login_url": link})
        mail.queue_and_send(session, user_id=user.id, event_key=f"invite:{user.id}:{uuid.uuid4().hex}",
                            recipient=user.email, subject=title, body=body, immediate=True, lang=lang)
        audit(session, actor, "admin.user.create", "user", user.id)
        return user

    @router.get("/admin/users")
    def list_users(user=AdminDep, session: Session = SessionDep):
        return {"users": [public_user(row, session) for row in session.exec(select(User)
            .where(User.organization_id == user.organization_id).order_by(User.id)).all()]}

    @router.post("/admin/users", dependencies=writes)
    def create_user(data: UserInput, user=AdminDep, session: Session = SessionDep):
        row = create_user_record(session, data.model_dump(), user)
        commit(session)
        return {"user": public_user(row, session)}

    @router.patch("/admin/users/{user_id}", dependencies=writes)
    def patch_user(user_id: int, data: UserPatch, user=AdminDep, session: Session = SessionDep):
        row = require(session, User, user_id, user)
        values = validate_user_values(session, data.model_dump(exclude_unset=True), user.organization_id, row)
        if row.role == "admin" and row.is_active and (values.get("role", row.role) != "admin" or values.get("is_active") is False):
            admins = session.exec(select(User).where(User.role == "admin", User.is_active == True,
                User.organization_id == user.organization_id)).all()
            if len(admins) <= 1 or row.id == user.id:
                raise HTTPException(409, "Keep an active administrator; your own role cannot be removed")
        password = values.pop("password", None)
        if password:
            row.hashed_password = password_hash(password)
            row.reset_token = None
            row.reset_token_expires = None
            revoke_sessions(session, row.id)
        if values.get("email", row.email) != row.email:
            row.reset_token = None
            row.reset_token_expires = None
            revoke_sessions(session, row.id)
        for key, value in values.items():
            setattr(row, key, value)
        session.add(row)
        audit(session, user, "admin.user.update", "user", row.id, {"fields": list(values)})
        commit(session)
        return {"user": public_user(row, session)}

    @router.delete("/admin/users/{user_id}", dependencies=writes)
    def deactivate_user(user_id: int, user=AdminDep, session: Session = SessionDep):
        return patch_user(user_id, UserPatch(is_active=False), user, session)

    @router.get("/admin/users/template.csv")
    def users_template(user=AdminDep):
        return csv_response([{"email": "employee@example.com", "name": "Employee", "role": "user", "team_id": "", "lang": "fr"}], "users-template.csv")

    @router.post("/admin/users/import", dependencies=writes)
    def import_users(data: CSVInput, user=AdminDep, session: Session = SessionDep):
        try:
            reader = csv.DictReader(io.StringIO(data.csv.lstrip("\ufeff")))
            if not reader.fieldnames or not {"email", "name"}.issubset(reader.fieldnames):
                raise HTTPException(422, "CSV headers must include email and name")
            rows = list(reader)
        except csv.Error:
            raise HTTPException(422, "Invalid CSV") from None
        if len(rows) > 10000:
            raise HTTPException(422, "Maximum 10000 users per import")
        valid, errors, seen = [], [], set()
        for index, raw in enumerate(rows, 2):
            try:
                payload = {key: value for key, value in raw.items() if key and value != ""}
                if payload.get("team_id"):
                    payload["team_id"] = int(payload["team_id"])
                payload = UserInput(**payload).model_dump()
                validate_user_values(session, payload, user.organization_id)
                if payload["email"] in seen:
                    raise ValueError("Duplicate email in this file")
                seen.add(payload["email"])
                valid.append({"row": index, "data": payload})
            except (ValueError, TypeError, HTTPException) as exc:
                errors.append({"row": index, "message": str(exc.detail if isinstance(exc, HTTPException) else exc)[:250]})
        created = 0
        if not data.dry_run and (not errors or data.allow_partial):
            for entry in valid:
                create_user_record(session, entry["data"], user)
                created += 1
            audit(session, user, "admin.users.import", details={"created": created})
            commit(session)
        return {"valid": [{"row": item["row"], **{k: v for k, v in item["data"].items() if k != "password"}} for item in valid],
                "errors": errors, "created": created, "dry_run": data.dry_run}

    def team_dto(session, team, courses=None):
        managers = sorted(session.exec(select(TeamManager.user_id).where(TeamManager.team_id == team.id)).all())
        count = len(session.exec(collaborators_query([team.id])).all())
        return {"id": team.id, "organization_id": team.organization_id, "name": team.name, "level": team.level,
                "manager_ids": managers, "members_count": count,
                "courses_count": len(team_course_ids(session, team, courses))}

    def set_team(session, team, data, user):
        manager_ids = set(data.manager_ids)
        for manager_id in manager_ids:
            manager_user = require(session, User, manager_id, user)
            if manager_user.role not in ("manager", "admin") or not manager_user.is_active:
                raise HTTPException(422, "Each team manager must be an active manager or administrator")
        team.name = data.name.strip()
        if not team.name:
            raise HTTPException(422, "Team name is required")
        team.level = data.level
        session.add(team)
        session.flush()
        session.exec(delete(TeamManager).where(TeamManager.team_id == team.id))
        for manager_id in manager_ids:
            session.add(TeamManager(team_id=team.id, user_id=manager_id))

    @router.get("/admin/teams")
    def list_teams(user=AdminDep, session: Session = SessionDep):
        courses = published_courses(session, user.organization_id)
        return {"teams": [team_dto(session, team, courses) for team in session.exec(select(Team)
            .where(Team.organization_id == user.organization_id).order_by(Team.id)).all()]}

    @router.post("/admin/teams", dependencies=writes)
    def create_team(data: TeamInput, user=AdminDep, session: Session = SessionDep):
        team = Team(name=data.name, organization_id=user.organization_id)
        set_team(session, team, data, user)
        audit(session, user, "admin.team.create", "team", team.id)
        commit(session)
        return {"team": team_dto(session, team)}

    @router.patch("/admin/teams/{team_id}", dependencies=writes)
    def patch_team(team_id: int, data: TeamInput, user=AdminDep, session: Session = SessionDep):
        team = require(session, Team, team_id, user)
        set_team(session, team, data, user)
        audit(session, user, "admin.team.update", "team", team.id)
        commit(session)
        return {"team": team_dto(session, team)}

    @router.delete("/admin/teams/{team_id}", dependencies=writes)
    def delete_team(team_id: int, user=AdminDep, session: Session = SessionDep):
        team = require(session, Team, team_id, user)
        if (session.exec(select(User).where(User.team_id == team_id)).first()
                or session.exec(select(Assignment).where(Assignment.team_id == team_id)).first()):
            raise HTTPException(409, "Remove members and assignments before deleting the team")
        session.exec(delete(TeamManager).where(TeamManager.team_id == team_id))
        session.exec(delete(CourseException).where(CourseException.team_id == team_id))
        session.delete(team)
        audit(session, user, "admin.team.delete", "team", team_id)
        commit(session)
        return {"ok": True}

    def exception_dto(session, row):
        course = session.get(Course, row.course_id)
        team = session.get(Team, row.team_id) if row.team_id else None
        target = session.get(User, row.user_id) if row.user_id else None
        return {**row.model_dump(), "course_title": course.title if course else "", "course_level": course.level if course else None,
                "team_name": team.name if team else None, "user_name": target.name if target else None}

    def org_exceptions_query(user):
        team_ids = select(Team.id).where(Team.organization_id == user.organization_id)
        user_ids = select(User.id).where(User.organization_id == user.organization_id)
        return select(CourseException).where(or_(CourseException.team_id.in_(team_ids),
                                                 CourseException.user_id.in_(user_ids))).order_by(CourseException.id)

    @router.get("/admin/exceptions")
    def list_exceptions(user=AdminDep, session: Session = SessionDep):
        return {"exceptions": [exception_dto(session, row) for row in session.exec(org_exceptions_query(user)).all()]}

    @router.post("/admin/exceptions", dependencies=writes)
    def create_exception(data: ExceptionInput, user=AdminDep, session: Session = SessionDep):
        """Admin-only override: add or remove one course for a team or a user, at any level, without
        touching the team's level. A later exception for the same target and course replaces it."""
        if (data.team_id is None) == (data.user_id is None):
            raise HTTPException(422, "Target exactly one team or one user")
        course = require(session, Course, data.course_id, user)
        if course.status != "published":
            raise HTTPException(422, "Only published courses can be attributed")
        if data.team_id is not None:
            require(session, Team, data.team_id, user)
        else:
            require(session, User, data.user_id, user)
        session.exec(delete(CourseException).where(CourseException.course_id == data.course_id,
            CourseException.team_id == data.team_id if data.team_id is not None else CourseException.team_id.is_(None),
            CourseException.user_id == data.user_id if data.user_id is not None else CourseException.user_id.is_(None)))
        row = CourseException(course_id=data.course_id, team_id=data.team_id, user_id=data.user_id,
                              mode=data.mode, created_by=user.id)
        session.add(row)
        session.flush()
        audit(session, user, "admin.exception.save", "course_exception", row.id,
              {"mode": data.mode, "course_id": data.course_id, "team_id": data.team_id, "user_id": data.user_id})
        commit(session)
        return {"exception": exception_dto(session, row)}

    @router.delete("/admin/exceptions/{exception_id}", dependencies=writes)
    def delete_exception(exception_id: int, user=AdminDep, session: Session = SessionDep):
        row = require(session, CourseException, exception_id, user)
        session.delete(row)
        audit(session, user, "admin.exception.delete", "course_exception", exception_id)
        commit(session)
        return {"ok": True}

    @router.get("/admin/courses")
    def list_admin_courses(user=AdminDep, session: Session = SessionDep):
        return {"courses": [course_dto(session, row) for row in session.exec(select(Course)
            .where(Course.organization_id.in_(course_owner_ids(session, user.organization_id))).order_by(Course.id)).all()]}

    @router.get("/admin/courses/{course_id}")
    def get_admin_course(course_id: int, user=AdminDep, session: Session = SessionDep):
        return {"course": course_dto(session, require(session, Course, course_id, user), True)}

    @router.get("/studio/courses")
    def list_studio_courses(user=AuthorDep, session: Session = SessionDep):
        """The author's own courses: the shared catalog for the SUPERADMIN, the Organization's for an ADMIN."""
        return {"courses": [course_dto(session, row) for row in session.exec(select(Course)
            .where(Course.organization_id == author_organization_id(session, user)).order_by(Course.id)).all()]}

    @router.get("/studio/catalog")
    def list_shared_catalog(user=AuthorDep, session: Session = SessionDep):
        """The shared catalog as an Organization ADMIN sees it: published courses, read-only."""
        return {"courses": [course_dto(session, row) for row in session.exec(select(Course)
            .where(Course.organization_id == platform_organization_id(session), Course.status == "published")
            .order_by(Course.id)).all()]}

    @router.get("/studio/courses/{course_id}")
    def get_studio_course(course_id: int, user=AuthorDep, session: Session = SessionDep):
        course = readable(session, course_id, user)
        return {"course": {**course_dto(session, course, True),
                           "read_only": course.organization_id != author_organization_id(session, user)}}

    @router.post("/studio/courses", dependencies=writes)
    def create_course(data: CourseInput, user=AuthorDep, session: Session = SessionDep):
        check_authoring_quota(session, user, 1, data.kind)
        course = Course(**data.model_dump(), organization_id=author_organization_id(session, user))
        session.add(course)
        session.flush()
        audit(session, user, "admin.course.create", "course", course.id)
        commit(session)
        return {"course": course_dto(session, course, True)}

    @router.patch("/studio/courses/{course_id}", dependencies=writes)
    def patch_course(course_id: int, data: CoursePatch, user=AuthorDep, session: Session = SessionDep):
        course = owned(session, Course, course_id, user)
        values = data.model_dump(exclude_unset=True)
        if any(value is None for value in values.values()):
            raise HTTPException(422, "Course values cannot be null")
        for key, value in values.items():
            if key in ("title", "description") and value != getattr(course, key):
                mark_outdated(session, "course", course.id, key, value)
            setattr(course, key, value)
        session.add(course)
        audit(session, user, "admin.course.update", "course", course.id)
        commit(session)
        return {"course": course_dto(session, course, True)}

    @router.post("/studio/courses/{course_id}/publish", dependencies=writes)
    def publish_course(course_id: int, user=AuthorDep, session: Session = SessionDep):
        course = owned(session, Course, course_id, user)
        modules = course_modules(session, course.id)
        if course.kind == "exam":
            if not exams.pool(session, course):
                raise HTTPException(422, "Choose source courses that have exam questions before publishing")
        elif not modules:
            raise HTTPException(422, "Add at least one module before publishing")
        for module in modules:
            validate_module(session, module)
        changed = session.exec(update(Course).where(Course.id == course.id, Course.status != "published")
                               .values(status="published", published_at=utcnow())).rowcount
        if changed:
            audit(session, user, "admin.course.publish", "course", course.id)
            commit(session)
        else:
            session.rollback()
        session.refresh(course)
        return {"course": course_dto(session, course, True)}

    @router.delete("/studio/courses/{course_id}", dependencies=writes)
    def delete_course(course_id: int, user=AuthorDep, session: Session = SessionDep):
        course = owned(session, Course, course_id, user)
        modules = course_modules(session, course_id)
        ids = [module.id for module in modules]
        if ids:
            from api.media_progress import MediaBookmark
            for model in (Progress, QuizAttempt, NativeProgress, NativeAttempt, MediaBookmark):
                if session.exec(select(model).where(model.module_id.in_(ids))).first():
                    raise HTTPException(409, "This course has learner history and must be retained")
            for question in session.exec(select(QuizQuestion).where(QuizQuestion.module_id.in_(ids))).all():
                question.module_id = None
                session.add(question)
        if session.exec(select(ExamAttempt).where(ExamAttempt.course_id == course_id)).first():
            raise HTTPException(409, "This course has learner history and must be retained")
        # Its exam pool stays in the question bank, detached (like module questions above).
        for question in session.exec(select(QuizQuestion).where(QuizQuestion.exam_course_id == course_id)).all():
            question.exam_course_id = question.exam_module_id = None
            session.add(question)
        session.exec(delete(Assignment).where(Assignment.course_id == course_id))
        session.exec(delete(ProfileCourse).where(ProfileCourse.course_id == course_id))
        session.exec(delete(CourseException).where(CourseException.course_id == course_id))
        session.exec(delete(ExamGrant).where(ExamGrant.course_id == course_id))
        session.exec(delete(CourseExam).where(CourseExam.course_id == course_id))
        session.flush()
        for module in modules:
            session.delete(module)
        session.flush()
        session.delete(course)
        audit(session, user, "admin.course.delete", "course", course_id)
        commit(session)
        return {"ok": True}

    @router.post("/studio/courses/{course_id}/archive", dependencies=writes)
    def archive_course(course_id: int, user=AuthorDep, session: Session = SessionDep):
        course = owned(session, Course, course_id, user)
        if course.status != "archived":
            course.status = "archived"
            session.add(course)
            audit(session, user, "admin.course.archive", "course", course.id)
            commit(session)
        return {"course": course_dto(session, course, True)}

    @router.post("/studio/courses/{course_id}/restore", dependencies=writes)
    def restore_course(course_id: int, user=AuthorDep, session: Session = SessionDep):
        course = owned(session, Course, course_id, user)
        if course.status == "archived":
            course.status = "draft"
            session.add(course)
            audit(session, user, "admin.course.restore", "course", course.id)
            commit(session)
        return {"course": course_dto(session, course, True)}

    @router.post("/studio/courses/{course_id}/modules", dependencies=writes)
    def create_module(course_id: int, data: ModuleInput, user=AuthorDep, session: Session = SessionDep):
        course = owned(session, Course, course_id, user)
        values = module_values(data)
        check_module_kind(course, values["content_type"])
        if values.get("order_index") is None:
            values["order_index"] = len(course_modules(session, course_id))
        module = Module(course_id=course_id, **values)
        if course.status == "published":
            validate_module(session, module)
        session.add(module)
        session.flush()
        audit(session, user, "admin.module.create", "module", module.id)
        commit(session)
        return {"module": module_dto(module)}

    @router.patch("/studio/modules/{module_id}", dependencies=writes)
    def patch_module(module_id: int, data: ModuleInput, user=AuthorDep, session: Session = SessionDep):
        module = owned(session, Module, module_id, user)
        values = module_values(data)
        check_module_kind(owned(session, Course, module.course_id, user), values["content_type"])
        if "title" in values and values["title"] != module.title:
            mark_outdated(session, "module", module.id, "title", values["title"])
        if "article_fr" in values and module.content_type == "learning_blocks":
            mark_module_blocks_outdated(session, module.id, module.article_fr, values["article_fr"])
        if "article_fr" in values and module.content_type == "simulation":
            mark_simulation_outdated(session, module.id, module.article_fr, values["article_fr"])
        for key, value in values.items():
            if key != "order_index" or value is not None:
                setattr(module, key, value)
        course = owned(session, Course, module.course_id, user)
        if course.status == "published":
            validate_module(session, module)
        session.add(module)
        audit(session, user, "admin.module.update", "module", module.id)
        commit(session)
        return {"module": module_dto(module)}

    @router.delete("/studio/modules/{module_id}", dependencies=writes)
    def delete_module(module_id: int, user=AuthorDep, session: Session = SessionDep):
        module = owned(session, Module, module_id, user)
        from api.media_progress import MediaBookmark
        for model in (Progress, QuizAttempt, NativeProgress, NativeAttempt, MediaBookmark):
            if session.exec(select(model).where(model.module_id == module_id)).first():
                raise HTTPException(409, "This module has learner history; archive its course instead")
        course = owned(session, Course, module.course_id, user)
        if course.status == "published" and len(course_modules(session, course.id)) <= 1:
            raise HTTPException(409, "A published course must retain at least one module")
        for question in session.exec(select(QuizQuestion).where(QuizQuestion.module_id == module_id)).all():
            question.module_id = None
            session.add(question)
        session.delete(module)
        audit(session, user, "admin.module.delete", "module", module_id)
        commit(session)
        return {"ok": True}

    @router.post("/studio/courses/{course_id}/reorder", dependencies=writes)
    def reorder_modules(course_id: int, data: dict, user=AuthorDep, session: Session = SessionDep):
        owned(session, Course, course_id, user)
        modules = course_modules(session, course_id)
        ids = data.get("module_ids", [])
        if not isinstance(ids, list) or any(type(value) is not int for value in ids) or len(ids) != len(set(ids)) or set(ids) != {module.id for module in modules}:
            raise HTTPException(422, "Provide every module ID exactly once")
        for module in modules:
            module.order_index = ids.index(module.id)
            session.add(module)
        audit(session, user, "admin.module.reorder", "course", course_id)
        commit(session)
        return {"modules": [module_dto(module) for module in course_modules(session, course_id)]}

    @router.get("/studio/modules/{module_id}/preview")
    def preview_module(module_id: int, lang: LangCode = "fr", user=AuthorDep, session: Session = SessionDep):
        module = require(session, Module, module_id, user)
        readable(session, module.course_id, user)
        validate_module(session, module)
        translations = module_translations(session, module, lang)
        content, _, count = parse_content(module, lang, translations)
        config = get_org_config(session, author_organization_id(session, user))
        return {"id": module.id, "title": module_title(module, lang, translations),
                "type": module.content_type, "version": content_version(module), "content": content,
                "threshold": config.min_pass_score, "positions": count, "preview": True}

    class SimulationCheckInput(Input):
        content: dict

    @router.post("/studio/simulations/check", dependencies=writes)
    def check_simulation(data: SimulationCheckInput, user=AuthorDep, session: Session = SessionDep):
        """Every problem of a simulation at once, for the studio: structure (the first one pydantic finds) or
        quality checks (errors block publication, warnings are advice)."""
        from api import simulation
        try:
            content = simulation.load(data.content)
        except ValueError as exc:
            errors = getattr(exc, "errors", None)
            messages = [f"{'.'.join(str(part) for part in item['loc'])}: {item['msg']}" for item in errors()][:20] if callable(errors) else [str(exc)[:300]]
            return {"issues": [{"level": "error", "code": "structure", "element": "", "message": message} for message in messages]}
        return {"issues": simulation.quality_issues(content)}

    class SimulationPreviewInput(Input):
        lang: LangCode = "fr"
        path: list[str] = Field(default_factory=list, max_length=100)

    @router.post("/studio/modules/{module_id}/simulation/preview", dependencies=writes)
    def preview_simulation(module_id: int, data: SimulationPreviewInput, user=AuthorDep, session: Session = SessionDep):
        """Plays a simulation without recording anything: the studio keeps the path and sends it back with
        each decision, the server grades it exactly as for a learner."""
        from api import simulation
        module = require(session, Module, module_id, user)
        readable(session, module.course_id, user)
        if module.content_type != "simulation":
            raise HTTPException(404, "Record not found")
        try:
            content = simulation.load(module.article_fr or "{}")
            graph = simulation.Graph(content)
            translations = module_translations(session, module, data.lang).get("blocks")
            played, current = graph.replay(data.path)
            threshold = get_org_config(session, author_organization_id(session, user)).min_pass_score
            result = graph.result(played, current, threshold) if current.kind == "end" else None
            state = simulation.public_state(graph, data.path, translations, result)
        except ValueError as exc:
            raise HTTPException(422, str(exc)[:300]) from None
        return {"intro": simulation.public_intro(content, translations), "state": state,
                "completion_pct": graph.completion(played, current, result), "path": data.path, "preview": True}

    class DraftPreviewInput(Input):
        content: dict
        path: list[str] = Field(default_factory=list, max_length=100)

    @router.post("/studio/simulations/preview", dependencies=writes)
    def preview_simulation_draft(data: DraftPreviewInput, user=AuthorDep, session: Session = SessionDep):
        """Plays a simulation that is not imported yet (AI draft, pasted JSON): same grading as a saved one,
        nothing is recorded."""
        from api import simulation
        try:
            content = simulation.load(data.content)
            graph = simulation.Graph(content)
            played, current = graph.replay(data.path)
            threshold = get_org_config(session, author_organization_id(session, user)).min_pass_score
            result = graph.result(played, current, threshold) if current.kind == "end" else None
            state = simulation.public_state(graph, data.path, None, result)
        except ValueError as exc:
            raise HTTPException(422, str(exc)[:300]) from None
        return {"intro": simulation.public_intro(content), "state": state,
                "completion_pct": graph.completion(played, current, result), "path": data.path, "preview": True}

    @router.get("/studio/courses/{course_id}/translations")
    def course_translation_status(course_id: int, lang: LangCode, user=AuthorDep, session: Session = SessionDep):
        owned(session, Course, course_id, user)
        if lang == "fr":
            raise HTTPException(422, "French is the source language; there is nothing to translate into it")
        targets = translation_targets(session, "course", course_id)
        rows = {(row.scope, row.scope_id, row.block_id, row.field): row for row in session.exec(select(Translation)
            .where(Translation.lang == lang, Translation.scope.in_({t[0] for t in targets}),
                   Translation.scope_id.in_({t[1] for t in targets} or {-1}))).all()}
        entries = []
        counts = {"missing": 0, "generated": 0, "reviewed": 0, "outdated": 0}
        for scope, scope_id, block_id, field, canonical in targets:
            row = rows.get((scope, scope_id, block_id, field))
            status = row.status if row else "missing"
            counts[status] += 1
            entries.append({"scope": scope, "scope_id": scope_id, "block_id": block_id, "field": field,
                "canonical": canonical, "value": row.value if row else None, "status": status,
                "updated_at": row.updated_at if row else None})
        return {"lang": lang, "counts": counts, "entries": entries}

    class TranslationPatch(Input):
        scope: Literal["course", "module", "block", "question"]
        scope_id: int
        block_id: str = ""
        field: str = Field(min_length=1, max_length=80)
        lang: LangCode
        value: str = Field(max_length=40000)

    @router.patch("/studio/translations", dependencies=writes)
    def correct_translation(data: TranslationPatch, user=AuthorDep, session: Session = SessionDep):
        if data.lang == "fr":
            raise HTTPException(422, "French is the source language; edit the course, module, block or question directly")
        owned(session, {"course": Course, "module": Module, "block": Module, "question": QuizQuestion}[data.scope], data.scope_id, user)
        targets = translation_targets(session, "course", data.scope_id) if data.scope == "course" \
            else translation_targets(session, data.scope, data.scope_id, data.block_id)
        # For scope in {"module","block","question"}, `scope_id` may in fact be a module the
        # correction targets a question/block underneath — course-scoped means scope_id IS the
        # course, so walk it fully; otherwise translation_targets(scope, scope_id, block_id) already
        # covers module/block, but a question correction needs the owning course's full listing too.
        match = next((t for t in targets if t[0] == data.scope and t[2] == data.block_id and t[3] == data.field), None)
        if match is None and data.scope == "question":
            question = owned(session, QuizQuestion, data.scope_id, user)
            if question.module_id or question.exam_course_id:
                targets = translation_targets(session, "module", question.module_id) if question.module_id \
                    else _question_targets(question)
                match = next((t for t in targets if t[0] == "question" and t[1] == data.scope_id and t[3] == data.field), None)
        if match is None:
            raise HTTPException(404, "Unknown translation target")
        if not valid_translation(data.field, match[4], data.value):
            raise HTTPException(422, "Translated choices must be a JSON list with one non-empty entry per choice"
                                if data.field == "choices" else "A translation cannot be empty")
        row = session.exec(select(Translation).where(Translation.scope == data.scope, Translation.scope_id == data.scope_id,
            Translation.block_id == data.block_id, Translation.field == data.field, Translation.lang == data.lang)).first()
        if not row:
            row = Translation(scope=data.scope, scope_id=data.scope_id, block_id=data.block_id,
                              field=data.field, lang=data.lang)
        row.value = data.value
        row.status = "reviewed"
        row.source_hash = hashlib.sha256(match[4].encode()).hexdigest()
        row.updated_at = utcnow()
        session.add(row)
        audit(session, user, "admin.translation.correct", data.scope, data.scope_id, {"field": data.field, "lang": data.lang})
        commit(session)
        return {"ok": True}

    @router.get("/studio/courses/{course_id}/export")
    def export_course(course_id: int, user=AuthorDep, session: Session = SessionDep):
        course = owned(session, Course, course_id, user)
        data = course_dto(session, course, True)
        for key in ("id", "organization_id", "created_at", "published_at", "status", "assignments", "modules_count", "assignments_count", "compatible", "issues", "requires_conversion"):
            data.pop(key, None)
        for module in data["modules"]:
            attached = session.exec(select(QuizQuestion).where(QuizQuestion.module_id == module["id"])
                                    .order_by(QuizQuestion.id)).all()
            module["questions"] = [{key: value for key, value in question.model_dump(mode="json").items()
                                    if key in QuestionInput.model_fields and key != "module_id"} for question in attached]
            for key in ("id", "course_id", "order_index"):
                module.pop(key, None)
            if "content" in module:
                module.pop("article_fr", None)
                module.pop("article_en", None)
        return {"schema_version": 2, "courses": [data]}

    @router.post("/studio/courses/{course_id}/duplicate", dependencies=writes)
    def duplicate_course(course_id: int, user=AuthorDep, session: Session = SessionDep):
        """A draft copy in the author's own courses, with its modules, questions, exam settings and
        translations. Copying a catalog course lets an Organization adapt it; the copy no longer follows
        the catalog's updates."""
        source = readable(session, course_id, user)
        check_authoring_quota(session, user, 1, source.kind)
        org_id = author_organization_id(session, user)
        title = source.title if source.organization_id != org_id else (source.title + " (copie)")[:255]
        course = Course(**{key: value for key, value in source.model_dump().items()
                           if key not in ("id", "uid", "organization_id", "status", "published_at", "created_at", "title")},
                        title=title, organization_id=org_id, status="draft")
        session.add(course)
        session.flush()
        modules = {}
        for module in course_modules(session, source.id):
            copy = Module(**{key: value for key, value in module.model_dump().items() if key not in ("id", "course_id")},
                          course_id=course.id)
            session.add(copy)
            session.flush()
            modules[module.id] = copy.id
        questions = {}
        attached = session.exec(select(QuizQuestion).where(or_(QuizQuestion.module_id.in_(list(modules) or [-1]),
                                                               QuizQuestion.exam_course_id == source.id))).all()
        for question in attached:
            copy = QuizQuestion(**{key: value for key, value in question.model_dump().items()
                                   if key not in ("id", "organization_id", "module_id", "exam_course_id", "exam_module_id",
                                                  "created_at", "updated_at")},
                                organization_id=org_id, module_id=modules.get(question.module_id),
                                exam_course_id=course.id if question.exam_course_id == source.id else None,
                                exam_module_id=modules.get(question.exam_module_id))
            session.add(copy)
            session.flush()
            snapshot_question(session, copy, user)
            questions[question.id] = copy.id
        settings = session.get(CourseExam, source.id)
        if settings:
            session.add(CourseExam(**{key: value for key, value in settings.model_dump().items()
                                      if key not in ("course_id", "updated_at")}, course_id=course.id))
        remap = {"course": {source.id: course.id}, "module": modules, "block": modules, "question": questions}
        for scope, ids in remap.items():
            for row in session.exec(select(Translation).where(Translation.scope == scope,
                                                              Translation.scope_id.in_(list(ids) or [-1]))).all():
                session.add(Translation(**{key: value for key, value in row.model_dump().items() if key not in ("id", "scope_id")},
                                        scope_id=ids[row.scope_id]))
        audit(session, user, "admin.course.duplicate", "course", course.id, {"source": source.id})
        commit(session)
        return {"course": course_dto(session, course, True)}

    @router.post("/studio/courses/import", dependencies=writes)
    def import_courses(data: dict, user=AuthorDep, session: Session = SessionDep):
        if data.get("schema_version", 1) not in (1, 2):
            raise HTTPException(422, "Unsupported course export schema version")
        source = data.get("courses")
        if not isinstance(source, list) or not 1 <= len(source) <= 100:
            raise HTTPException(422, "Provide between 1 and 100 courses")
        platform_org_id = author_organization_id(session, user)
        check_authoring_quota(session, user, len(source), *{item.get("kind", "course") for item in source if isinstance(item, dict)})
        imported = []
        for item in source:
            if not isinstance(item, dict):
                raise HTTPException(422, "Invalid course object")
            fields = {key: value for key, value in item.items() if key in CourseInput.model_fields and key != "status"}
            if fields.get("description") is None:
                fields["description"] = ""
            try:
                course_data = CourseInput(**fields)
            except ValueError as exc:
                raise HTTPException(422, str(exc)[:300]) from None
            course = Course(**course_data.model_dump(), organization_id=platform_org_id)
            session.add(course)
            session.flush()
            for index, raw_module in enumerate(item.get("modules", [])):
                try:
                    allowed = {key: value for key, value in raw_module.items() if key in ModuleInput.model_fields}
                    module_data = ModuleInput(**allowed)
                    values = module_values(module_data)
                    check_module_kind(course, values["content_type"])
                    values["order_index"] = index
                    module = Module(course_id=course.id, **values)
                    session.add(module)
                    session.flush()
                    attached = raw_module.get("questions", [])
                    if not isinstance(attached, list) or len(attached) > 1000:
                        raise HTTPException(422, "A module can import at most 1000 attached questions")
                    for raw_question in attached:
                        if not isinstance(raw_question, dict):
                            raise HTTPException(422, "Invalid attached question")
                        question_data = {key: value for key, value in raw_question.items()
                                         if key in QuestionInput.model_fields and key != "module_id"}
                        question = QuizQuestion(**question_values(session, QuestionInput(**question_data, module_id=module.id), user),
                            organization_id=platform_org_id)
                        session.add(question)
                        session.flush()
                        snapshot_question(session, question, user)
                    validate_module(session, module)
                except (ValueError, TypeError, AttributeError) as exc:
                    raise HTTPException(422, str(exc)[:300]) from None
            imported.append(course)
            audit(session, user, "admin.course.import", "course", course.id)
        commit(session)
        return {"courses": [course_dto(session, course, True) for course in imported]}

    # Catalogue export / import (schema 3): every course and simulation of the shared catalogue with its
    # translations, to move the catalogue between instances (staging → production). Courses are matched by
    # their stable `uid` (then by title and kind), so an import updates instead of duplicating; translations
    # are attached by position (module, question) and block id, never by database id.
    def module_questions(session, module_id):
        return list(session.exec(select(QuizQuestion).where(QuizQuestion.module_id == module_id).order_by(QuizQuestion.id)).all())

    def question_payload(question):
        data = {key: value for key, value in question.model_dump(mode="json").items()
                if key in QuestionInput.model_fields and key not in ("module_id", "exam_course_id", "exam_module_id")}
        data["choices"] = data.get("choices") or []  # true/false questions may store null
        return data

    def catalog_course(session, course):
        modules = course_modules(session, course.id)
        questions = {module.id: module_questions(session, module.id) for module in modules}
        payload = []
        for module in modules:
            data = module_dto(module)
            for key in ("id", "course_id", "order_index", "_native_quiz_questions"):
                data.pop(key, None)
            if "content" in data:
                data.pop("article_fr", None)
                data.pop("article_en", None)
            data["questions"] = [question_payload(question) for question in questions[module.id]]
            payload.append(data)
        module_index = {module.id: index for index, module in enumerate(modules)}
        question_index = {question.id: (module_index[module_id], index)
                          for module_id, rows in questions.items() for index, question in enumerate(rows)}
        pool = list(session.exec(select(QuizQuestion).where(QuizQuestion.exam_course_id == course.id).order_by(QuizQuestion.id)).all())
        pool_index = {question.id: index for index, question in enumerate(pool)}
        conditions = [(Translation.scope == "course") & (Translation.scope_id == course.id)]
        if module_index:
            conditions.append(Translation.scope.in_(["module", "block"]) & Translation.scope_id.in_(list(module_index)))
        if question_index or pool_index:
            conditions.append((Translation.scope == "question") & Translation.scope_id.in_(list(question_index) + list(pool_index)))
        translations = []
        for row in session.exec(select(Translation).where(or_(*conditions)).order_by(Translation.id)).all():
            entry = {"scope": row.scope, "block_id": row.block_id, "field": row.field, "lang": row.lang,
                     "value": row.value, "status": row.status, "source_hash": row.source_hash}
            if row.scope in ("module", "block"):
                entry["module"] = module_index[row.scope_id]
            elif row.scope == "question" and row.scope_id in pool_index:
                entry["exam_question"] = pool_index[row.scope_id]
            elif row.scope == "question":
                entry["module"], entry["question"] = question_index[row.scope_id]
            translations.append(entry)
        settings = session.get(CourseExam, course.id)
        exam = None
        if settings:
            exam = exam_dto(settings)
            sources = session.exec(select(Course.uid).where(Course.id.in_(exam.pop("source_course_ids") or [-1]))).all()
            exam["source_uids"] = [uid for uid in sources if uid]
        return {"uid": course.uid, "title": course.title, "description": course.description or "", "category": course.category,
                "level": course.level, "kind": course.kind, "status": course.status, "modules": payload, "translations": translations,
                "exam": exam, "exam_questions": [{**question_payload(question), "module_index": module_index.get(question.exam_module_id)} for question in pool]}

    @router.get("/superadmin/catalog/export")
    def export_catalog(kind: Literal["all", "course", "simulation"] = "all", user=SuperadminDep, session: Session = SessionDep):
        query = select(Course).where(Course.organization_id == platform_organization_id(session)).order_by(Course.id)
        if kind != "all":
            query = query.where(Course.kind == kind)
        courses = list(session.exec(query).all())
        for course in courses:
            if not course.uid:  # rows inserted outside the application
                course.uid = str(uuid.uuid4())
                session.add(course)
        audit(session, user, "admin.catalog.export", None, None, {"kind": kind, "courses": len(courses)})
        commit(session)
        return {"schema_version": 3, "exported_at": utcnow().isoformat(), "courses": [catalog_course(session, course) for course in courses]}

    class CatalogImportInput(Input):
        data: dict
        dry_run: bool = True

    def apply_catalog_translations(session, course, entries):
        """Upsert the imported translations of one course. A translation made from a French text that differs
        from the one now in place arrives as outdated; unknown targets are skipped; nothing is deleted."""
        modules = course_modules(session, course.id)
        questions = [module_questions(session, module.id) for module in modules]
        pool = list(session.exec(select(QuizQuestion).where(QuizQuestion.exam_course_id == course.id).order_by(QuizQuestion.id)).all())
        canonical = {target[:4]: target[4] for target in translation_targets(session, "course", course.id)}
        applied = skipped = 0
        for entry in entries:
            try:
                scope, field, lang, value = entry["scope"], entry["field"], entry["lang"], entry["value"]
                block_id = entry.get("block_id") or ""
                if scope == "course":
                    scope_id = course.id
                elif scope in ("module", "block"):
                    scope_id = modules[entry["module"]].id
                elif scope == "question" and "exam_question" in entry:
                    scope_id = pool[entry["exam_question"]].id
                elif scope == "question":
                    scope_id = questions[entry["module"]][entry["question"]].id
                else:
                    raise KeyError(scope)
                if lang == "fr" or lang not in SUPPORTED_LANGUAGES or not isinstance(value, str):
                    raise ValueError(lang)
            except (KeyError, IndexError, TypeError, ValueError):
                skipped += 1
                continue
            source = canonical.get((scope, scope_id, block_id, field))
            if source is None or not valid_translation(field, source, value):
                skipped += 1
                continue
            current_hash = hashlib.sha256(source.encode()).hexdigest()
            status = entry.get("status") if entry.get("status") in ("generated", "reviewed") and entry.get("source_hash") == current_hash else "outdated"
            row = session.exec(select(Translation).where(Translation.scope == scope, Translation.scope_id == scope_id,
                Translation.block_id == block_id, Translation.field == field, Translation.lang == lang)).first()
            if not row:
                row = Translation(scope=scope, scope_id=scope_id, block_id=block_id, field=field, lang=lang)
            row.value, row.status, row.source_hash, row.updated_at = value, status, entry.get("source_hash") or current_hash, utcnow()
            session.add(row)
            applied += 1
        return applied, skipped

    def catalog_modules(course, item):
        """Validated module values of an imported course, in order, with their attached questions."""
        raw_modules = item.get("modules", [])
        if not isinstance(raw_modules, list) or len(raw_modules) > 200:
            raise HTTPException(422, f"{course.title}: provide at most 200 modules")
        result = []
        for raw in raw_modules:
            if not isinstance(raw, dict):
                raise HTTPException(422, f"{course.title}: invalid module")
            try:
                values = module_values(ModuleInput(**{key: value for key, value in raw.items() if key in ModuleInput.model_fields}))
            except ValueError as exc:
                raise HTTPException(422, f"{course.title}: {str(exc)[:300]}") from None
            check_module_kind(course, values["content_type"])
            attached = raw.get("questions", [])
            if not isinstance(attached, list) or len(attached) > 1000 or not all(isinstance(q, dict) for q in attached):
                raise HTTPException(422, f"{course.title}: invalid attached questions")
            result.append((values, attached))
        return result

    @router.post("/superadmin/catalog/import", dependencies=writes)
    def import_catalog(payload: CatalogImportInput, user=SuperadminDep, session: Session = SessionDep):
        """`dry_run` (default) validates everything and returns what would happen; otherwise applies it. New
        courses keep their exported status when their content is valid (published stays published); existing
        courses keep their own status. Modules are updated by position; modules missing from the file are kept."""
        data = payload.data
        if data.get("schema_version", 1) not in (1, 2, 3):
            raise HTTPException(422, "Unsupported catalogue schema version")
        source = data.get("courses")
        if not isinstance(source, list) or not 1 <= len(source) <= 500:
            raise HTTPException(422, "Provide between 1 and 500 courses")
        platform_org_id = platform_organization_id(session)
        plan = {"create": [], "update": [], "translations": 0, "skipped_translations": 0, "warnings": []}
        exam_settings = []  # applied once every course exists: a thematic exam refers to its sources by uid
        for item in source:
            if not isinstance(item, dict):
                raise HTTPException(422, "Invalid course object")
            fields = {key: value for key, value in item.items() if key in CourseInput.model_fields and key != "status"}
            fields["description"] = fields.get("description") or ""
            try:
                course_data = CourseInput(**fields)
            except ValueError as exc:
                raise HTTPException(422, str(exc)[:300]) from None
            uid = item.get("uid") if isinstance(item.get("uid"), str) and 0 < len(item.get("uid")) <= 36 else None
            existing = session.exec(select(Course).where(Course.organization_id == platform_org_id, Course.uid == uid)).first() if uid else None
            existing = existing or session.exec(select(Course).where(Course.organization_id == platform_org_id,
                Course.title == course_data.title, Course.kind == course_data.kind).order_by(Course.id)).first()
            if existing and existing.kind != course_data.kind:
                raise HTTPException(422, f"{course_data.title}: a course cannot become a simulation (or the reverse)")
            course = existing or Course(**course_data.model_dump(), organization_id=platform_org_id, uid=uid or str(uuid.uuid4()))
            modules = catalog_modules(course, item)
            entries = item.get("translations") or []
            if not isinstance(entries, list):
                raise HTTPException(422, f"{course_data.title}: invalid translations")
            summary = {"title": course_data.title, "kind": course_data.kind, "modules": len(modules), "translations": len(entries)}
            plan["update" if existing else "create"].append(summary)
            if existing and len(course_modules(session, existing.id)) > len(modules):
                plan["warnings"].append(f"{course_data.title}: modules missing from the file are kept")
            if payload.dry_run:
                for index, (values, _) in enumerate(modules):
                    validate_module(session, Module(course_id=0, order_index=index, **{k: v for k, v in values.items() if k != "order_index"}))
                plan["translations"] += len(entries)
                continue
            if existing:
                for key in ("title", "description"):
                    if getattr(course_data, key) != getattr(course, key):
                        mark_outdated(session, "course", course.id, key, getattr(course_data, key))
                course.title, course.description, course.category, course.level = (course_data.title, course_data.description,
                                                                                   course_data.category, course_data.level)
                if uid and course.uid != uid and not session.exec(select(Course).where(Course.uid == uid)).first():
                    course.uid = uid  # aligned with the source instance for the next imports
            session.add(course)
            session.flush()
            current = course_modules(session, course.id)
            for index, (values, attached) in enumerate(modules):
                values["order_index"] = index
                if index < len(current):
                    module = current[index]
                    if values["title"] != module.title:
                        mark_outdated(session, "module", module.id, "title", values["title"])
                    if "article_fr" in values and module.content_type == "learning_blocks":
                        mark_module_blocks_outdated(session, module.id, module.article_fr, values["article_fr"])
                    if "article_fr" in values and module.content_type == "simulation":
                        mark_simulation_outdated(session, module.id, module.article_fr, values["article_fr"])
                    for key, value in values.items():
                        setattr(module, key, value)
                else:
                    module = Module(course_id=course.id, **values)
                session.add(module)
                session.flush()
                rows = module_questions(session, module.id)
                for position, raw_question in enumerate(attached):
                    try:
                        question_input = QuestionInput(**{key: value for key, value in raw_question.items()
                                                          if key in QuestionInput.model_fields and key != "module_id"}, module_id=module.id)
                    except ValueError as exc:
                        raise HTTPException(422, f"{course.title}: {str(exc)[:300]}") from None
                    question_data = question_values(session, question_input, user)
                    if position < len(rows):
                        question = rows[position]
                        for key in ("question_text", "explanation_text"):
                            if question_data.get(key) != getattr(question, key):
                                mark_outdated(session, "question", question.id, key, question_data.get(key) or "")
                        if question_data.get("choices") != question.choices:
                            mark_outdated(session, "question", question.id, "choices", json.dumps(question_data.get("choices") or [], ensure_ascii=False))
                        for key, value in question_data.items():
                            setattr(question, key, value)
                    else:
                        question = QuizQuestion(**question_data, organization_id=platform_org_id)
                    session.add(question)
                    session.flush()
                    snapshot_question(session, question, user)
                validate_module(session, module)
            # Exam pool, updated by position like the modules' questions.
            pool_rows = item.get("exam_questions") or []
            if not isinstance(pool_rows, list) or len(pool_rows) > 1000 or not all(isinstance(row, dict) for row in pool_rows):
                raise HTTPException(422, f"{course.title}: invalid exam questions")
            current_modules = course_modules(session, course.id)
            current_pool = list(session.exec(select(QuizQuestion).where(QuizQuestion.exam_course_id == course.id).order_by(QuizQuestion.id)).all())
            for position, raw_question in enumerate(pool_rows):
                index = raw_question.get("module_index")
                covered = current_modules[index].id if type(index) is int and 0 <= index < len(current_modules) else None
                fields = {key: value for key, value in raw_question.items() if key in QuestionInput.model_fields
                          and key not in ("module_id", "exam_course_id", "exam_module_id")}
                try:
                    question_input = QuestionInput(**fields, exam_course_id=course.id, exam_module_id=covered)
                except ValueError as exc:
                    raise HTTPException(422, f"{course.title}: {str(exc)[:300]}") from None
                values = question_values(session, question_input, user)
                if position < len(current_pool):
                    question = current_pool[position]
                    for key in ("question_text", "explanation_text"):
                        if values.get(key) != getattr(question, key):
                            mark_outdated(session, "question", question.id, key, values.get(key) or "")
                    if values.get("choices") != question.choices:
                        mark_outdated(session, "question", question.id, "choices", json.dumps(values.get("choices") or [], ensure_ascii=False))
                    for key, value in values.items():
                        setattr(question, key, value)
                else:
                    question = QuizQuestion(**values, organization_id=platform_org_id)
                session.add(question)
                session.flush()
                snapshot_question(session, question, user)
            if isinstance(item.get("exam"), dict):
                exam_settings.append((course, item["exam"]))
            if not existing and item.get("status") in ("published", "archived"):
                course.status = item["status"]
                course.published_at = utcnow()
                session.add(course)
            session.flush()
            applied, skipped = apply_catalog_translations(session, course, entries)
            plan["translations"] += applied
            plan["skipped_translations"] += skipped
            audit(session, user, "admin.catalog.import", "course", course.id, {"created": not existing})
        if payload.dry_run:
            session.rollback()
            return {"dry_run": True, "plan": plan}
        for course, exam in exam_settings:
            settings = session.get(CourseExam, course.id) or CourseExam(course_id=course.id)
            for key in ("question_count", "pass_score", "time_limit_minutes", "max_attempts", "corrections", "require_sources_completed"):
                if key in exam:
                    setattr(settings, key, exam[key])
            if course.kind == "exam":
                uids = [uid for uid in exam.get("source_uids") or [] if isinstance(uid, str)]
                settings.source_course_ids = list(session.exec(select(Course.id).where(Course.uid.in_(uids or ["-"]),
                                                                                       Course.organization_id == platform_org_id)).all())
            session.add(settings)
            session.flush()
            settings.enabled = bool(exam.get("enabled")) and bool(exams.pool(session, course, settings))
            if exam.get("enabled") and not settings.enabled:
                plan["warnings"].append(f"{course.title}: exam left disabled (no question available)")
            session.add(settings)
        commit(session)
        return {"dry_run": False, "plan": plan}

    # Exams (api/exams.py): final exam of a course, thematic exams (kind "exam"), their question pools.
    class ExamSettingsInput(Input):
        enabled: bool = False
        question_count: int = Field(default=10, ge=1, le=100)
        pass_score: Optional[int] = Field(default=None, ge=0, le=100)
        time_limit_minutes: Optional[int] = Field(default=None, ge=1, le=600)
        max_attempts: int = Field(default=3, ge=1, le=20)
        corrections: Literal["after_pass", "always", "never"] = "after_pass"
        source_course_ids: Optional[list[int]] = Field(default=None, max_length=50)
        require_sources_completed: bool = True

    class ExamAnswersInput(Input):
        answers: dict[str, Any] = Field(default_factory=dict, max_length=200)

    class ExamQuestionsInput(Input):
        questions: list[dict] = Field(min_length=1, max_length=300)

    class ExamPreviewInput(Input):
        question_ids: list[int] = Field(default_factory=list, max_length=100)
        answers: Optional[dict[str, Any]] = None

    def exam_dto(settings):
        return {"enabled": settings.enabled, "question_count": settings.question_count, "pass_score": settings.pass_score,
                "time_limit_minutes": settings.time_limit_minutes, "max_attempts": settings.max_attempts, "corrections": settings.corrections,
                "source_course_ids": settings.source_course_ids or [], "require_sources_completed": settings.require_sources_completed}

    def exam_threshold(session, user, settings):
        return settings.pass_score if settings.pass_score is not None else get_org_config(session, user.organization_id).min_pass_score

    def exam_course(session, user, course_id):
        course = session.get(Course, course_id)
        if (not course or course.status != "published" or course.kind not in ("course", "exam")
                or not can_access_course(session, user, course)):
            raise HTTPException(404, "Record not found")
        settings = exams.active(session, course)
        if not settings:
            raise HTTPException(404, "This course has no exam")
        return course, settings

    def finish_attempt(session, user, course, settings, attempt):
        questions = session.exec(select(QuizQuestion).where(QuizQuestion.id.in_(attempt.question_ids or [-1]))).all()
        exams.grade(session, attempt, questions, exam_threshold(session, user, settings))
        session.add(attempt)
        session.flush()
        if attempt.passed:
            course_completed(session, user, course.id)  # certificate notice once the whole course is verified

    def exam_state(session, user, course, settings, lang):
        attempts = exams.attempts_of(session, user.id, course.id)
        for attempt in attempts:
            if exams.expired(attempt):  # the time limit is over: graded with the answers saved so far
                finish_attempt(session, user, course, settings, attempt)
        row = next((row for row in learner_courses(session, user, lang) if row["id"] == course.id), None)
        summary = row["exam"] if row and row["exam"] else exams.summary(session, user, course) or {}
        done = [attempt for attempt in attempts if attempt.submitted_at is not None]
        running = next((attempt for attempt in attempts if attempt.submitted_at is None), None)
        allowed = exams.allowed_attempts(session, user.id, course.id, settings)
        threshold = exam_threshold(session, user, settings)
        level = effective_level(session, user)
        eligible = len([q for q in exams.pool(session, course, settings) if level is None or q.level <= level])
        state = {"course": {"id": course.id, "kind": course.kind, "title": course_field(session, course, "title", lang),
                            "category": course.category, "level": course.level},
                 "settings": {"question_count": min(settings.question_count, eligible), "time_limit_minutes": settings.time_limit_minutes,
                              "pass_score": threshold, "max_attempts": allowed, "corrections": settings.corrections},
                 "locked": bool(summary.get("locked")), "sources": summary.get("sources", []),
                 "attempts_used": len(done), "attempts_allowed": allowed, "passed": any(a.passed for a in done),
                 "best_score": max((a.score or 0 for a in done), default=None),
                 "history": [{"id": a.id, "score": a.score, "passed": bool(a.passed), "submitted_at": a.submitted_at} for a in done],
                 "current": None, "last": None}
        if running:
            questions = {q.id: q for q in session.exec(select(QuizQuestion).where(QuizQuestion.id.in_(running.question_ids or [-1]))).all()}
            fields = exams.question_translations(session, list(questions), lang)
            state["current"] = {"id": running.id, "answers": running.answers, "deadline_at": running.deadline_at,
                                "remaining_seconds": max(0, int((running.deadline_at - utcnow()).total_seconds())) if running.deadline_at else None,
                                "questions": [exams.public_question(questions[qid], fields.get(qid, {})) for qid in running.question_ids if qid in questions]}
        if done:
            last = done[-1]
            state["last"] = {"id": last.id, "score": last.score, "passed": bool(last.passed), "threshold": (last.review or {}).get("threshold", threshold),
                             "topics": (last.review or {}).get("topics", []), "submitted_at": last.submitted_at,
                             "corrections": exams.correction_items(session, last, lang)
                             if exams.corrections_visible(settings, last, len(done), allowed) else None}
        return state

    @router.get("/courses/{course_id}/exam")
    def get_exam(course_id: int, lang: LangCode | None = None, user=UserDep, session: Session = SessionDep):
        course, settings = exam_course(session, user, course_id)
        state = exam_state(session, user, course, settings, content_language(session, user, lang))
        commit(session)
        return state

    @router.post("/courses/{course_id}/exam/start", dependencies=writes)
    def start_exam(course_id: int, lang: LangCode | None = None, user=UserDep, session: Session = SessionDep):
        course, settings = exam_course(session, user, course_id)
        selected = content_language(session, user, lang)
        state = exam_state(session, user, course, settings, selected)
        if state["current"]:
            return state
        if state["passed"]:
            raise HTTPException(409, "This exam is already passed")
        if state["locked"]:
            raise HTTPException(409, "Finish the required modules before taking the exam")
        if state["attempts_used"] >= state["attempts_allowed"]:
            raise HTTPException(409, "No attempt left: ask your manager for another one")
        if not exams.start_attempt(session, user, course, settings, effective_level(session, user)):
            raise HTTPException(409, "No question is available for your level yet")
        audit(session, user, "learner.exam.start", "course", course.id)
        state = exam_state(session, user, course, settings, selected)
        commit(session)
        return state

    def running_attempt(session, user, course, settings, attempt_id):
        attempt = session.get(ExamAttempt, attempt_id)
        if not attempt or attempt.user_id != user.id or attempt.course_id != course.id:
            raise HTTPException(404, "Record not found")
        if attempt.submitted_at is not None:
            raise HTTPException(409, "This attempt is already submitted")
        if exams.expired(attempt):
            finish_attempt(session, user, course, settings, attempt)
            commit(session)
            raise HTTPException(409, "The time limit is over: the attempt was submitted with your saved answers")
        return attempt

    def merge_answers(session, attempt, answers):
        questions = {q.id: q for q in session.exec(select(QuizQuestion).where(QuizQuestion.id.in_(attempt.question_ids or [-1]))).all()}
        merged = dict(attempt.answers or {})
        for key, value in answers.items():
            question = questions.get(int(key)) if str(key).isdigit() else None
            if question is None or question.id not in attempt.question_ids or not exams.valid_answer(question, value):
                raise HTTPException(422, "Invalid answer for this attempt")
            if value is None:
                merged.pop(str(question.id), None)
            else:
                merged[str(question.id)] = value
        attempt.answers = merged
        session.add(attempt)

    @router.patch("/courses/{course_id}/exam/attempts/{attempt_id}", dependencies=writes)
    def save_exam(course_id: int, attempt_id: int, data: ExamAnswersInput, user=UserDep, session: Session = SessionDep):
        course, settings = exam_course(session, user, course_id)
        attempt = running_attempt(session, user, course, settings, attempt_id)
        merge_answers(session, attempt, data.answers)
        commit(session)
        return {"answers": attempt.answers}

    @router.post("/courses/{course_id}/exam/attempts/{attempt_id}/submit", dependencies=writes)
    def submit_exam(course_id: int, attempt_id: int, data: ExamAnswersInput, lang: LangCode | None = None,
                    user=UserDep, session: Session = SessionDep):
        course, settings = exam_course(session, user, course_id)
        attempt = running_attempt(session, user, course, settings, attempt_id)
        merge_answers(session, attempt, data.answers)
        finish_attempt(session, user, course, settings, attempt)
        audit(session, user, "learner.exam.submit", "course", course.id, {"score": attempt.score, "passed": attempt.passed})
        state = exam_state(session, user, course, settings, content_language(session, user, lang))
        commit(session)
        return state

    # Studio
    def exam_owner(session, user, course_id):
        course = owned(session, Course, course_id, user)
        if course.kind not in ("course", "exam"):
            raise HTTPException(422, "Only courses and exams have an exam")
        return course

    def pool_dto(session, course):
        questions = exams.pool(session, course)
        ids = {q.id for q in questions}
        asked, right = {}, {}
        for attempt in session.exec(select(ExamAttempt).where(ExamAttempt.submitted_at != None)).all():  # noqa: E711
            for item in (attempt.review or {}).get("questions", []):
                if item.get("id") in ids:
                    asked[item["id"]] = asked.get(item["id"], 0) + 1
                    right[item["id"]] = right.get(item["id"], 0) + bool(item.get("correct"))
        return [{**question.model_dump(mode="json"), "asked": asked.get(question.id, 0),
                 "success_rate": round(right.get(question.id, 0) / asked[question.id] * 100, 1) if asked.get(question.id) else None}
                for question in questions]

    @router.get("/studio/courses/{course_id}/exam")
    def get_exam_settings(course_id: int, user=AuthorDep, session: Session = SessionDep):
        course = exam_owner(session, user, course_id)
        settings = session.get(CourseExam, course.id) or CourseExam(course_id=course.id)
        modules = course_modules(session, course.id)
        attached = session.exec(select(QuizQuestion.id).where(QuizQuestion.module_id.in_([m.id for m in modules] or [-1]))).all()
        sources = []
        if course.kind == "exam":
            for source in session.exec(select(Course).where(Course.organization_id.in_(course_owner_ids(session, user.organization_id)),
                                                            Course.kind == "course").order_by(Course.title)).all():
                count = len(session.exec(select(QuizQuestion.id).where(QuizQuestion.exam_course_id == source.id)).all())
                sources.append({"id": source.id, "title": source.title, "category": source.category, "status": source.status, "questions": count})
        return {"settings": exam_dto(settings), "pool": pool_dto(session, course), "kind": course.kind,
                "modules": [{"id": m.id, "title": m.title} for m in modules], "attached_module_questions": len(attached), "sources": sources}

    @router.put("/studio/courses/{course_id}/exam", dependencies=writes)
    def put_exam_settings(course_id: int, data: ExamSettingsInput, user=AuthorDep, session: Session = SessionDep):
        course = exam_owner(session, user, course_id)
        settings = session.get(CourseExam, course.id) or CourseExam(course_id=course.id)
        values = data.model_dump()
        if course.kind == "exam":
            ids = values["source_course_ids"] or []
            known = set(session.exec(select(Course.id).where(Course.id.in_(ids or [-1]), Course.kind == "course",
                Course.organization_id.in_(course_owner_ids(session, user.organization_id)))).all())
            if set(ids) - known:
                raise HTTPException(422, "Source courses must be courses of the catalogue")
        else:
            values["source_course_ids"], values["require_sources_completed"] = None, True
        for key, value in values.items():
            setattr(settings, key, value)
        settings.updated_at = utcnow()
        session.add(settings)
        session.flush()
        if settings.enabled and not exams.pool(session, course, settings):
            raise HTTPException(422, "Add questions to the exam pool before enabling it")
        audit(session, user, "admin.exam.update", "course", course.id, {"enabled": settings.enabled})
        commit(session)
        return {"settings": exam_dto(settings)}

    def create_pool_questions(session, user, course, rows):
        created = []
        for raw in rows:
            fields = {key: value for key, value in raw.items() if key in QuestionInput.model_fields and key not in ("module_id", "exam_course_id")}
            try:
                data = QuestionInput(**fields, exam_course_id=course.id)
            except ValueError as exc:
                raise HTTPException(422, str(exc)[:300]) from None
            question = QuizQuestion(**question_values(session, data, user), organization_id=author_organization_id(session, user))
            session.add(question)
            session.flush()
            snapshot_question(session, question, user)
            created.append(question)
        return created

    @router.post("/studio/courses/{course_id}/exam/questions", dependencies=writes)
    def add_exam_questions(course_id: int, data: ExamQuestionsInput, user=AuthorDep, session: Session = SessionDep):
        course = exam_owner(session, user, course_id)
        if course.kind != "course":
            raise HTTPException(422, "A thematic exam reuses the pools of its source courses")
        created = create_pool_questions(session, user, course, data.questions)
        audit(session, user, "admin.exam.questions", "course", course.id, {"created": len(created)})
        commit(session)
        return {"created": len(created)}

    @router.post("/studio/courses/{course_id}/exam/adopt", dependencies=writes)
    def adopt_module_questions(course_id: int, user=AuthorDep, session: Session = SessionDep):
        """Moves the questions attached to the course's modules (old question bank) into its exam pool. They leave
        the modules' quizzes, so the content of those modules changes and their learners' progress restarts."""
        course = exam_owner(session, user, course_id)
        moved = 0
        for module in course_modules(session, course.id):
            for question in session.exec(select(QuizQuestion).where(QuizQuestion.module_id == module.id)).all():
                question.exam_course_id, question.exam_module_id, question.module_id = course.id, module.id, None
                session.add(question)
                moved += 1
        audit(session, user, "admin.exam.adopt", "course", course.id, {"moved": moved})
        commit(session)
        return {"moved": moved}

    @router.post("/studio/courses/{course_id}/exam/preview", dependencies=writes)
    def preview_exam(course_id: int, data: ExamPreviewInput, user=AuthorDep, session: Session = SessionDep):
        """A trial exam, nothing recorded: without answers, a fresh draw; with answers, the score and corrections."""
        course = exam_owner(session, user, course_id)
        settings = session.get(CourseExam, course.id) or CourseExam(course_id=course.id)
        if data.answers is None:
            drawn = exams.draw(exams.pool(session, course, settings), settings.question_count)
            return {"questions": [exams.public_question(question, {}) for question in drawn]}
        questions = session.exec(select(QuizQuestion).where(QuizQuestion.id.in_(data.question_ids or [-1]))).all()
        attempt = ExamAttempt(user_id=user.id, course_id=course.id, question_ids=data.question_ids, answers=data.answers)
        threshold = settings.pass_score if settings.pass_score is not None else get_org_config(session, author_organization_id(session, user)).min_pass_score
        exams.grade(session, attempt, questions, threshold)
        return {"score": attempt.score, "passed": attempt.passed, "threshold": threshold, "topics": attempt.review["topics"],
                "corrections": exams.correction_items(session, attempt, "fr")}

    def assignment_dto(session, row):
        course, team = session.get(Course, row.course_id), session.get(Team, row.team_id)
        return {**row.model_dump(), "course_title": course.title if course else "", "team_name": team.name if team else ""}

    def assign_notice(session, assignment, user):
        course = require(session, Course, assignment.course_id, user)
        for employee in session.exec(select(User).where(User.team_id == assignment.team_id, User.is_active == True)).all():
            title = message(ui_language(employee), "notice.newTraining")
            body = course_field(session, course, "title", content_language(session, employee))
            if assignment.deadline:
                body += f" — {assignment.deadline.isoformat()}"
            queue_notice(session, employee, f"assignment:{assignment.id}:{assignment.deadline}", title, body,
                         f"/learn/#/courses/{course.id}")

    @router.get("/admin/assignments")
    def list_assignments(user=AdminDep, session: Session = SessionDep):
        rows = session.exec(select(Assignment).join(Team, Team.id == Assignment.team_id)
            .where(Team.organization_id == user.organization_id)).all()
        return {"assignments": [assignment_dto(session, row) for row in rows]}

    @router.post("/admin/assignments", dependencies=writes)
    def create_assignment(data: AssignmentInput, user=AdminDep, session: Session = SessionDep):
        require(session, Course, data.course_id, user)
        require(session, Team, data.team_id, user)
        row = session.exec(select(Assignment).where(Assignment.course_id == data.course_id,
                                                    Assignment.team_id == data.team_id)).first()
        if not row:
            row = Assignment(**data.model_dump())
            session.add(row)
            session.flush()
        else:
            row.is_mandatory, row.deadline = data.is_mandatory, data.deadline
            session.add(row)
        assign_notice(session, row, user)
        audit(session, user, "admin.assignment.save", "assignment", row.id)
        commit(session)
        return {"assignment": assignment_dto(session, row)}

    @router.patch("/admin/assignments/{assignment_id}", dependencies=writes)
    def patch_assignment(assignment_id: int, data: AssignmentInput, user=AdminDep, session: Session = SessionDep):
        row = require(session, Assignment, assignment_id, user)
        require(session, Course, data.course_id, user)
        require(session, Team, data.team_id, user)
        duplicate = session.exec(select(Assignment).where(Assignment.course_id == data.course_id,
            Assignment.team_id == data.team_id, Assignment.id != assignment_id)).first()
        if duplicate:
            raise HTTPException(409, "This course is already assigned to the team")
        for key, value in data.model_dump().items():
            setattr(row, key, value)
        session.add(row)
        assign_notice(session, row, user)
        audit(session, user, "admin.assignment.update", "assignment", row.id)
        commit(session)
        return {"assignment": assignment_dto(session, row)}

    @router.delete("/admin/assignments/{assignment_id}", dependencies=writes)
    def delete_assignment(assignment_id: int, user=AdminDep, session: Session = SessionDep):
        row = require(session, Assignment, assignment_id, user)
        session.delete(row)
        audit(session, user, "admin.assignment.delete", "assignment", assignment_id)
        commit(session)
        return {"ok": True}

    def question_values(session, data, user):
        values = data.model_dump()
        if data.exam_course_id is not None:
            owner = owned(session, Course, data.exam_course_id, user)
            if owner.kind != "course" or data.module_id is not None:
                raise HTTPException(422, "Exam questions belong to a course's pool, never to a module's quiz")
            if data.exam_module_id is not None:
                covered = session.get(Module, data.exam_module_id)
                if not covered or covered.course_id != owner.id:
                    raise HTTPException(422, "The covered module must belong to the same course")
        elif data.exam_module_id is not None:
            raise HTTPException(422, "A covered module needs the exam course")
        if data.module_id is not None:
            module = owned(session, Module, data.module_id, user)
            if module.content_type in ("phishing_sim", "interactive_slides"):
                raise HTTPException(422, "Use a block, article, video or PDF module for separate quiz questions")
        answer = data.correct_answer
        if isinstance(answer, str):
            try:
                answer = json.loads(answer)
            except ValueError:
                pass
        if data.question_type == "true_false":
            if type(answer) is not bool:
                raise HTTPException(422, "True/false questions require a boolean answer")
            values["correct_answer"] = "true" if answer else "false"
        else:
            if len(data.choices) < 2 or len(data.choices) > 20 or not all(choice.strip() for choice in data.choices):
                raise HTTPException(422, "Provide 2 to 20 nonempty answer choices")
            indices = answer if data.question_type == "mcq_multiple" else [answer]
            if (not isinstance(indices, list) or not indices or any(type(index) is not int or index < 0 or index >= len(data.choices) for index in indices)
                    or len(indices) != len(set(indices))):
                raise HTTPException(422, "Invalid correct answer indices")
            values["correct_answer"] = json.dumps(sorted(indices)) if data.question_type == "mcq_multiple" else str(answer)
        for field in ("explanation_video_url_fr", "explanation_video_url_en"):
            safe_url(values[field])
        return values

    def snapshot_question(session, row, user):
        session.add(QuestionVersion(question_id=row.id, edited_by=user.id, snapshot=row.model_dump(mode="json")))

    @router.get("/admin/questions")
    def list_questions(module_id: Optional[int] = None, category: Optional[str] = None,
                       user=AdminDep, session: Session = SessionDep):
        query = select(QuizQuestion).where(QuizQuestion.organization_id.in_(course_owner_ids(session, user.organization_id))).order_by(QuizQuestion.id)
        if module_id is not None:
            query = query.where(QuizQuestion.module_id == module_id)
        if category:
            query = query.where(QuizQuestion.category == category)
        return {"questions": [row.model_dump() for row in session.exec(query).all()]}

    @router.get("/studio/questions")
    def list_studio_questions(module_id: Optional[int] = None, category: Optional[str] = None,
                       user=AuthorDep, session: Session = SessionDep):
        query = select(QuizQuestion).where(QuizQuestion.organization_id == author_organization_id(session, user)).order_by(QuizQuestion.id)
        if module_id is not None:
            query = query.where(QuizQuestion.module_id == module_id)
        if category:
            query = query.where(QuizQuestion.category == category)
        return {"questions": [row.model_dump() for row in session.exec(query).all()]}

    @router.post("/studio/questions", dependencies=writes)
    def create_question(data: QuestionInput, user=AuthorDep, session: Session = SessionDep):
        row = QuizQuestion(**question_values(session, data, user), organization_id=author_organization_id(session, user))
        session.add(row)
        session.flush()
        snapshot_question(session, row, user)
        audit(session, user, "admin.question.create", "quiz_question", row.id)
        commit(session)
        return {"question": row.model_dump()}

    @router.patch("/studio/questions/{question_id}", dependencies=writes)
    def patch_question(question_id: int, data: QuestionInput, user=AuthorDep, session: Session = SessionDep):
        row = owned(session, QuizQuestion, question_id, user)
        snapshot_question(session, row, user)
        values = question_values(session, data, user)
        if values.get("question_text") != row.question_text:
            mark_outdated(session, "question", row.id, "question_text", values["question_text"])
        if values.get("explanation_text") != row.explanation_text:
            mark_outdated(session, "question", row.id, "explanation_text", values.get("explanation_text") or "")
        if values.get("choices") != row.choices:
            mark_outdated(session, "question", row.id, "choices", json.dumps(values.get("choices") or [], ensure_ascii=False))
        for key, value in values.items():
            setattr(row, key, value)
        row.updated_at = utcnow()
        session.add(row)
        audit(session, user, "admin.question.update", "quiz_question", row.id)
        commit(session)
        return {"question": row.model_dump()}

    @router.delete("/studio/questions/{question_id}", dependencies=writes)
    def delete_question(question_id: int, user=AuthorDep, session: Session = SessionDep):
        row = owned(session, QuizQuestion, question_id, user)
        snapshot_question(session, row, user)
        session.delete(row)
        audit(session, user, "admin.question.delete", "quiz_question", question_id)
        commit(session)
        return {"ok": True}

    @router.get("/studio/questions/{question_id}/versions")
    def question_versions(question_id: int, user=AuthorDep, session: Session = SessionDep):
        owned(session, QuizQuestion, question_id, user)
        return {"versions": [row.model_dump() for row in session.exec(select(QuestionVersion)
            .where(QuestionVersion.question_id == question_id).order_by(QuestionVersion.created_at.desc())).all()]}

    @router.post("/studio/questions/import", dependencies=writes)
    def import_questions(data: dict, user=AuthorDep, session: Session = SessionDep):
        rows = data.get("questions")
        if "csv" in data:
            try:
                rows = list(csv.DictReader(io.StringIO(data["csv"].lstrip("\ufeff"))))
                for row in rows:
                    row["choices"] = json.loads(row.get("choices") or "[]")
                    for field in ("level", "score"):
                        if row.get(field):
                            row[field] = int(row[field])
                    row["module_id"] = int(row["module_id"]) if row.get("module_id") else None
            except (ValueError, TypeError, csv.Error):
                raise HTTPException(422, "Invalid questions CSV; choices must be JSON arrays") from None
        if not isinstance(rows, list) or not 1 <= len(rows) <= 1000:
            raise HTTPException(422, "Provide 1 to 1000 questions")
        valid, errors = [], []
        for index, raw in enumerate(rows, 1):
            try:
                valid.append(question_values(session, QuestionInput(**raw), user))
            except (ValueError, TypeError, HTTPException) as exc:
                errors.append({"row": index, "message": str(exc.detail if isinstance(exc, HTTPException) else exc)[:250]})
        if data.get("dry_run", False):
            return {"valid": len(valid), "errors": errors, "created": 0}
        if errors and not data.get("allow_partial", False):
            return {"valid": len(valid), "errors": errors, "created": 0}
        platform_org_id = author_organization_id(session, user)
        for values in valid:
            row = QuizQuestion(**values, organization_id=platform_org_id)
            session.add(row)
            session.flush()
            snapshot_question(session, row, user)
        audit(session, user, "admin.questions.import", details={"created": len(valid)})
        commit(session)
        return {"valid": len(valid), "errors": errors, "created": len(valid)}

    @router.get("/studio/questions/template.csv")
    def question_template(user=AuthorDep):
        return csv_response([{"question_text": "Que faire ?",
            "question_type": "mcq_single", "choices": '["Vérifier", "Cliquer"]',
            "correct_answer": "0", "explanation_text": "Vérifier la demande.",
            "level": 1, "category": "phishing", "score": 1, "module_id": ""}],
            "questions-template.csv")

    def scope_team_ids(session, user, team_id=None):
        ids = team_ids_for_manager(session, user)
        if team_id is None:
            return ids
        if team_id not in ids:
            raise HTTPException(404, "Team not found")
        return [team_id]

    def scoped_members(session, user, team_id=None, courses=None):
        """Collaborators of the teams this manager supervises (never the managers of those teams)."""
        ids = scope_team_ids(session, user, team_id)
        if not ids:
            return []
        courses = published_courses(session, user.organization_id) if courses is None else courses
        teams = {team.id: team for team in session.exec(select(Team).where(Team.id.in_(ids))).all()}
        rows = []
        for employee in session.exec(collaborators_query(ids).order_by(User.name)).all():
            member_courses = [course for course in learner_courses(session, employee, content_language(session, user), courses) if course["assigned"]]
            attempts = session.exec(select(QuizAttempt).where(QuizAttempt.user_id == employee.id, QuizAttempt.max_score > 0)).all()
            progress = session.exec(select(Progress).where(Progress.user_id == employee.id)).all()
            percentage = round(sum(course["completion_pct"] for course in member_courses) / len(member_courses), 2) if member_courses else 0
            overdue = any(course["overdue"] for course in member_courses)
            rows.append({**public_user(employee, session), "team_level": teams[employee.team_id].level,
                "completion_pct": percentage,
                "average_score": round(sum(a.score for a in attempts) / len(attempts), 2) if attempts else None,
                "status": "late" if overdue else "completed" if member_courses and percentage >= 100 else "in_progress" if percentage else "not_started",
                "assigned_count": len(member_courses), "completed_count": sum(course["completion_pct"] >= 100 for course in member_courses),
                "last_activity": max((p.last_accessed for p in progress), default=None), "courses": member_courses})
        return rows

    def simulation_insights(session, members, courses, lang):
        """Per simulation, over the members in scope: how many finished it, first-try pass rate and score, share
        of critical mistakes and the most frequent wrong decisions. Measured on each learner's FIRST finished
        attempt, the closest to their real reflex (replays only show they learned the answer)."""
        from api import simulation
        simulations = [course for course in courses if course.kind == "simulation"]
        user_ids = [member["id"] for member in members]
        if not simulations or not user_ids:
            return []
        rows = []
        for course in simulations:
            assigned = sum(any(c["id"] == course.id for c in member["courses"]) for member in members)
            modules = course_modules(session, course.id)
            labels, titles = {}, {}
            for module in modules:
                try:
                    content = simulation.load(module.article_fr)
                except ValueError:
                    continue
                blocks = module_translations(session, module, lang).get("blocks", {})
                for node in content.nodes:
                    titles[node.id] = blocks.get(node.id, {}).get("title", node.title)
                    for action in node.actions:
                        labels[action.id] = blocks.get(action.id, {}).get("label", action.label)
            attempts = session.exec(select(NativeAttempt).where(NativeAttempt.user_id.in_(user_ids),
                NativeAttempt.module_id.in_([module.id for module in modules] or [-1])).order_by(NativeAttempt.created_at, NativeAttempt.id)).all()
            first, passed_users = {}, set()
            for attempt in attempts:
                state = (attempt.response or {}).get("simulation") or {}
                result = state.get("result")
                if not result:
                    continue
                first.setdefault((attempt.user_id, attempt.module_id), state)
                if result.get("passed"):
                    passed_users.add(attempt.user_id)
            if not assigned and not first:
                continue
            learners = {user_id for user_id, _ in first}
            results = [state["result"] for state in first.values()]
            mistakes = {}
            for state in first.values():
                for decision in state.get("decisions", []):
                    if decision.get("verdict") != "good":
                        entry = mistakes.setdefault(decision["action_id"], {"count": 0, "verdict": decision["verdict"],
                            "critical": decision.get("critical", False), "node_id": decision.get("node_id")})
                        entry["count"] += 1
            top = sorted(mistakes.items(), key=lambda item: (-item[1]["count"], not item[1]["critical"]))[:3]
            rows.append({"course_id": course.id, "title": course_field(session, course, "title", lang),
                "assigned_count": assigned, "learners_count": len(learners),
                "first_try_pass_rate": round(sum(r.get("passed", False) for r in results) / len(results) * 100, 1) if results else None,
                "pass_rate": round(len(passed_users & learners) / len(learners) * 100, 1) if learners else None,
                "average_score": round(sum(r.get("score", 0) for r in results) / len(results), 1) if results else None,
                "critical_rate": round(sum(r.get("critical", False) for r in results) / len(results) * 100, 1) if results else None,
                "top_mistakes": [{"action_id": action_id, "label": labels.get(action_id, action_id), "step": titles.get(entry["node_id"], ""),
                                  "verdict": entry["verdict"], "critical": entry["critical"], "count": entry["count"],
                                  "rate": round(entry["count"] / len(results) * 100, 1)} for action_id, entry in top]})
        rows.sort(key=lambda row: (row["first_try_pass_rate"] is None, row["first_try_pass_rate"] if row["first_try_pass_rate"] is not None else 0))
        return rows

    def exam_insights(session, members, courses, lang):
        """Per active exam (final or thematic) over the members in scope: who took it, first-try pass rate and
        score, pass rate after retries, and who used every attempt without passing."""
        rows = []
        for course in courses:
            if course.kind not in ("course", "exam") or not exams.active(session, course):
                continue
            states = [next((c["exam"] for c in member["courses"] if c["id"] == course.id and c.get("exam")), None) for member in members]
            states = [state for state in states if state]
            if not states:
                continue
            taken = [state for state in states if state["attempts_used"]]
            rows.append({"course_id": course.id, "kind": course.kind, "title": course_field(session, course, "title", lang),
                "assigned_count": len(states), "learners_count": len(taken),
                "first_try_pass_rate": round(sum(bool(state["first_passed"]) for state in taken) / len(taken) * 100, 1) if taken else None,
                "pass_rate": round(sum(state["passed"] for state in taken) / len(taken) * 100, 1) if taken else None,
                "average_score": round(sum(state["first_score"] or 0 for state in taken) / len(taken), 1) if taken else None,
                "blocked_count": sum(not state["passed"] and state["attempts_used"] >= state["attempts_allowed"] for state in taken)})
        rows.sort(key=lambda row: (row["first_try_pass_rate"] is None, row["first_try_pass_rate"] or 0))
        return rows

    def dashboard_data(session, user, team_id=None):
        courses = published_courses(session, user.organization_id)
        members = scoped_members(session, user, team_id, courses)
        user_ids = [member["id"] for member in members]
        attempts = session.exec(select(QuizAttempt).where(QuizAttempt.user_id.in_(user_ids), QuizAttempt.max_score > 0)).all() if user_ids else []
        groups = {}
        for attempt in attempts:
            groups.setdefault(attempt.module_id, []).append(attempt.score)
        weak = []
        for module_id, scores in groups.items():
            module = session.get(Module, module_id)
            if module:
                title = bulk_field(session, "module", [module.id], "title", content_language(session, user)).get(module.id, module.title)
                weak.append({"module_id": module_id, "title": title,
                             "average_score": round(sum(scores) / len(scores), 2), "attempts": len(scores)})
        weak.sort(key=lambda row: row["average_score"])
        teams = []
        for scoped_id in scope_team_ids(session, user, team_id):
            team = session.get(Team, scoped_id)
            team_members = [member for member in members if member["team_id"] == scoped_id]
            team_user_ids = {member["id"] for member in team_members}
            team_scores = [attempt.score for attempt in attempts if attempt.user_id in team_user_ids]
            teams.append({"id": team.id, "name": team.name, "level": team.level, "members_count": len(team_members),
                "courses_count": len(team_course_ids(session, team, courses)),
                "completion_rate": round(sum(m["completion_pct"] for m in team_members) / len(team_members), 2) if team_members else 0,
                "average_score": round(sum(team_scores) / len(team_scores), 2) if team_scores else None,
                "overdue_count": sum(m["status"] == "late" for m in team_members)})
        trend = []
        for offset in (2, 1, 0):
            today = date.today()
            month_index = today.year * 12 + today.month - 1 - offset
            period = f"{month_index // 12:04d}-{month_index % 12 + 1:02d}"
            scores = [a.score for a in attempts if a.attempted_at.strftime("%Y-%m") == period]
            trend.append({"period": period, "average_score": round(sum(scores) / len(scores), 2) if scores else None, "attempts": len(scores)})
        result = {"completion_rate": round(sum(m["completion_pct"] for m in members) / len(members), 2) if members else 0,
            "average_score": round(sum(a.score for a in attempts) / len(attempts), 2) if attempts else None,
            "overdue_count": sum(m["status"] == "late" for m in members),
            "certified_count": sum(verified_course(session, session.get(User, member["id"]), course["id"])
                                   for member in members for course in member["courses"]),
            "members_count": len(members), "teams": teams, "weak_modules": weak, "score_trend": trend,
            "simulations": simulation_insights(session, members, courses, content_language(session, user)),
            "exams": exam_insights(session, members, courses, content_language(session, user)),
            "selected_team_id": team_id}
        if user.role == "manager":
            # "My training": what the manager personally has to follow, at the highest level among the
            # teams they belong to or supervise — kept apart from the teams they supervise.
            mine = [course for course in learner_courses(session, user, content_language(session, user), courses)
                    if course["assigned"] and course["kind"] == "course"]  # simulations have their own section
            result["effective_level"] = effective_level(session, user)
            result["my_courses"] = [{key: course[key] for key in ("id", "title", "level", "completion_pct", "deadline",
                                                                   "overdue", "status", "is_mandatory")} for course in mine]
        return result

    @router.get("/manager/dashboard")
    @router.get("/manager/overview")
    def manager_dashboard(team_id: Optional[int] = None, user=ManagerDep, session: Session = SessionDep):
        return dashboard_data(session, user, team_id)

    @router.get("/manager/members")
    @router.get("/manager/team")
    def manager_members(team_id: Optional[int] = None, user=ManagerDep, session: Session = SessionDep):
        return {"members": scoped_members(session, user, team_id)}

    def supervised_collaborator(session, user, member_id):
        """A collaborator of one of the teams this manager supervises, or 404."""
        ids = team_ids_for_manager(session, user)
        member = session.exec(collaborators_query(ids).where(User.id == member_id)).first() if ids else None
        if not member:
            raise HTTPException(404, "Team member not found")
        return member

    @router.post("/manager/members/{member_id}/courses/{course_id}/exam-attempt", dependencies=writes)
    def grant_exam_attempt(member_id: int, course_id: int, user=ManagerDep, session: Session = SessionDep):
        """One more exam attempt for a supervised collaborator who used them all without passing."""
        member = supervised_collaborator(session, user, member_id)
        course = session.get(Course, course_id)
        settings = exams.active(session, course) if course else None
        if not settings:
            raise HTTPException(404, "Record not found")
        session.add(ExamGrant(user_id=member.id, course_id=course.id, granted_by=user.id))
        audit(session, user, "manager.exam.grant", "user", member.id, {"course_id": course.id})
        commit(session)
        return {"attempts_allowed": exams.allowed_attempts(session, member.id, course.id, settings)}

    @router.get("/manager/members/{member_id}/courses")
    def member_assignable_courses(member_id: int, user=ManagerDep, session: Session = SessionDep):
        """Courses a manager may assign to this collaborator: those of the collaborator's own team
        (its level, inclusions and exclusions) — never the manager's personal effective level."""
        member = supervised_collaborator(session, user, member_id)
        team = session.get(Team, member.team_id)
        courses = published_courses(session, user.organization_id)
        allowed = team_course_ids(session, team, courses)
        personal = {row.course_id: row for row in session.exec(select(CourseException).where(
            CourseException.user_id == member.id, CourseException.mode == "include")).all()}
        titles = bulk_field(session, "course", list(allowed), "title", content_language(session, user))
        return {"team": {"id": team.id, "name": team.name, "level": team.level},
                "courses": [{"id": course.id, "title": titles.get(course.id, course.title), "level": course.level,
                             "personal": course.id in personal,
                             "deadline": personal[course.id].deadline if course.id in personal else None,
                             "is_mandatory": personal[course.id].is_mandatory if course.id in personal else True}
                            for course in sorted(courses, key=lambda c: (c.level, c.id)) if course.id in allowed]}

    @router.post("/manager/members/{member_id}/courses", dependencies=writes)
    def assign_member_course(member_id: int, data: MemberCourseInput, user=ManagerDep, session: Session = SessionDep):
        member = supervised_collaborator(session, user, member_id)
        team = session.get(Team, member.team_id)
        if data.course_id not in team_course_ids(session, team):
            raise HTTPException(422, "This course is not available at this collaborator's team level")
        row = session.exec(select(CourseException).where(CourseException.user_id == member.id,
            CourseException.course_id == data.course_id)).first()
        if not row:
            row = CourseException(user_id=member.id, course_id=data.course_id, mode="include", created_by=user.id)
        if row.mode == "exclude":
            raise HTTPException(409, "An administrator excluded this course for this collaborator")
        row.is_mandatory, row.deadline = data.is_mandatory, data.deadline
        session.add(row)
        session.flush()
        course = session.get(Course, data.course_id)
        title = message(ui_language(member), "notice.newTraining")
        body = course_field(session, course, "title", content_language(session, member)) + (f" — {data.deadline.isoformat()}" if data.deadline else "")
        queue_notice(session, member, f"member-course:{row.id}:{data.deadline}", title, body, f"/learn/#/courses/{course.id}")
        audit(session, user, "manager.course.assign", "user", member.id, {"course_id": data.course_id})
        commit(session)
        return {"ok": True}

    @router.delete("/manager/members/{member_id}/courses/{course_id}", dependencies=writes)
    def unassign_member_course(member_id: int, course_id: int, user=ManagerDep, session: Session = SessionDep):
        member = supervised_collaborator(session, user, member_id)
        session.exec(delete(CourseException).where(CourseException.user_id == member.id,
            CourseException.course_id == course_id, CourseException.mode == "include"))
        audit(session, user, "manager.course.unassign", "user", member.id, {"course_id": course_id})
        commit(session)
        return {"ok": True}

    @router.get("/manager/report.csv")
    def manager_csv(user=ManagerDep, session: Session = SessionDep):
        rows = [{key: member[key] for key in ("id", "name", "email", "team_name", "completion_pct", "average_score", "status", "assigned_count", "completed_count")}
                for member in scoped_members(session, user)]
        return csv_response(rows, "team-report.csv")

    @router.get("/manager/report.pdf")
    def manager_pdf(user=ManagerDep, session: Session = SessionDep):
        data = dashboard_data(session, user)
        lang = ui_language(user)
        title = message(lang, "report.title")
        lines = [f"{date.today().isoformat()} — {user.name}", message(lang, "report.completion", value=data['completion_rate']),
                 message(lang, "report.score", value=data['average_score']), message(lang, "report.members", value=data['members_count'])]
        lines.extend(f"{row['name']} — {row['team_name']} — {row['completion_pct']}% — {row['status']}" for row in scoped_members(session, user))
        return pdf_response(title, lines, "team-report.pdf")

    def reminder(session, employee, course, actor=None, manual=False):
        previous = session.exec(select(Notification).where(Notification.user_id == employee.id,
            Notification.event_key.startswith(f"reminder:{course.id}:"),
            Notification.created_at > utcnow() - timedelta(days=7)).order_by(Notification.created_at.desc())).first()
        if previous:
            return previous
        current_week = date.today().strftime("%G-W%V")
        key = f"reminder:{course.id}:{current_week}"
        title = message(ui_language(employee), "notice.trainingReminder")
        body = course_field(session, course, "title", content_language(session, employee))
        assignment = session.exec(
            select(Assignment).where(Assignment.course_id == course.id, Assignment.team_id == employee.team_id)).first()
        days = (assignment.deadline - date.today()).days if assignment and assignment.deadline else 0
        template_type = "manager_nudge" if manual else "reminder_7d" if days >= 7 else "reminder_1d" if days >= 1 else "reminder_overdue"
        if not manual:
            frequency = employee.email_notification_frequency
            if frequency == "none" or (frequency == "urgent_only" and template_type == "reminder_7d"):
                return None
        notice = queue_notice(session, employee, key, title, body, f"/learn/#/courses/{course.id}",
            template_type, {"course_title": body, "deadline": assignment.deadline.isoformat() if assignment and assignment.deadline else ""})
        if actor:
            audit(session, actor, "manager.reminder" if manual else "system.reminder", "user", employee.id,
                  {"course_id": course.id})
        return notice

    @router.post("/manager/reminders", dependencies=writes)
    def manager_reminder(data: dict, user=ManagerDep, session: Session = SessionDep):
        if type(data.get("user_id")) is not int:
            raise HTTPException(422, "A positive integer record ID is required")
        employee = supervised_collaborator(session, user, data["user_id"])
        course_id = data.get("course_id")
        candidates = [c for c in learner_courses(session, employee, employee.lang) if c["assigned"] and c["completion_pct"] < 100
                      and (course_id is None or c["id"] == course_id)]
        queued = 0
        for row in candidates:
            notice = reminder(session, employee, require(session, Course, row["id"], user), user, True)
            queued += notice.id is None
        commit(session)
        return {"queued": queued, "status": "queued"}

    @router.get("/admin/dashboard")
    @router.get("/admin/overview")
    def admin_dashboard(user=AdminDep, session: Session = SessionDep):
        courses = session.exec(select(Course).where(Course.organization_id == user.organization_id)).all()
        return {**dashboard_data(session, user),
            "users_count": len(session.exec(select(User).where(User.organization_id == user.organization_id)).all()),
            "teams_count": len(session.exec(select(Team).where(Team.organization_id == user.organization_id)).all()),
            "courses_count": len(courses),
            "published_count": sum(course.status == "published" for course in courses)}

    @router.get("/admin/config")
    @router.get("/admin/settings")
    def get_config(user=AdminDep, session: Session = SessionDep):
        return {"config": get_org_config(session, user.organization_id).model_dump()}

    @router.patch("/admin/config", dependencies=writes)
    @router.patch("/admin/settings", dependencies=writes)
    def patch_config(data: ConfigInput, user=AdminDep, session: Session = SessionDep):
        config = get_org_config(session, user.organization_id)
        values = data.model_dump(exclude_unset=True)
        for key, value in values.items():
            if value is None and key not in ("logo_url", "logo_url_dark"):
                raise HTTPException(422, "Config values cannot be null")
            if key in ("logo_url", "logo_url_dark"):
                safe_url(value)
            setattr(config, key, value)
        config.updated_at = utcnow()
        session.add(config)
        session.flush()
        audit(session, user, "admin.config.update", "config", config.id, {"fields": list(values)})
        commit(session)
        return {"config": config.model_dump()}

    def log_rows(session, organization_id, user_id=None, action=None, since=None, until=None):
        query = select(ActivityLog).where(ActivityLog.organization_id == organization_id).order_by(ActivityLog.created_at.desc())
        if user_id is not None:
            query = query.where(ActivityLog.user_id == user_id)
        if action:
            query = query.where(ActivityLog.action.contains(action, autoescape=True))
        if since:
            query = query.where(ActivityLog.created_at >= datetime.combine(since, datetime.min.time()))
        if until:
            query = query.where(ActivityLog.created_at < datetime.combine(until + timedelta(days=1), datetime.min.time()))
        return list(session.exec(query.limit(5000)).all())

    @router.get("/admin/logs")
    def logs(user_id: Optional[int] = None, action: Optional[str] = None, since: Optional[date] = None,
             until: Optional[date] = None, user=AdminDep, session: Session = SessionDep):
        return {"logs": [row.model_dump() for row in log_rows(session, user.organization_id, user_id, action, since, until)]}

    @router.get("/admin/logs/export.csv")
    def export_logs(user_id: Optional[int] = None, action: Optional[str] = None, since: Optional[date] = None,
                    until: Optional[date] = None, user=AdminDep, session: Session = SessionDep):
        return csv_response([row.model_dump() for row in log_rows(session, user.organization_id, user_id, action, since, until)], "activity-logs.csv")

    @router.get("/admin/outbox")
    def outbox(user=AdminDep, session: Session = SessionDep):
        rows = session.exec(select(EmailOutbox).join(User, User.id == EmailOutbox.user_id)
            .where(User.organization_id == user.organization_id)
            .order_by(EmailOutbox.created_at.desc()).limit(500)).all()
        return {"messages": [{**row.model_dump(), "type": row.event_key.split(":")[1] if row.event_key.split(":")[0].isdigit() else row.event_key.split(":")[0]}
            for row in rows],
            "mail_enabled": mail.provider_enabled() is not None, "mail_provider": mail.provider_enabled()}

    @router.post("/admin/reminders/run", dependencies=writes)
    def run_reminders(user=AdminDep, session: Session = SessionDep):
        return send_reminders(session, user)

    def send_reminders(session, user, system=False):
        """Automatic reminders (D-7, D-1, overdue) of one organisation. `system`: run by the hourly job, which
        acts with an admin's rights but is logged as "Système", and only when something was queued."""
        # Counted from the notifications actually created (reminders and overdue alerts to managers).
        org_users = select(User.id).where(User.organization_id == user.organization_id)
        before = len(session.exec(select(Notification.id).where(Notification.user_id.in_(org_users))).all())
        courses = published_courses(session, user.organization_id)

        def managed_ids_of(team_id):
            return list(session.exec(select(TeamManager.user_id).where(TeamManager.team_id == team_id)).all())

        # Managers are learners too: they follow the training of the teams they supervise.
        for employee in session.exec(select(User).where(User.is_active == True, User.role.in_(("user", "manager")),
                User.organization_id == user.organization_id)).all():
            for course in learner_courses(session, employee, employee.lang, courses):
                if not course["assigned"] or course["completion_pct"] >= 100 or not course["deadline"]:
                    continue
                delta = (course["deadline"] - date.today()).days
                if delta in (7, 1, 0) or delta < 0:
                    course_record = require(session, Course, course["id"], user)
                    reminder(session, employee, course_record, user)
                    if delta <= 0 and employee.team_id and employee.id not in managed_ids_of(employee.team_id):
                        for manager_id in managed_ids_of(employee.team_id):
                            recipient = require(session, User, manager_id, user)
                            if not recipient.is_active or recipient.role not in ("manager", "admin"):
                                continue
                            queue_notice(session, recipient, f"late:{employee.id}:{course['id']}:{date.today().strftime('%G-W%V')}",
                                message(ui_language(recipient), "notice.overdueTraining"),
                                f"{employee.name} — {course['title']}", "/learn/#/manager")
        session.flush()
        queued = len(session.exec(select(Notification.id).where(Notification.user_id.in_(org_users))).all()) - before
        if not system or queued:
            audit(session, None if system else user, "system.reminders.run", details={"eligible": queued},
                  organization_id=user.organization_id)
        commit(session)
        return {"queued": queued}

    @router.post("/admin/outbox/dispatch", dependencies=writes)
    def dispatch_outbox(user=AdminDep, session: Session = SessionDep):
        return send_outbox(session, user)

    def send_outbox(session, user, system=False):
        """Sends one organisation's pending emails (25 at a time); same `system` rule as send_reminders."""
        provider = mail.provider_enabled()
        if not provider:
            return {"sent": 0, "status": "disabled"}
        rows = session.exec(select(EmailOutbox).join(User, User.id == EmailOutbox.user_id)
            .where(EmailOutbox.status.in_(["pending", "failed"]), User.organization_id == user.organization_id)
            .order_by(EmailOutbox.created_at).limit(25)).all()
        try:
            sent = mail.dispatch(rows)
        except RuntimeError as exc:
            raise HTTPException(503, str(exc)) from None
        for row in rows:
            session.add(row)
        if not system or rows:
            audit(session, None if system else user, "admin.outbox.dispatch", details={"sent": sent, "provider": provider},
                  organization_id=user.organization_id)
        commit(session)
        return {"sent": sent, "status": "processed", "provider": provider}

    @router.get("/admin/email-templates")
    def templates(user=AdminDep, session: Session = SessionDep):
        return {"templates": [row.model_dump() for row in session.exec(select(EmailTemplate)
            .where(EmailTemplate.organization_id == user.organization_id)).all()]}

    @router.put("/admin/email-templates/{template_type}", dependencies=writes)
    def save_template(template_type: str, data: dict, user=AdminDep, session: Session = SessionDep):
        keys = ("subject_fr", "subject_en", "body_fr", "body_en")
        if not all(isinstance(data.get(key), str) for key in keys) or len(template_type) > 50:
            raise HTTPException(422, "Provide bilingual subjects and bodies")
        if any(len(data[key]) > 255 for key in ("subject_fr", "subject_en")):
            raise HTTPException(422, "Email subjects cannot exceed 255 characters")
        if template_type in ("invitation", "password_reset") and ("{{login_url}}" not in data["body_fr"]
                or (data["body_en"] and "{{login_url}}" not in data["body_en"])):
            raise HTTPException(422, "Invitation and reset bodies must include {{login_url}}")
        row = session.exec(select(EmailTemplate).where(EmailTemplate.organization_id == user.organization_id,
            EmailTemplate.type == template_type)).first()
        if not row:
            row = EmailTemplate(organization_id=user.organization_id, type=template_type, **{key: data[key] for key in keys})
        else:
            for key in keys:
                setattr(row, key, data[key])
        session.add(row)
        audit(session, user, "admin.email_template.update", "email_template", row.id)
        commit(session)
        return {"template": row.model_dump()}

    media_root = Path(os.environ.get("SENSI_UPLOAD_DIR", ROOT / ".media")).resolve()
    formats = {".pdf": "application/pdf", ".mp4": "video/mp4", ".webm": "video/webm",
               ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}

    @router.post("/admin/uploads", dependencies=writes)
    async def upload_media(file: UploadFile = File(...), user=AuthorDep, session: Session = SessionDep):
        filename = Path((file.filename or "upload").replace("\\", "/")).name
        extension = Path(filename).suffix.lower()
        if extension not in formats:
            raise HTTPException(422, "Upload a PDF, MP4, WebM, PNG, JPEG or WebP file")
        safe_filename = re.sub(r"[^A-Za-z0-9._-]", "-", filename)[:150]
        identifier = uuid.uuid4().hex
        storage_name = identifier + extension
        media_root.mkdir(parents=True, exist_ok=True)
        target = (media_root / storage_name).resolve()
        if target.parent != media_root:
            raise HTTPException(422, "Invalid media path")
        size = 0
        try:
            with target.open("xb") as output:
                while chunk := await file.read(1024 * 1024):
                    if size == 0:
                        valid = ((extension == ".pdf" and chunk.startswith(b"%PDF-"))
                            or (extension == ".mp4" and len(chunk) > 12 and chunk[4:8] == b"ftyp")
                            or (extension == ".webm" and chunk.startswith(bytes.fromhex("1a45dfa3")))
                            or (extension == ".png" and chunk.startswith(b"\x89PNG\r\n\x1a\n"))
                            or (extension in (".jpg", ".jpeg") and chunk.startswith(b"\xff\xd8\xff"))
                            or (extension == ".webp" and chunk.startswith(b"RIFF") and chunk[8:12] == b"WEBP"))
                        if not valid:
                            raise HTTPException(422, "File contents do not match the selected format")
                    size += len(chunk)
                    if size > 500 * 1024 * 1024:
                        raise HTTPException(413, "Maximum upload size is 500 MiB")
                    output.write(chunk)
            if not size:
                raise HTTPException(422, "Empty media file")
            asset = MediaAsset(id=identifier, user_id=user.id, filename=safe_filename, storage_name=storage_name,
                               media_type=formats[extension], size=size)
            session.add(asset)
            audit(session, user, "admin.media.upload", "media", details={"id": identifier, "size": size})
            commit(session)
        except Exception:
            if target.is_file():
                target.unlink()
            raise
        finally:
            await file.close()
        return {"url": f"/api/native/media/{identifier}/{safe_filename}", "filename": safe_filename,
                "media_type": formats[extension], "size": size}

    @router.get("/media/{asset_id}/{filename}")
    def media(asset_id: str, filename: str, user=UserDep, session: Session = SessionDep):
        if not re.fullmatch(r"[a-f0-9]{32}", asset_id):
            raise HTTPException(404, "Record not found")
        asset = session.get(MediaAsset, asset_id)
        if not asset or filename != asset.filename:
            raise HTTPException(404, "Media not found")
        uploader = session.get(User, asset.user_id) if asset.user_id is not None else None
        own_upload = user.role in ("admin", "superadmin") and (uploader.organization_id if uploader else None) == user.organization_id
        if not own_upload:
            # Media of a course the user may open: their Organization's or the shared catalog's, published
            # (authors may also open their own drafts), whoever uploaded the file.
            media_url = f"/api/native/media/{asset.id}/{asset.filename}"
            owners = course_owner_ids(session, user.organization_id)
            query = select(Module, Course).join(Course, Course.id == Module.course_id).where(Course.organization_id.in_(owners))
            rows = session.exec(query).all()
            try:
                author_org = author_organization_id(session, user) if user.role in ("admin", "superadmin") else None
            except HTTPException:  # an admin of the catalog's own Organization reads like any member
                author_org = None

            def reachable(course):
                if author_org is not None:
                    return course.organization_id == author_org or course.status == "published"
                return course.status == "published" and can_access_course(session, user, course)
            visible = any(any(media_url in (value or "") for value in
                (module.article_fr, module.article_en, module.content_url_fr, module.content_url_en)) and reachable(course)
                for module, course in rows)
            config = get_org_config(session, user.organization_id) if user.organization_id else None
            if not visible and not (config and media_url in (config.logo_url, config.logo_url_dark)):
                raise HTTPException(404, "Media not found")
        target = (media_root / asset.storage_name).resolve()
        if target.parent != media_root or not target.is_file():
            raise HTTPException(404, "Media not found")
        return FileResponse(target, media_type=asset.media_type,
            headers={"X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox"})

    @app.get("/media/native/{filename}")
    def example_media(filename: str, user=UserDep):
        directory = (ROOT / "content" / "media" / "native").resolve()
        path = (directory / filename).resolve()
        if path.parent != directory or path.suffix.lower() not in formats or not path.is_file():
            raise HTTPException(404, "Media not found")
        return FileResponse(path, media_type=formats[path.suffix.lower()],
                            headers={"X-Content-Type-Options": "nosniff"})

    def maintenance():
        with Session(app.state.engine, expire_on_commit=False) as session:
            provider = mail.provider_enabled()
            for org in session.exec(select(Organization).where(Organization.is_active == True)).all():
                actor = session.exec(select(User).where(User.organization_id == org.id, User.role == "admin",
                    User.is_active == True).order_by(User.id)).first()
                if actor:
                    send_reminders(session, actor, system=True)
                    if provider:
                        # send_outbox() is org-scoped, so each organization's queue needs its own call.
                        send_outbox(session, actor, system=True)
            session.exec(delete(ActivityLog).where(ActivityLog.created_at < utcnow() - timedelta(days=365)))
            commit(session)
            for hook in app.state.maintenance_hooks:  # e.g. the weekly awareness capsules (api/capsules.py)
                hook(session)

    app.state.maintenance_hooks = []
    app.state.minute_hooks = []  # e.g. phishing simulation emails due now (api/phishing.py)
    app.state.run_maintenance = maintenance
    maintenance_task = None
    minute_task = None

    def run_minute_hooks():
        with Session(app.state.engine, expire_on_commit=False) as session:
            for hook in app.state.minute_hooks:
                hook(session)

    app.state.run_minute_hooks = run_minute_hooks

    async def minute_loop():
        while True:
            try:
                await asyncio.to_thread(run_minute_hooks)
            except Exception:
                logging.getLogger("sensiapp.maintenance").exception("Minute task failed")
            await asyncio.sleep(60)

    async def maintenance_loop():
        while True:
            try:
                await asyncio.to_thread(maintenance)
            except Exception:
                logging.getLogger("sensiapp.maintenance").exception("Scheduled maintenance failed")
            await asyncio.sleep(3600)

    async def start_maintenance():
        nonlocal maintenance_task, minute_task
        if os.environ.get("SENSI_REMINDERS_ENABLED", "false").lower() == "true":
            maintenance_task = asyncio.create_task(maintenance_loop())
            minute_task = asyncio.create_task(minute_loop())

    async def stop_maintenance():
        for task in (maintenance_task, minute_task):
            if task:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task

    original_lifespan = app.router.lifespan_context

    @contextlib.asynccontextmanager
    async def platform_lifespan(application):
        async with original_lifespan(application) as state:
            await start_maintenance()
            try:
                yield state
            finally:
                await stop_maintenance()

    app.router.lifespan_context = platform_lifespan
    app.include_router(router)
