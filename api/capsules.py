"""Awareness capsules: short read-only tips, security news and reminders, emailed and kept in the app.

The SUPERADMIN writes the shared library; each Organization ADMIN may write its own private capsules,
sends a capsule now (to everyone or some teams) or lets the weekly schedule pick the next one. Learners
read what their Organization received in "Le saviez-vous ?". The email is a dedicated HTML design with
the Waresens signature; people who chose not to receive emails still find every capsule in the app.
"""
import os
import re
from pathlib import Path
from datetime import datetime, timedelta
from typing import Literal, Optional
from zoneinfo import ZoneInfo

from fastapi import Depends, HTTPException
from pydantic import Field
from sqlmodel import Session, select

from api import email_template, mail
from api.email_template import SLOGAN, public_origin
from api.languages import normalize, ui_language
from api.messages import message
from api.platform import (Input, audit, author_organization_id, course_owner_ids, get_org_config, make_admin_guard,
                          make_author_guard, platform_organization_id)
from api.platform_models import Capsule, CapsuleDelivery, CapsuleSettings, EmailOutbox, Notification, utcnow
from models import Course, Organization, User

KINDS = ("tip", "news", "reminder")
# Never twice the same capsule to an Organization within this delay (a double click, two admins).
RESEND_DELAY = timedelta(hours=24)


class CapsuleInput(Input):
    kind: Literal["tip", "news", "reminder"] = "tip"
    title: str = Field(min_length=1, max_length=200)
    body: str = Field(min_length=1, max_length=6000)
    reflex: Optional[str] = Field(default=None, max_length=600)
    course_id: Optional[int] = None
    link_url: Optional[str] = Field(default=None, max_length=500, pattern=r"^https://\S+$")
    status: Literal["draft", "published"] = "draft"


class SendInput(Input):
    team_ids: Optional[list[int]] = Field(default=None, max_length=200)  # None or empty = the whole Organization


class SettingsInput(Input):
    enabled: bool
    weekday: int = Field(ge=0, le=6)
    hour: int = Field(ge=0, le=23)
    include_catalog: bool = True



def reading_minutes(capsule):
    words = len(re.findall(r"\w+", " ".join(filter(None, (capsule.title, capsule.body, capsule.reflex)))))
    return max(1, round(words / 200))


def tidy_text(text):
    """Model answers often put a list on one line ("…: - a. - b. Then…"): one item per line, blank lines
    around the list, the sentence glued to the last item moved to its own paragraph."""
    text = (text or "").replace("\r\n", "\n").strip()
    text = re.sub(r"(?<=[.:!?;»])[ \t]+[-•–][ \t]+(?=\S)", "\n- ", text)
    lines, out = text.split("\n"), []
    for index, line in enumerate(lines):
        stripped = line.strip()
        is_item = stripped.startswith(("- ", "• "))
        following = lines[index + 1].strip() if index + 1 < len(lines) else ""
        if is_item and not following.startswith(("- ", "• ")):
            # The last item of a list: a second sentence after it is the closing paragraph, not part of the item.
            split = re.match(r"^(.+?[.!?])\s+([A-ZÀ-ÖØ-Þ].+)$", stripped)
            if split:
                out += [split.group(1), "", split.group(2)]
                continue
        if is_item and out and out[-1].strip() and not out[-1].strip().startswith(("- ", "• ")):
            out.append("")
        if not is_item and stripped and out and out[-1].strip().startswith(("- ", "• ")):
            out.append("")
        out.append(stripped)
    return re.sub(r"\n{3,}", "\n\n", "\n".join(out)).strip()


ILLUSTRATIONS = Path(__file__).resolve().parents[1] / "assets" / "capsules"


def illustration_path(kind):
    """Public path of the fixed illustration of a capsule type (assets/capsules/<kind>.png or .jpg), if provided."""
    for extension in ("png", "jpg"):
        if (ILLUSTRATIONS / f"{kind}.{extension}").is_file():
            return f"/assets/capsules/{kind}.{extension}"
    return None


def course_url(course_id):
    return f"{public_origin()}/learn/#/courses/{course_id}"


def render_capsule_email(capsule, organization_name, lang="fr"):
    """(subject, text, html) of a capsule in the single Waresens email design. `capsule` is a Capsule or a
    CapsuleDelivery (same content fields)."""
    lang = normalize(lang) or "fr"
    t = lambda key, **values: message(lang, "capsule." + key, **values)  # noqa: E731
    kind = capsule.kind if capsule.kind in KINDS else "tip"
    action = (course_url(capsule.course_id), t("reviewCourse")) if capsule.course_id \
        else (capsule.link_url, t("learnMore")) if capsule.link_url else (None, None)
    subject = f'{t("kind." + kind)} · {capsule.title}'
    signature = t("signature", organization=organization_name)
    page = email_template.render(
        subject=subject, title=capsule.title, content=capsule.body, lang=lang,
        badge=f'{t("kind." + kind)} · {t("readTime", minutes=reading_minutes(capsule))}',
        tip=capsule.reflex, cta_label=action[1], cta_url=action[0], signature=signature, team=t("team"),
        image_url=public_origin() + illustration_path(kind) if illustration_path(kind) else None, image_alt=t("kind." + kind),
        footer=t("footer", organization=organization_name))
    lines = [capsule.title, "", capsule.body.strip().replace("**", "")]
    if capsule.reflex:
        lines += ["", t("reflex") + " : " + capsule.reflex.replace("**", "")]
    if action[0]:
        lines += ["", action[1] + " : " + action[0]]
    lines += ["", signature, SLOGAN]
    return subject, "\n".join(lines), page


def capsule_dto(capsule, organization_id=None):
    return {**capsule.model_dump(mode="json"), "minutes": reading_minutes(capsule), "image": illustration_path(capsule.kind),
            "shared": organization_id is not None and capsule.organization_id != organization_id}


def delivery_dto(row):
    return {**row.model_dump(mode="json", exclude={"body"}), "minutes": reading_minutes(row)}


def feed_item(row):
    return {"id": row.id, "kind": row.kind, "title": row.title, "body": row.body, "reflex": row.reflex,
            "course_id": row.course_id, "link_url": row.link_url, "sent_at": row.sent_at.isoformat(), "minutes": reading_minutes(row),
            "image": illustration_path(row.kind)}


def audience(session, organization_id, team_ids):
    """Active members of the Organization, or of the chosen teams."""
    query = select(User).where(User.organization_id == organization_id, User.is_active == True)  # noqa: E712
    if team_ids:
        query = query.where(User.team_id.in_(team_ids))
    return list(session.exec(query).all())


def wants_email(user, kind):
    frequency = user.email_notification_frequency or "all"
    return frequency == "all" or (frequency == "urgent_only" and kind == "news")


def deliver(session, capsule, organization_id, *, team_ids=None, sender=None, scheduled=False):
    """Copies the capsule into a delivery, notifies every recipient in the app and queues the emails."""
    recent = session.exec(select(CapsuleDelivery).where(CapsuleDelivery.organization_id == organization_id,
        CapsuleDelivery.capsule_id == capsule.id, CapsuleDelivery.sent_at > utcnow() - RESEND_DELAY)).first()
    if recent:
        raise HTTPException(409, "This capsule was already sent to your organization in the last 24 hours")
    people = audience(session, organization_id, team_ids)
    if not people:
        raise HTTPException(422, "No active member to send this capsule to")
    row = CapsuleDelivery(organization_id=organization_id, capsule_id=capsule.id, kind=capsule.kind, title=capsule.title,
                          body=capsule.body, reflex=capsule.reflex, course_id=capsule.course_id, link_url=capsule.link_url,
                          team_ids=team_ids or None, scheduled=scheduled, sent_by=sender.id if sender else None)
    session.add(row)
    session.flush()
    organization = get_org_config(session, organization_id).company_name or "Waresens"
    emails = 0
    for person in people:
        session.add(Notification(user_id=person.id, event_key=f"capsule:{row.id}", title=capsule.title,
                                 body=capsule.body.strip().split("\n")[0][:300], link="/learn/#/tips"))
        if wants_email(person, capsule.kind) and person.email:
            subject, text, page = render_capsule_email(row, organization, ui_language(person))
            mail.queue_and_send(session, user_id=person.id, event_key=f"capsule:{row.id}:{person.id}", recipient=person.email,
                                subject=subject, body=text, lang=ui_language(person), html_body=page)
            emails += 1
    row.recipients, row.emails = len(people), emails
    session.add(row)
    audit(session, sender, "admin.capsule.send", "capsule", capsule.id,
          {"recipients": len(people), "emails": emails, "scheduled": scheduled}, organization_id=organization_id)
    return row


def flush_outbox(session, organization_id):
    """Sends the Organization's pending emails now when a provider is configured (else they stay queued)."""
    if not mail.provider_enabled():
        return
    rows = session.exec(select(EmailOutbox).join(User, User.id == EmailOutbox.user_id)
        .where(EmailOutbox.status.in_(["pending", "failed"]), User.organization_id == organization_id)
        .order_by(EmailOutbox.created_at).limit(500)).all()
    try:
        mail.dispatch(rows)
    except RuntimeError:
        return  # left pending: the hourly maintenance retries
    for row in rows:
        session.add(row)


def local_now():
    return datetime.now(ZoneInfo(os.environ.get("SENSI_TIMEZONE", "Europe/Paris")))


def next_scheduled_capsule(session, organization_id, include_catalog):
    """The oldest published capsule this Organization never received: its own first, then the library's."""
    sent = set(session.exec(select(CapsuleDelivery.capsule_id).where(CapsuleDelivery.organization_id == organization_id)).all())
    owners = [organization_id] + ([platform_organization_id(session)] if include_catalog else [])
    for owner in owners:
        for capsule in session.exec(select(Capsule).where(Capsule.organization_id == owner, Capsule.status == "published")
                                    .order_by(Capsule.created_at, Capsule.id)).all():
            if capsule.id not in sent:
                return capsule
    return None


def run_schedule(session, now=None):
    """Hourly: each Organization whose weekly slot has come (and that received nothing scheduled in the last
    six days) gets its next capsule. Returns the number of capsules sent."""
    now = now or local_now()
    sent = 0
    for settings in session.exec(select(CapsuleSettings).where(CapsuleSettings.enabled == True)).all():  # noqa: E712
        organization = session.get(Organization, settings.organization_id)
        if not organization or not organization.is_active or now.weekday() != settings.weekday or now.hour < settings.hour:
            continue
        last = session.exec(select(CapsuleDelivery).where(CapsuleDelivery.organization_id == organization.id,
            CapsuleDelivery.scheduled == True).order_by(CapsuleDelivery.sent_at.desc())).first()  # noqa: E712
        if last and last.sent_at > utcnow() - timedelta(days=6):
            continue
        capsule = next_scheduled_capsule(session, organization.id, settings.include_catalog)
        if not capsule:
            continue
        try:
            deliver(session, capsule, organization.id, scheduled=True)
        except HTTPException:
            continue
        session.commit()
        flush_outbox(session, organization.id)
        session.commit()
        sent += 1
    return sent


def register_capsules(app, session_dependency, current_user, same_origin):
    SessionDep = Depends(session_dependency)
    AuthorDep = Depends(make_author_guard(current_user))
    AdminDep = Depends(make_admin_guard(current_user))
    UserDep = Depends(current_user)
    writes = [Depends(same_origin)]
    base = "/api/native"

    def owned(session, user, capsule_id):
        capsule = session.get(Capsule, capsule_id)
        if not capsule or capsule.organization_id != author_organization_id(session, user):
            raise HTTPException(404, "Record not found")
        return capsule

    def readable(session, user, capsule_id):
        """An admin may send its own capsules or the library's published ones."""
        capsule = session.get(Capsule, capsule_id)
        if not capsule or capsule.organization_id not in course_owner_ids(session, user.organization_id) \
                or (capsule.organization_id != user.organization_id and capsule.status != "published"):
            raise HTTPException(404, "Record not found")
        return capsule

    def check_course(session, user, course_id):
        if course_id is None:
            return
        course = session.get(Course, course_id)
        owners = course_owner_ids(session, None if user.role == "superadmin" else user.organization_id)
        if not course or course.organization_id not in owners:
            raise HTTPException(422, "Choose a course of the catalogue or of your organization")

    def organization_name(session, user):
        return "Waresens" if user.role == "superadmin" else (get_org_config(session, user.organization_id).company_name or "Waresens")

    @app.get(base + "/studio/capsules")
    def list_capsules(user=AuthorDep, session: Session = SessionDep):
        org_id = author_organization_id(session, user)
        rows = session.exec(select(Capsule).where(Capsule.organization_id == org_id).order_by(Capsule.created_at.desc())).all()
        return {"capsules": [capsule_dto(row, org_id) for row in rows]}

    @app.get(base + "/studio/capsules/library")
    def shared_library(user=AuthorDep, session: Session = SessionDep):
        rows = session.exec(select(Capsule).where(Capsule.organization_id == platform_organization_id(session),
                                                  Capsule.status == "published").order_by(Capsule.created_at.desc())).all()
        return {"capsules": [capsule_dto(row) for row in rows]}

    @app.post(base + "/studio/capsules", dependencies=writes)
    def create_capsule(data: CapsuleInput, user=AuthorDep, session: Session = SessionDep):
        org_id = author_organization_id(session, user)
        check_course(session, user, data.course_id)
        capsule = Capsule(**data.model_dump(), organization_id=org_id, created_by=user.id)
        session.add(capsule)
        session.flush()
        audit(session, user, "admin.capsule.create", "capsule", capsule.id, organization_id=None if user.role == "superadmin" else org_id)
        session.commit()
        return {"capsule": capsule_dto(capsule, org_id)}

    @app.patch(base + "/studio/capsules/{capsule_id}", dependencies=writes)
    def update_capsule(capsule_id: int, data: CapsuleInput, user=AuthorDep, session: Session = SessionDep):
        capsule = owned(session, user, capsule_id)
        check_course(session, user, data.course_id)
        for key, value in data.model_dump().items():
            setattr(capsule, key, value)
        capsule.updated_at = utcnow()
        session.add(capsule)
        audit(session, user, "admin.capsule.update", "capsule", capsule.id)
        session.commit()
        return {"capsule": capsule_dto(capsule, capsule.organization_id)}

    @app.delete(base + "/studio/capsules/{capsule_id}", dependencies=writes)
    def delete_capsule(capsule_id: int, user=AuthorDep, session: Session = SessionDep):
        capsule = owned(session, user, capsule_id)
        session.delete(capsule)  # deliveries keep their own copy of the content
        audit(session, user, "admin.capsule.delete", "capsule", capsule_id)
        session.commit()
        return {"ok": True}

    @app.post(base + "/studio/capsules/preview", dependencies=writes)
    def preview_draft(data: CapsuleInput, user=AuthorDep, session: Session = SessionDep):
        """The email exactly as it will be sent, for a capsule being written (nothing is saved)."""
        subject, _, page = render_capsule_email(Capsule(**data.model_dump(), organization_id=0),
                                                organization_name(session, user), ui_language(user))
        return {"subject": subject, "html": page}

    @app.get(base + "/studio/capsules/{capsule_id}/preview")
    def preview_capsule(capsule_id: int, user=AuthorDep, session: Session = SessionDep):
        capsule = session.get(Capsule, capsule_id)
        if not capsule or (capsule.organization_id != author_organization_id(session, user)
                           and not (capsule.organization_id == platform_organization_id(session) and capsule.status == "published")):
            raise HTTPException(404, "Record not found")
        subject, _, page = render_capsule_email(capsule, organization_name(session, user), ui_language(user))
        return {"subject": subject, "html": page}

    @app.post(base + "/admin/capsules/{capsule_id}/send", dependencies=writes)
    def send_capsule(capsule_id: int, data: SendInput, user=AdminDep, session: Session = SessionDep):
        capsule = readable(session, user, capsule_id)
        if capsule.status != "published":
            raise HTTPException(422, "Publish the capsule before sending it")
        team_ids = sorted(set(data.team_ids or []))
        if team_ids:
            from models import Team
            known = set(session.exec(select(Team.id).where(Team.id.in_(team_ids), Team.organization_id == user.organization_id)).all())
            if known != set(team_ids):
                raise HTTPException(404, "Record not found")
        row = deliver(session, capsule, user.organization_id, team_ids=team_ids, sender=user)
        session.commit()
        flush_outbox(session, user.organization_id)
        session.commit()
        return {"delivery": delivery_dto(row), "email_enabled": bool(mail.provider_enabled())}

    @app.get(base + "/admin/capsules/deliveries")
    def deliveries(user=AdminDep, session: Session = SessionDep):
        rows = session.exec(select(CapsuleDelivery).where(CapsuleDelivery.organization_id == user.organization_id)
                            .order_by(CapsuleDelivery.sent_at.desc()).limit(100)).all()
        return {"deliveries": [delivery_dto(row) for row in rows]}

    @app.get(base + "/admin/capsules/settings")
    def get_settings(user=AdminDep, session: Session = SessionDep):
        settings = session.get(CapsuleSettings, user.organization_id) or CapsuleSettings(organization_id=user.organization_id)
        upcoming = next_scheduled_capsule(session, user.organization_id, settings.include_catalog)
        return {"settings": settings.model_dump(mode="json"), "next": capsule_dto(upcoming) if upcoming else None,
                "timezone": os.environ.get("SENSI_TIMEZONE", "Europe/Paris")}

    @app.put(base + "/admin/capsules/settings", dependencies=writes)
    def put_settings(data: SettingsInput, user=AdminDep, session: Session = SessionDep):
        settings = session.get(CapsuleSettings, user.organization_id) or CapsuleSettings(organization_id=user.organization_id)
        for key, value in data.model_dump().items():
            setattr(settings, key, value)
        settings.updated_at = utcnow()
        session.add(settings)
        audit(session, user, "admin.capsule.schedule", "capsule_settings", None, data.model_dump())
        session.commit()
        return {"settings": settings.model_dump(mode="json")}

    @app.get(base + "/capsules")
    def my_capsules(user=UserDep, session: Session = SessionDep):
        """Every capsule the user's Organization received for them, newest first (in the app, whatever their
        email preference)."""
        if not user.organization_id:
            return {"capsules": []}
        rows = session.exec(select(CapsuleDelivery).where(CapsuleDelivery.organization_id == user.organization_id)
                            .order_by(CapsuleDelivery.sent_at.desc()).limit(200)).all()
        mine = [row for row in rows if not row.team_ids or user.team_id in row.team_ids or user.role == "admin"]
        return {"capsules": [feed_item(row) for row in mine[:60]]}

    hooks = getattr(app.state, "maintenance_hooks", None)
    if hooks is not None:
        hooks.append(run_schedule)
