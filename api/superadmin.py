"""Platform-operator surface: SUPERADMIN manages Organizations and their ADMIN accounts.

Scoped to Organization + admin-account management. The shared course/question catalog itself
(owned by the "default" Organization) is managed through the Studio routes in api/platform.py,
not here — a SUPERADMIN never browses another Organization's users, teams or settings here.
"""
import hashlib
import os
import secrets
import uuid
from datetime import date, datetime, timedelta
from typing import Literal, Optional

from fastapi import Depends, HTTPException
from pydantic import Field
from sqlalchemy import delete, or_, update
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, select

from models import (ActivityLog, Assignment, Course, FormationProfile, Module, Organization,
                    Progress, QuizAttempt, QuizQuestion, Team, User)
from models.email_template import EmailTemplate
from models.config import GlobalConfig
from api import mail
from api.languages import ui_language
from api.messages import message
from api.models import NativeAttempt, NativeProgress
from api.media_progress import MediaBookmark
from api.platform import (EMAIL_RE, Input, audit, csv_response, make_superadmin_guard, password_hash, platform_organization_id,
                          public_user, render_email, revoke_sessions)
from api.platform_models import (Capsule, CapsuleDelivery, CapsuleSettings, PhishingCampaign, PhishingTarget, PhishingTemplate, SsoSettings, CourseException, CourseExam, EmailOutbox, ExamAttempt, ExamGrant, Integration, MediaAsset,
                                 Notification, ProfileCourse, QuestionVersion, TeamManager, UserSecurity, utcnow)


class OrganizationInput(Input):
    name: str = Field(min_length=1, max_length=150)
    slug: str = Field(min_length=1, max_length=80, pattern=r"^[a-z0-9]+(-[a-z0-9]+)*$")
    admin_email: Optional[str] = Field(default=None, min_length=3, max_length=255)
    admin_name: Optional[str] = Field(default=None, min_length=1, max_length=150)
    admin_lang: Literal["fr", "en"] = "fr"
    admin_password: Optional[str] = None
    send_invite: bool = True
    max_users: Optional[int] = Field(default=None, ge=1)
    max_courses: Optional[int] = Field(default=None, ge=1)
    simulations_enabled: bool = True


class OrganizationPatch(Input):
    name: Optional[str] = Field(default=None, min_length=1, max_length=150)
    is_active: Optional[bool] = None
    # Send null explicitly to remove a limit (unlimited); omit the field to leave it unchanged.
    max_users: Optional[int] = Field(default=None, ge=1)
    max_courses: Optional[int] = Field(default=None, ge=1)
    simulations_enabled: Optional[bool] = None


class AdminInvite(Input):
    email: str = Field(min_length=3, max_length=255)
    role: Literal["user", "manager", "admin"] = "admin"
    name: str = Field(min_length=1, max_length=150)
    lang: Literal["fr", "en"] = "fr"
    password: Optional[str] = None
    send_invite: bool = True


class SuperadminInvite(Input):
    email: str = Field(min_length=3, max_length=255)
    name: str = Field(min_length=1, max_length=150)
    password: str


class SuperadminUserPatch(Input):
    name: Optional[str] = None
    email: Optional[str] = None
    role: Optional[Literal["user", "manager", "admin", "superadmin"]] = None
    organization_id: Optional[int] = None
    is_active: Optional[bool] = None
    password: Optional[str] = None


def organization_dto(session, org):
    users_count = len(session.exec(select(User).where(User.organization_id == org.id)).all())
    courses_count = len(session.exec(select(Course).where(Course.organization_id == org.id)).all())
    return {**org.model_dump(), "users_count": users_count, "courses_count": courses_count}


def _invite_admin(session, organization_id, email, name, lang, password=None, send_invite=True, role="admin"):
    email = (email or "").strip().lower()
    if not EMAIL_RE.fullmatch(email) or len(email) > 255:
        raise HTTPException(422, "Invalid email address")
    if session.exec(select(User).where(User.email == email)).first():
        raise HTTPException(409, "Email address already exists")
    name = (name or "").strip()
    if not name or len(name) > 150:
        raise HTTPException(422, "Name is required (maximum 150 characters)")
    hashed = password_hash(password) if password else password_hash(secrets.token_urlsafe(14))
    user = User(email=email, name=name, role=role, organization_id=organization_id,
                lang=lang if lang in ("fr", "en") else "fr", hashed_password=hashed)
    session.add(user)
    session.flush()
    # Passwords never enter notifications, audit logs, or API responses.
    token = secrets.token_urlsafe(32)
    user.reset_token = hashlib.sha256(token.encode()).hexdigest()
    user.reset_token_expires = utcnow() + timedelta(hours=1)
    origin = os.environ.get("SENSI_PUBLIC_URL", "http://localhost:8001").rstrip("/")
    link = f"{origin}/learn/#/reset-password?token={token}"
    lang = ui_language(user)
    org_name = getattr(session.get(Organization, organization_id), "name", None) or message(lang, "email.yourOrganization")
    key = "email.adminInvitation" if role == "admin" else "email.invitation"
    title = message(lang, key + ".subject")
    body = message(lang, key + ".body", name=user.name, organization=org_name, link=link)
    title, body = render_email(session, "invitation", user, title, body, {"login_url": link})
    # send_invite=False still queues the row (retrievable from Settings → Outbox for a manual copy)
    # instead of firing immediately; the hourly maintenance job will still dispatch it eventually.
    mail.queue_and_send(session, user_id=user.id, event_key=f"invite:{user.id}:{uuid.uuid4().hex}",
                        recipient=user.email, subject=title, body=body, immediate=send_invite, lang=lang)
    return user


def _delete_organization_cascade(session, org):
    """Permanently erase every row belonging to an Organization. Irreversible; uploaded media
    files on disk are not removed, only their MediaAsset rows. Unlike single-course deletion,
    this never checks for learner history — it is meant for a genuine, deliberate wipe (e.g. a
    churned customer requesting data erasure), gated only by the confirmation the caller performs
    before calling this endpoint.

    Deletion order matters: SQLite (used in tests) never enforces foreign keys, so an FK-violating
    order here passes locally but fails against Postgres in production. Team and User even have a
    genuine cycle (Team.manager_id -> users.id, User.team_id -> teams.id) — Team.manager_id is
    nulled out first to break it before either table is deleted.
    """
    # Course/QuizQuestion now live in the shared "default" Organization, not in each tenant — so an
    # org being deleted usually owns none of its own (course_ids stays empty in the common case).
    # ProfileCourse/Assignment are still scoped by this org's own FormationProfile/Team rows, which
    # can freely reference courses from the shared catalog; they must be cleared by that ownership
    # (profile_id / team_id), not by course_id, or their FK to formation_profiles/teams would dangle.
    course_ids = list(session.exec(select(Course.id).where(Course.organization_id == org.id)).all())
    module_ids = list(session.exec(select(Module.id).where(Module.course_id.in_(course_ids)))
                      .all()) if course_ids else []
    user_ids = list(session.exec(select(User.id).where(User.organization_id == org.id)).all())
    team_ids = list(session.exec(select(Team.id).where(Team.organization_id == org.id)).all())
    profile_ids = list(session.exec(select(FormationProfile.id).where(FormationProfile.organization_id == org.id)).all())

    if module_ids:
        for model in (Progress, QuizAttempt, NativeProgress, NativeAttempt, MediaBookmark):
            session.exec(delete(model).where(model.module_id.in_(module_ids)))
    # Exam rows reference courses and users: they go before both.
    if course_ids:
        for model in (ExamAttempt, ExamGrant, CourseExam):
            session.exec(delete(model).where(model.course_id.in_(course_ids)))
        session.exec(update(QuizQuestion).where(QuizQuestion.exam_course_id.in_(course_ids)).values(exam_course_id=None, exam_module_id=None))
    if user_ids:
        for model in (ExamAttempt, ExamGrant):
            session.exec(delete(model).where(model.user_id.in_(user_ids)))
    # QuizQuestion.module_id references modules.id, so it must go before Module is deleted.
    session.exec(delete(QuizQuestion).where(QuizQuestion.organization_id == org.id))
    if module_ids:
        session.exec(delete(Module).where(Module.course_id.in_(course_ids)))
    if course_ids or profile_ids:
        session.exec(delete(ProfileCourse).where(or_(ProfileCourse.course_id.in_(course_ids),
            ProfileCourse.profile_id.in_(profile_ids))))
    if course_ids or team_ids:
        session.exec(delete(Assignment).where(or_(Assignment.course_id.in_(course_ids),
            Assignment.team_id.in_(team_ids))))
    if course_ids or team_ids or user_ids:
        session.exec(delete(CourseException).where(or_(CourseException.course_id.in_(course_ids),
            CourseException.team_id.in_(team_ids), CourseException.user_id.in_(user_ids))))
    session.exec(delete(Course).where(Course.organization_id == org.id))

    if team_ids:
        session.exec(update(Team).where(Team.id.in_(team_ids)).values(manager_id=None))
        session.exec(delete(TeamManager).where(TeamManager.team_id.in_(team_ids)))
    # ActivityLog.user_id references users.id, so it must go before User is deleted.
    session.exec(delete(ActivityLog).where(ActivityLog.organization_id == org.id))
    if user_ids:
        for model in (Notification, EmailOutbox, MediaAsset, UserSecurity, Progress, QuizAttempt,
                      NativeProgress, NativeAttempt, MediaBookmark):
            session.exec(delete(model).where(model.user_id.in_(user_ids)))
        session.exec(delete(QuestionVersion).where(QuestionVersion.edited_by.in_(user_ids)))
    # Phishing simulations: targets reference users and campaigns, so they go first.
    campaign_ids = list(session.exec(select(PhishingCampaign.id).where(PhishingCampaign.organization_id == org.id)).all())
    if campaign_ids or user_ids:
        session.exec(delete(PhishingTarget).where(or_(PhishingTarget.campaign_id.in_(campaign_ids or [-1]),
                                                      PhishingTarget.user_id.in_(user_ids or [-1]))))
    session.exec(delete(PhishingCampaign).where(PhishingCampaign.organization_id == org.id))
    session.exec(delete(PhishingTemplate).where(PhishingTemplate.organization_id == org.id))
    # User.team_id references teams.id, so User must go before Team (now that manager_id is cleared).
    session.exec(delete(User).where(User.organization_id == org.id))
    session.exec(delete(Team).where(Team.organization_id == org.id))
    session.exec(delete(FormationProfile).where(FormationProfile.organization_id == org.id))

    session.exec(delete(EmailTemplate).where(EmailTemplate.organization_id == org.id))
    session.exec(delete(GlobalConfig).where(GlobalConfig.organization_id == org.id))
    session.exec(delete(Integration).where(Integration.organization_id == org.id))
    for model in (Capsule, CapsuleDelivery, CapsuleSettings, SsoSettings):
        session.exec(delete(model).where(model.organization_id == org.id))
    session.delete(org)


def release_user_references(session, user_id):
    """Clear the rows that reference a single user so it can be deleted without an FK violation.

    Session state, notifications and bookmarks go with the account; audit entries and exceptions it
    created are kept with their author cleared. Authored course media and question history cannot be
    reassigned, so those accounts must be deactivated instead (409).
    """
    if session.exec(select(MediaAsset.id).where(MediaAsset.user_id == user_id)).first() is not None \
            or session.exec(select(QuestionVersion.id).where(QuestionVersion.edited_by == user_id)).first() is not None:
        raise HTTPException(409, "This account authored course media or question history; deactivate it instead of deleting it")
    for model in (UserSecurity, Notification, EmailOutbox, MediaBookmark, TeamManager, CourseException, ExamGrant, PhishingTarget):
        session.exec(delete(model).where(model.user_id == user_id))
    session.exec(update(CourseException).where(CourseException.created_by == user_id).values(created_by=None))
    session.exec(update(Team).where(Team.manager_id == user_id).values(manager_id=None))
    session.exec(update(ActivityLog).where(ActivityLog.user_id == user_id).values(user_id=None))


def register_superadmin(app, session_dependency, current_user, same_origin):
    superadmin = make_superadmin_guard(current_user)
    SuperadminDep = Depends(superadmin)
    SessionDep = Depends(session_dependency)
    writes = [Depends(same_origin)]

    def commit(session):
        try:
            session.commit()
        except IntegrityError:
            session.rollback()
            raise HTTPException(409, "This record conflicts with an existing record") from None

    @app.get("/api/native/superadmin/organizations")
    def list_organizations(user=SuperadminDep, session: Session = SessionDep):
        rows = session.exec(select(Organization).order_by(Organization.id)).all()
        return {"organizations": [organization_dto(session, row) for row in rows]}

    @app.get("/api/native/superadmin/dashboard")
    def global_dashboard(user=SuperadminDep, session: Session = SessionDep):
        orgs = session.exec(select(Organization)).all()
        catalog_id = platform_organization_id(session)
        courses = session.exec(select(Course).where(Course.organization_id == catalog_id)).all()
        return {"organizations_count": len(orgs),
                "active_organizations_count": sum(org.is_active for org in orgs),
                "users_count": len(session.exec(select(User)).all()),
                "courses_count": len(courses),
                "published_courses_count": sum(course.status == "published" for course in courses),
                # Organizations' own courses are private: the SUPERADMIN only sees how many exist.
                "organization_courses_count": len(session.exec(select(Course.id).where(Course.organization_id != catalog_id)).all()),
                # Deployed commit (Coolify passes SOURCE_COMMIT at build time). Only the SUPERADMIN sees it.
                "version": os.environ.get("SOURCE_COMMIT", "").strip()[:7] or None}

    @app.post("/api/native/superadmin/organizations", dependencies=writes)
    def create_organization(data: OrganizationInput, user=SuperadminDep, session: Session = SessionDep):
        slug = data.slug.strip().lower()
        if session.exec(select(Organization).where(Organization.slug == slug)).first():
            raise HTTPException(409, "This slug is already used")
        org = Organization(name=data.name.strip(), slug=slug, max_users=data.max_users, max_courses=data.max_courses,
                           simulations_enabled=data.simulations_enabled)
        session.add(org)
        session.flush()
        if data.admin_email:
            _invite_admin(session, org.id, data.admin_email, data.admin_name or data.name, data.admin_lang,
                         data.admin_password, data.send_invite)
        audit(session, user, "superadmin.organization.create", "organization", org.id)
        commit(session)
        return {"organization": organization_dto(session, org)}

    @app.get("/api/native/superadmin/organizations/{org_id}")
    def get_organization(org_id: int, user=SuperadminDep, session: Session = SessionDep):
        org = session.get(Organization, org_id)
        if not org:
            raise HTTPException(404, "Record not found")
        return {"organization": organization_dto(session, org)}

    @app.patch("/api/native/superadmin/organizations/{org_id}", dependencies=writes)
    def patch_organization(org_id: int, data: OrganizationPatch, user=SuperadminDep, session: Session = SessionDep):
        org = session.get(Organization, org_id)
        if not org:
            raise HTTPException(404, "Record not found")
        values = data.model_dump(exclude_unset=True)
        if values.get("name") is not None:
            org.name = values["name"].strip()
            if not org.name:
                raise HTTPException(422, "Organization name is required")
        deactivating = values.get("is_active") is False and org.is_active
        reactivating = values.get("is_active") is True and not org.is_active
        if "is_active" in values:
            if values["is_active"] is None:
                raise HTTPException(422, "is_active cannot be null")
            org.is_active = values["is_active"]
        if "max_users" in values:
            org.max_users = values["max_users"]
        if "max_courses" in values:
            org.max_courses = values["max_courses"]
        if values.get("simulations_enabled") is not None:
            org.simulations_enabled = values["simulations_enabled"]
        session.add(org)
        if deactivating:
            for member in session.exec(select(User).where(User.organization_id == org.id,
                    User.is_active == True)).all():
                member.is_active = False
                session.add(member)
                revoke_sessions(session, member.id)
        elif reactivating:
            # Symmetric with deactivation: a simple on/off toggle should be reversible.
            for member in session.exec(select(User).where(User.organization_id == org.id,
                    User.is_active == False)).all():
                member.is_active = True
                session.add(member)
        audit(session, user, "superadmin.organization.update", "organization", org.id, {"fields": list(values)})
        commit(session)
        return {"organization": organization_dto(session, org)}

    @app.delete("/api/native/superadmin/organizations/{org_id}", dependencies=writes)
    def delete_organization(org_id: int, user=SuperadminDep, session: Session = SessionDep):
        org = session.get(Organization, org_id)
        if not org:
            raise HTTPException(404, "Record not found")
        if org.slug == "default":
            raise HTTPException(409, "This organization cannot be deleted: it holds the shared course catalog.")
        name = org.name
        _delete_organization_cascade(session, org)
        audit(session, user, "superadmin.organization.delete", "organization", org_id, {"name": name})
        commit(session)
        return {"ok": True}

    @app.get("/api/native/superadmin/users")
    def list_all_users(organization_id: Optional[int] = None, user=SuperadminDep, session: Session = SessionDep):
        query = select(User).order_by(User.id)
        if organization_id is not None:
            query = query.where(User.organization_id == organization_id)
        return {"users": [public_user(row, session) for row in session.exec(query).all()]}

    @app.post("/api/native/superadmin/organizations/{org_id}/admins", dependencies=writes)
    @app.post("/api/native/superadmin/organizations/{org_id}/users", dependencies=writes)
    def create_org_admin(org_id: int, data: AdminInvite, user=SuperadminDep, session: Session = SessionDep):
        """Adds an account of any role (user, manager or admin) to an organisation, with an invitation email."""
        org = session.get(Organization, org_id)
        if not org:
            raise HTTPException(404, "Record not found")
        admin_user = _invite_admin(session, org.id, data.email, data.name, data.lang, data.password, data.send_invite, data.role)
        audit(session, user, "superadmin.organization.admin_create" if data.role == "admin" else "superadmin.organization.user_create",
              "user", admin_user.id, {"role": data.role})
        commit(session)
        return {"user": public_user(admin_user, session)}

    @app.patch("/api/native/superadmin/users/{user_id}", dependencies=writes)
    def patch_any_user(user_id: int, data: SuperadminUserPatch, user=SuperadminDep, session: Session = SessionDep):
        row = session.get(User, user_id)
        if not row:
            raise HTTPException(404, "Record not found")
        values = data.model_dump(exclude_unset=True)
        for key in ("role", "is_active"):
            if key in values and values[key] is None:
                raise HTTPException(422, f"{key} cannot be null")
        if "email" in values:
            email = (values["email"] or "").strip().lower()
            if not EMAIL_RE.fullmatch(email) or len(email) > 255:
                raise HTTPException(422, "Invalid email address")
            duplicate = session.exec(select(User).where(User.email == email)).first()
            if duplicate and duplicate.id != row.id:
                raise HTTPException(409, "Email address already exists")
            values["email"] = email
        if "organization_id" in values and values["organization_id"] is not None \
                and not session.get(Organization, values["organization_id"]):
            raise HTTPException(404, "Record not found")
        role = values.get("role", row.role)
        organization_id = values.get("organization_id", row.organization_id)
        if (role == "superadmin") != (organization_id is None):
            raise HTTPException(422, "A superadmin account must have no Organization; every other role requires one")
        password = values.pop("password", None)
        if password:
            row.hashed_password = password_hash(password)
            row.reset_token = None
            row.reset_token_expires = None
            revoke_sessions(session, row.id)
        for key, value in values.items():
            setattr(row, key, value)
        session.add(row)
        audit(session, user, "superadmin.user.update", "user", row.id, {"fields": list(values)})
        commit(session)
        return {"user": public_user(row, session)}

    @app.delete("/api/native/superadmin/users/{user_id}", dependencies=writes)
    def delete_any_user(user_id: int, user=SuperadminDep, session: Session = SessionDep):
        row = session.get(User, user_id)
        if not row:
            raise HTTPException(404, "Record not found")
        if row.id == user.id:
            raise HTTPException(409, "You cannot delete your own account")
        if any(session.exec(select(model).where(model.user_id == user_id)).first()
               for model in (Progress, QuizAttempt, NativeProgress, NativeAttempt, ExamAttempt)):
            raise HTTPException(409, "This account has learning history; deactivate it instead of deleting it")
        release_user_references(session, user_id)
        session.delete(row)
        audit(session, user, "superadmin.user.delete", "user", user_id)
        commit(session)
        return {"ok": True}

    @app.get("/api/native/superadmin/superadmins")
    def list_superadmin_accounts(user=SuperadminDep, session: Session = SessionDep):
        rows = session.exec(select(User).where(User.role == "superadmin").order_by(User.id)).all()
        return {"users": [public_user(row, session) for row in rows]}

    @app.post("/api/native/superadmin/superadmins", dependencies=writes)
    def create_superadmin_account(data: SuperadminInvite, user=SuperadminDep, session: Session = SessionDep):
        email = data.email.strip().lower()
        if not EMAIL_RE.fullmatch(email) or len(email) > 255:
            raise HTTPException(422, "Invalid email address")
        if session.exec(select(User).where(User.email == email)).first():
            raise HTTPException(409, "Email address already exists")
        new_user = User(email=email, name=data.name.strip(), role="superadmin", organization_id=None,
                        hashed_password=password_hash(data.password))
        session.add(new_user)
        session.flush()
        audit(session, user, "superadmin.superadmin.create", "user", new_user.id)
        commit(session)
        return {"user": public_user(new_user, session)}

    @app.delete("/api/native/superadmin/superadmins/{user_id}", dependencies=writes)
    def delete_superadmin_account(user_id: int, user=SuperadminDep, session: Session = SessionDep):
        row = session.get(User, user_id)
        if not row or row.role != "superadmin":
            raise HTTPException(404, "Record not found")
        if row.id == user.id:
            raise HTTPException(409, "You cannot delete your own account")
        other = session.exec(select(User).where(User.role == "superadmin", User.id != row.id)).first()
        if not other:
            raise HTTPException(409, "Refusing to remove the last superadmin account")
        release_user_references(session, user_id)
        session.delete(row)
        audit(session, user, "superadmin.superadmin.delete", "user", user_id)
        commit(session)
        return {"ok": True}

    def _global_log_rows(session, organization_id=None, action=None, since=None, until=None):
        query = select(ActivityLog).order_by(ActivityLog.created_at.desc())
        if organization_id is not None:
            query = query.where(ActivityLog.organization_id == organization_id)
        if action:
            query = query.where(ActivityLog.action.contains(action, autoescape=True))
        if since:
            query = query.where(ActivityLog.created_at >= datetime.combine(since, datetime.min.time()))
        if until:
            query = query.where(ActivityLog.created_at < datetime.combine(until + timedelta(days=1), datetime.min.time()))
        return list(session.exec(query.limit(5000)).all())

    @app.get("/api/native/superadmin/logs")
    def global_logs(organization_id: Optional[int] = None, action: Optional[str] = None,
                    since: Optional[date] = None, until: Optional[date] = None,
                    user=SuperadminDep, session: Session = SessionDep):
        return {"logs": [row.model_dump() for row in
                         _global_log_rows(session, organization_id, action, since, until)]}

    @app.get("/api/native/superadmin/logs/export.csv")
    def export_global_logs(organization_id: Optional[int] = None, action: Optional[str] = None,
                           since: Optional[date] = None, until: Optional[date] = None,
                           user=SuperadminDep, session: Session = SessionDep):
        rows = _global_log_rows(session, organization_id, action, since, until)
        return csv_response([row.model_dump() for row in rows], "platform-activity-logs.csv")

    @app.get("/api/native/superadmin/outbox")
    def global_outbox(user=SuperadminDep, session: Session = SessionDep):
        rows = session.exec(select(EmailOutbox, Organization)
            .join(User, User.id == EmailOutbox.user_id, isouter=True)
            .join(Organization, Organization.id == User.organization_id, isouter=True)
            .order_by(EmailOutbox.created_at.desc()).limit(500)).all()
        return {"messages": [{**message.model_dump(),
            "type": message.event_key.split(":")[1] if message.event_key.split(":")[0].isdigit() else message.event_key.split(":")[0],
            "organization": org.name if org else None} for message, org in rows]}
