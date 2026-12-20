"""Same-origin FastAPI API for native Waresens learning modules.

Run with: uvicorn api.main:app --factory (see create_app; module app is a factory).
No database connection is configured implicitly.
"""
import hashlib
import json
import os
import time
from collections import deque
from threading import Lock
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import bcrypt
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.staticfiles import StaticFiles
from fastapi.responses import RedirectResponse
from jose import JWTError, jwt
from pydantic import BaseModel, ConfigDict, Field, StrictInt
from sqlalchemy import update
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, SQLModel, create_engine, select

from models import Course, Module, Progress, QuizAttempt, User
from api.content import SUPPORTED_TYPES, LangCode, content_version, grade, parse_content, validate_answers
from api import simulation
from api.models import NativeAttempt, NativeProgress
from api.platform_models import PLATFORM_TABLES, UserSecurity
from api.schema_check import assert_compatible_schema
from api.media_progress import MediaBookmark, register_media_progress
from api.languages import normalize, ui_language
from api.platform import (register_platform, bulk_field, can_access_course, content_language, get_org_config,
                          hydrate_questions, module_translations, revoke_sessions)

COOKIE_NAME = "sensi_native_session"
TOKEN_ALGORITHM = "HS256"
ROOT = Path(__file__).resolve().parents[1]


class LoginInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=1024)


class ProgressInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str = Field(min_length=1, max_length=64)
    revision: StrictInt = Field(ge=0)
    position: StrictInt = Field(ge=0)
    answers: dict[str, Any] = Field(default_factory=dict, max_length=2000)


class SubmitInput(ProgressInput):
    idempotency_key: str = Field(min_length=8, max_length=100, pattern=r"^[A-Za-z0-9_-]+$")


class SimulationInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str = Field(min_length=1, max_length=64)
    revision: StrictInt = Field(ge=0)


class SimulationActInput(SimulationInput):
    node_id: str = Field(min_length=1, max_length=64)
    action_id: str = Field(min_length=1, max_length=64)


class CheckInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str = Field(min_length=1, max_length=64)
    question_id: str = Field(min_length=1, max_length=100)
    answer: Any = None


def public_user(user):
    return {"id": user.id, "name": user.name, "email": user.email,
            "role": user.role, "organization_id": user.organization_id,
            "lang": ui_language(user), "ui_lang": ui_language(user), "course_lang": normalize(user.course_lang),
            "appearance": user.appearance if user.appearance in ("light", "dark") else "light"}


def progress_response(record, marking=None):
    result = record.last_result
    if result and marking is not None:
        result = {**result, "feedback": [{**item, "explanation": marking.get(item["id"], {}).get("explanation", item["explanation"])} for item in result["feedback"]]}
    return {"position": record.position, "completion_pct": record.completion_pct,
            "revision": record.revision, "answers": record.answers,
            "last_result": result}


def create_app(database_url=None, secret_key=None, *, create_tables=False, secure_cookies=None):
    database_url = database_url or os.environ.get("DATABASE_URL")
    secret_key = secret_key or os.environ.get("SENSI_SECRET_KEY")
    if not database_url:
        raise RuntimeError("DATABASE_URL is required. For an isolated demo run python -m api.demo.")
    if not secret_key or len(secret_key) < 32 or secret_key.startswith("CHANGE_ME"):
        raise RuntimeError("SENSI_SECRET_KEY must contain at least 32 characters.")
    sqlite = database_url.startswith("sqlite")
    engine = create_engine(database_url, pool_pre_ping=True,
                           connect_args={"check_same_thread": False, "timeout": 15} if sqlite else {})
    assert_compatible_schema(engine)
    # Existing schemas are never altered implicitly; fresh installs opt in to create_tables.
    if create_tables:
        SQLModel.metadata.create_all(engine)
    else:
        SQLModel.metadata.create_all(engine, tables=[NativeProgress.__table__, NativeAttempt.__table__, MediaBookmark.__table__, *PLATFORM_TABLES])
    app = FastAPI(title="Waresens native learning API", version="1.0.0")
    app.state.engine = engine
    app.state.secret_key = secret_key
    app.state.secure_cookies = (os.environ.get("SENSI_COOKIE_SECURE", "true").lower() == "true"
                                if secure_cookies is None else secure_cookies)

    def session_dependency():
        with Session(engine, expire_on_commit=False) as session:
            yield session

    def current_user(request: Request, session: Session = Depends(session_dependency)):
        token = request.cookies.get("sensi_token") or request.cookies.get(COOKIE_NAME)
        if not token:
            raise HTTPException(401, "Authentication required")
        try:
            payload = jwt.decode(token, secret_key, algorithms=[TOKEN_ALGORITHM],
                                 options={"require_exp": True})
            uid = payload.get("uid")
            if type(uid) is not int or uid <= 0:
                raise ValueError("Invalid identity")
        except (JWTError, ValueError, TypeError):
            raise HTTPException(401, "Invalid or expired session") from None
        user = session.get(User, uid)
        if not user or not user.is_active:
            raise HTTPException(401, "Account unavailable")
        security = session.get(UserSecurity, user.id)
        if security and payload.get("sv", 0) != security.session_version:
            raise HTTPException(401, "Session revoked. Sign in again.")
        return user

    def same_origin(request: Request):
        if request.headers.get("X-Sensi-Request") != "1":
            raise HTTPException(403, "Missing same-origin request header")
        origin = request.headers.get("origin")
        if origin:
            parsed = urlsplit(origin)
            if parsed.scheme != request.url.scheme or parsed.netloc != request.url.netloc:
                raise HTTPException(403, "Cross-origin requests are not allowed")
        if request.headers.get("sec-fetch-site") == "cross-site":
            raise HTTPException(403, "Cross-origin requests are not allowed")

    def load_module(session, module_id, lang, user=None):
        module = session.get(Module, module_id)
        course = session.get(Course, module.course_id) if module else None
        if (not module or not course or course.status != "published"
                or module.content_type not in SUPPORTED_TYPES):
            raise HTTPException(404, "Native module not found")
        if user and not can_access_course(session, user, course):
            raise HTTPException(404, "Native module not found")
        hydrate_questions(session, module, user)
        translations = module_translations(session, module, lang)
        try:
            content, marking, count = parse_content(module, lang, translations)
        except (ValueError, TypeError, KeyError, AttributeError):
            raise HTTPException(422, "This module contains invalid learning content") from None
        return module, course, content, marking, count, translations

    def sync_legacy(session, user_id, module_id, pct, position, *, reset=False):
        records = session.exec(select(Progress).where(Progress.user_id == user_id,
                                                     Progress.module_id == module_id)).all()
        if not records:
            records = [Progress(user_id=user_id, module_id=module_id)]
        now = datetime.utcnow()
        for record in records:
            record.completion_pct = pct
            record.position = float(position)
            record.last_accessed = now
            session.add(record)

    def ensure_progress(session, user, module):
        version = content_version(module)
        record = session.exec(select(NativeProgress).where(NativeProgress.user_id == user.id,
                                                          NativeProgress.module_id == module.id)).first()
        if not record:
            record = NativeProgress(user_id=user.id, module_id=module.id, content_version=version)
            session.add(record)
            try:
                session.commit()
            except IntegrityError:
                session.rollback()
                record = session.exec(select(NativeProgress).where(NativeProgress.user_id == user.id,
                                                                  NativeProgress.module_id == module.id)).one()
            session.refresh(record)
        if record.content_version != version:
            # Invalidate resumed answers when an administrator changes the content.
            old_revision = record.revision
            statement = update(NativeProgress).where(NativeProgress.id == record.id,
                NativeProgress.revision == old_revision).values(content_version=version, position=0,
                    completion_pct=0, revision=old_revision + 1, answers={}, last_result=None,
                    updated_at=datetime.utcnow())
            if session.exec(statement).rowcount:
                sync_legacy(session, user.id, module.id, 0, 0, reset=True)
                session.commit()
            else:
                session.rollback()
            session.refresh(record)
        return record

    def threshold(session, organization_id):
        return get_org_config(session, organization_id).min_pass_score

    def effective_lang(lang, user, session):
        return content_language(session, user, lang)

    def not_simulation(module):
        if module.content_type == "simulation":
            raise HTTPException(422, "A simulation is played step by step through its own endpoints")

    def simulation_run(session, user, module_id, lang):
        module, course, _, _, _, translations = load_module(session, module_id, lang, user)
        if module.content_type != "simulation":
            raise HTTPException(404, "Native module not found")
        graph = simulation.Graph(simulation.load(module.article_fr))
        return module, course, graph, ensure_progress(session, user, module), translations.get("blocks")

    def simulation_view(graph, record, blocks):
        try:
            return simulation.public_state(graph, (record.answers or {}).get("path", []), blocks, record.last_result)
        except ValueError:  # a path that no longer fits (should not happen: a content change resets progress)
            return simulation.public_state(graph, [], blocks)

    def write_simulation(session, record, data, path, pct, result):
        statement = update(NativeProgress).where(NativeProgress.id == record.id,
            NativeProgress.revision == data.revision, NativeProgress.content_version == data.version).values(
                position=len(path), answers={"path": path}, completion_pct=pct, revision=data.revision + 1,
                last_result=result, updated_at=datetime.utcnow())
        if session.exec(statement).rowcount != 1:
            session.rollback()
            raise HTTPException(409, "Progress changed. Reload the module.")
        sync_legacy(session, record.user_id, record.module_id, pct, len(path))

    def module_summary(module, course, record, lang, count, pass_score, marking=None,
                       course_title=None, course_description=None, title=None):
        return {"id": module.id, "course_id": course.id,
                "course_title": course.title if course_title is None else course_title,
                "title": module.title if title is None else title,
                "description": course.description if course_description is None else course_description,
                "category": course.category, "type": module.content_type,
                "version": content_version(module), "progress": progress_response(record, marking),
                "estimated_minutes": max(3, count * 2), "threshold": pass_score}

    def prepare_write(data, session, user, module, marking, count):
        if data.version != content_version(module):
            raise HTTPException(409, "Content changed. Reload the module.")
        record = ensure_progress(session, user, module)
        if data.revision != record.revision:
            raise HTTPException(409, "Progress changed. Reload the module.")
        if data.position >= count:
            raise HTTPException(422, "Position out of range")
        try:
            validate_answers(data.answers, marking)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        return record

    def atomic_progress(session, record, data, pct, result):
        statement = update(NativeProgress).where(NativeProgress.id == record.id,
            NativeProgress.revision == data.revision,
            NativeProgress.content_version == data.version).values(position=data.position,
                answers=data.answers, completion_pct=pct, revision=data.revision + 1,
                last_result=result, updated_at=datetime.utcnow())
        if session.exec(statement).rowcount != 1:
            session.rollback()
            raise HTTPException(409, "Progress changed. Reload the module.")
        sync_legacy(session, record.user_id, record.module_id, pct, data.position)

    auth_windows = {}
    auth_lock = Lock()

    def check_auth_identity(request, identity, limit=10, window=900):
        digest = hashlib.sha256(str(identity).strip().lower().encode()).hexdigest()
        key = (request.url.path, request.client.host if request.client else "unknown", digest)
        now = time.monotonic()
        with auth_lock:
            if len(auth_windows) >= 4096 and key not in auth_windows:
                auth_windows.pop(next(iter(auth_windows)))
            recent = auth_windows.setdefault(key, deque())
            while recent and recent[0] <= now - window:
                recent.popleft()
            if len(recent) >= limit:
                raise HTTPException(429, "Too many attempts. Try again later.", headers={"Retry-After": str(window)})
            recent.append(now)

    app.state.check_auth_identity = check_auth_identity

    @app.middleware("http")
    async def response_headers(request, call_next):
        limits = {"/api/native/login": (60, 900), "/api/native/password-reset/request": (10, 900),
                  "/api/native/password-reset/confirm": (30, 900)}
        if request.method == "POST" and request.url.path in limits:
            limit, window = limits[request.url.path]
            key = (request.url.path, request.client.host if request.client else "unknown")
            now = time.monotonic()
            with auth_lock:
                if len(auth_windows) >= 4096 and key not in auth_windows:
                    auth_windows.pop(next(iter(auth_windows)))
                recent = auth_windows.setdefault(key, deque())
                while recent and recent[0] <= now - window:
                    recent.popleft()
                if len(recent) >= limit:
                    from fastapi.responses import JSONResponse
                    return JSONResponse({"detail": "Too many attempts. Try again later."}, status_code=429,
                                        headers={"Retry-After": str(window), "Cache-Control": "no-store"})
                recent.append(now)
        response = await call_next(request)
        if request.url.path.startswith("/api/native"):
            response.headers["Cache-Control"] = "no-store"
            response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @app.get("/api/native/health")
    def health(session: Session = Depends(session_dependency)):
        try:
            session.exec(select(1)).one()
        except Exception:
            raise HTTPException(503, "Database unavailable") from None
        return {"status": "ok"}

    @app.get("/")
    def root_redirect():
        return RedirectResponse("/learn/")

    @app.post("/api/native/login", dependencies=[Depends(same_origin)])
    def login(data: LoginInput, response: Response, request: Request, session: Session = Depends(session_dependency)):
        check_auth_identity(request, data.email)
        user = session.exec(select(User).where(User.email == data.email.strip().lower())).first()
        valid = False
        if user and user.is_active:
            try:
                valid = bcrypt.checkpw(data.password.encode(), user.hashed_password.encode())
            except (ValueError, TypeError):
                pass
        if not valid:
            raise HTTPException(401, "Invalid email or password")
        from api.sso import password_login_allowed
        if not password_login_allowed(session, user):
            raise HTTPException(403, "Your organization signs in with Microsoft or Google")
        issue_session(session, user, response)
        return {"user": public_user(user)}

    def issue_session(session, user, response):
        """The signed session cookie of a successful sign-in (password or SSO)."""
        hours = get_org_config(session, user.organization_id).session_duration
        security = session.get(UserSecurity, user.id)
        token = jwt.encode({"sv": security.session_version if security else 0, "uid": user.id, "sub": user.email, "role": user.role, "lang": user.lang,
                            "exp": datetime.now(timezone.utc) + timedelta(hours=hours)},
                           secret_key, algorithm=TOKEN_ALGORITHM)
        response.delete_cookie("sensi_token", path="/")
        response.set_cookie(COOKIE_NAME, token, httponly=True, secure=app.state.secure_cookies,
                            samesite="lax", max_age=hours * 3600, path="/")
        user.last_login = datetime.utcnow()
        session.add(user)
        session.commit()

    app.state.issue_session = issue_session

    @app.get("/api/native/me")
    def me(user: User = Depends(current_user)):
        return {"user": public_user(user)}

    @app.post("/api/native/logout", status_code=204, dependencies=[Depends(same_origin)])
    def logout(request: Request, response: Response, session: Session = Depends(session_dependency)):
        token = request.cookies.get("sensi_token") or request.cookies.get(COOKIE_NAME)
        if token:
            try:
                payload = jwt.decode(token, secret_key, algorithms=[TOKEN_ALGORITHM], options={"require_exp": True})
                uid = payload.get("uid")
                if type(uid) is int and session.get(User, uid):
                    security = session.get(UserSecurity, uid) or UserSecurity(user_id=uid)
                    if payload.get("sv", 0) == security.session_version:
                        revoke_sessions(session, uid)
                        session.commit()
            except JWTError:
                pass
        response.delete_cookie(COOKIE_NAME, path="/")
        response.delete_cookie("sensi_token", path="/")

    @app.get("/api/native/modules")
    def modules(lang: LangCode | None = None,
                user: User = Depends(current_user), session: Session = Depends(session_dependency)):
        selected_lang = effective_lang(lang, user, session)
        rows = session.exec(select(Module, Course).join(Course, Course.id == Module.course_id)
                            .where(Course.status == "published", Module.content_type.in_(SUPPORTED_TYPES))
                            .order_by(Course.id, Module.order_index, Module.id)).all()
        accessible = [(module, course) for module, course in rows if can_access_course(session, user, course)]
        course_ids = list({course.id for _, course in accessible})
        module_ids = [module.id for module, _ in accessible]
        course_titles = bulk_field(session, "course", course_ids, "title", selected_lang)
        course_descriptions = bulk_field(session, "course", course_ids, "description", selected_lang)
        module_titles = bulk_field(session, "module", module_ids, "title", selected_lang)
        entries = []
        for module, course in accessible:
            hydrate_questions(session, module, user)
            translations = module_translations(session, module, selected_lang)
            try:
                _, marking, count = parse_content(module, selected_lang, translations)
            except (ValueError, TypeError, KeyError, AttributeError):
                continue
            record = ensure_progress(session, user, module)
            entries.append(module_summary(module, course, record, selected_lang, count, threshold(session, user.organization_id), marking,
                course_title=course_titles.get(course.id), course_description=course_descriptions.get(course.id),
                title=module_titles.get(module.id)))
        return {"modules": entries, "user": public_user(user)}

    @app.get("/api/native/modules/{module_id}")
    def module_detail(module_id: int, lang: LangCode | None = None,
                      user: User = Depends(current_user), session: Session = Depends(session_dependency)):
        selected_lang = effective_lang(lang, user, session)
        module, course, content, marking, count, translations = load_module(session, module_id, selected_lang, user)
        record = ensure_progress(session, user, module)
        course_title = bulk_field(session, "course", [course.id], "title", selected_lang).get(course.id)
        course_description = bulk_field(session, "course", [course.id], "description", selected_lang).get(course.id)
        detail = {**module_summary(module, course, record, selected_lang, count, threshold(session, user.organization_id), marking,
                      course_title=course_title, course_description=course_description,
                      title=translations.get("module", {}).get("title")),
                  "content": content}
        if module.content_type == "simulation":
            detail["simulation"] = simulation_view(simulation.Graph(simulation.load(module.article_fr)), record,
                                                   translations.get("blocks"))
        return detail

    @app.patch("/api/native/modules/{module_id}/progress", dependencies=[Depends(same_origin)])
    def save_progress(module_id: int, data: ProgressInput, lang: LangCode | None = None,
                      user: User = Depends(current_user), session: Session = Depends(session_dependency)):
        module, _, _, marking, count, _ = load_module(session, module_id, effective_lang(lang, user, session), user)
        not_simulation(module)
        record = prepare_write(data, session, user, module, marking, count)
        amount = (data.position + len(data.answers) / max(len(marking), 1)) / max(count, 1)
        pct = max(record.completion_pct, min(90, max(10, round(amount * 90))))
        atomic_progress(session, record, data, pct, None)
        session.commit()
        session.refresh(record)
        return {"progress": progress_response(record)}

    @app.post("/api/native/modules/{module_id}/check", dependencies=[Depends(same_origin)])
    def check_answer(module_id: int, data: CheckInput, lang: LangCode | None = None,
                     user: User = Depends(current_user), session: Session = Depends(session_dependency)):
        """Grades a single question immediately, for in-the-moment feedback UI. Includes this one
        question's own correct answer in the response (the same information final submission's
        result view already reveals unconditionally for every question) so the UI can show it
        after a wrong guess; never sees or affects the other questions' answers or the module's
        actual progress/submission record.
        """
        module, _, _, marking, _, _ = load_module(session, module_id, effective_lang(lang, user, session), user)
        not_simulation(module)
        if data.version != content_version(module):
            raise HTTPException(409, "Content changed. Reload the module.")
        rule = marking.get(data.question_id)
        if rule is None or rule.get("kind") == "ack":
            raise HTTPException(404, "Unknown question")
        try:
            validate_answers({data.question_id: data.answer}, marking)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        expected = rule["expected"]
        correct = sorted(data.answer) == sorted(expected) if isinstance(expected, list) else data.answer == expected
        return {"correct": correct, "explanation": rule.get("explanation", ""), "expected": expected}

    @app.post("/api/native/modules/{module_id}/submit", dependencies=[Depends(same_origin)])
    def submit(module_id: int, data: SubmitInput, lang: LangCode | None = None,
               user: User = Depends(current_user), session: Session = Depends(session_dependency)):
        module, _, _, marking, count, _ = load_module(session, module_id, effective_lang(lang, user, session), user)
        not_simulation(module)
        request_hash = hashlib.sha256(json.dumps({"version": data.version, "answers": data.answers,
            "position": data.position}, sort_keys=True).encode()).hexdigest()

        def replay():
            attempt = session.exec(select(NativeAttempt).where(NativeAttempt.user_id == user.id,
                NativeAttempt.module_id == module_id,
                NativeAttempt.idempotency_key == data.idempotency_key)).first()
            if attempt:
                if attempt.request_hash != request_hash:
                    raise HTTPException(409, "Idempotency key already used for different answers")
                if attempt.content_version != content_version(module):
                    raise HTTPException(409, "Content changed. Reload the module.")
                return attempt.response
            return None

        previous = replay()
        if previous is not None:
            return previous
        try:
            record = prepare_write(data, session, user, module, marking, count)
        except HTTPException as exc:
            if exc.status_code == 409:
                session.rollback()
                previous = replay()
                if previous is not None:
                    return previous
            raise
        if data.position != count - 1:
            raise HTTPException(422, "Reach the last step before submitting")
        try:
            validate_answers(data.answers, marking, complete=True)
        except ValueError as exc:
            raise HTTPException(422, str(exc)) from None
        result = grade(data.answers, marking, threshold(session, user.organization_id))
        attempt = NativeAttempt(user_id=user.id, module_id=module.id, content_version=data.version,
                                idempotency_key=data.idempotency_key, request_hash=request_hash)
        try:
            session.add(attempt)
            session.flush()
            result["attempt_id"] = attempt.id
            pct = 100 if result["passed"] else max(record.completion_pct, 90)
            atomic_progress(session, record, data, pct, result)
            session.add(QuizAttempt(user_id=user.id, module_id=module.id, score=result["score"],
                raw_score=result["raw_score"], max_score=result["max_score"], passed=result["passed"]))
            session.flush()
            session.refresh(record)
            payload = {"progress": progress_response(record), "result": result}
            attempt.response = payload
            session.add(attempt)
            session.flush()
            if result["passed"]:
                app.state.course_completed(session, user, module.course_id)
            session.commit()
            return payload
        except IntegrityError:
            session.rollback()
            previous = replay()
            if previous is not None:
                return previous
            raise HTTPException(409, "Concurrent update. Reload the module.") from None

    @app.post("/api/native/modules/{module_id}/simulation/act", dependencies=[Depends(same_origin)])
    def simulation_act(module_id: int, data: SimulationActInput, lang: LangCode | None = None,
                       user: User = Depends(current_user), session: Session = Depends(session_dependency)):
        """Plays one action of the current step. The server grades it, reveals its consequence and moves to
        the next node; reaching an end node records the attempt (score, passed or failed)."""
        module, _, graph, record, blocks = simulation_run(session, user, module_id, effective_lang(lang, user, session))
        if data.version != content_version(module):
            raise HTTPException(409, "Content changed. Reload the module.")
        if data.revision != record.revision:
            raise HTTPException(409, "Progress changed. Reload the module.")
        path = list((record.answers or {}).get("path", []))
        try:
            played, current = graph.replay(path)
        except ValueError:
            raise HTTPException(409, "Progress changed. Reload the module.") from None
        if current.kind == "end":
            raise HTTPException(409, "This simulation is finished. Restart it to play again.")
        if data.node_id != current.id:
            raise HTTPException(409, "Progress changed. Reload the module.")
        match = graph.actions.get(data.action_id)
        if match is None or match[0].id != current.id:
            raise HTTPException(422, "Unknown action for this step")
        path.append(data.action_id)
        played.append(match)
        following = graph.nodes[match[1].next_node_id]
        result = graph.result(played, following, threshold(session, user.organization_id)) if following.kind == "end" else None
        # Replaying never lowers a completion already reached (same rule as the courses).
        pct = max(record.completion_pct, graph.completion(played, following, result))
        if result is not None:
            attempt = NativeAttempt(user_id=user.id, module_id=module.id, content_version=data.version,
                idempotency_key=f"simulation-{record.revision}",
                request_hash=hashlib.sha256(json.dumps(path).encode()).hexdigest())
            session.add(attempt)
            session.add(QuizAttempt(user_id=user.id, module_id=module.id, score=result["score"],
                raw_score=result["raw_score"], max_score=result["max_score"], passed=result["passed"]))
            try:
                session.flush()
            except IntegrityError:
                session.rollback()
                raise HTTPException(409, "Progress changed. Reload the module.") from None
            result["attempt_id"] = attempt.id
        write_simulation(session, record, data, path, pct, result)
        session.flush()
        session.refresh(record)
        payload = {"progress": progress_response(record), "simulation": simulation_view(graph, record, blocks)}
        if result is not None:
            attempt.response = payload
            session.add(attempt)
        session.commit()
        return payload

    @app.post("/api/native/modules/{module_id}/simulation/restart", dependencies=[Depends(same_origin)])
    def simulation_restart(module_id: int, data: SimulationInput, lang: LangCode | None = None,
                           user: User = Depends(current_user), session: Session = Depends(session_dependency)):
        """Starts a new run from the first step; past attempts and the completion reached are kept."""
        module, _, graph, record, blocks = simulation_run(session, user, module_id, effective_lang(lang, user, session))
        if data.version != content_version(module):
            raise HTTPException(409, "Content changed. Reload the module.")
        if data.revision != record.revision:
            raise HTTPException(409, "Progress changed. Reload the module.")
        write_simulation(session, record, data, [], record.completion_pct, None)
        session.commit()
        session.refresh(record)
        return {"progress": progress_response(record), "simulation": simulation_view(graph, record, blocks)}

    register_platform(app, session_dependency, current_user, same_origin)
    register_media_progress(app, session_dependency, current_user, same_origin)
    if (ROOT / "api" / "assistance.py").is_file():
        from api.assistance import register_assistance
        register_assistance(app, session_dependency, current_user, same_origin)
    from api.integrations import register_integrations
    register_integrations(app, session_dependency, current_user, same_origin)
    from api.superadmin import register_superadmin
    register_superadmin(app, session_dependency, current_user, same_origin)
    from api.capsules import register_capsules
    register_capsules(app, session_dependency, current_user, same_origin)
    from api.sso import register_sso
    register_sso(app, session_dependency, current_user, same_origin)
    from api.phishing import register_phishing
    register_phishing(app, session_dependency, current_user, same_origin)

    # Public, unauthenticated: branding images only (logo, favicon), read by email clients that
    # cannot send cookies and often refuse inline base64 images — see api/mail.py.
    assets_dir = ROOT / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    dist = ROOT / "frontend" / "dist"
    if dist.is_dir():
        app.mount("/learn", StaticFiles(directory=dist, html=True), name="learn")

    return app


def app():
    """Uvicorn factory: uvicorn api.main:app --factory."""
    return create_app()
