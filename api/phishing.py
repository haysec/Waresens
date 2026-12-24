"""Phishing simulations: campaigns of realistic emails sent through a dedicated mail server, a personal link per
person, tracking of what they did, and an immediate teachable moment.

- Templates: the SUPERADMIN's shared library plus each Organization's own; domains bought for simulations are
  managed by the SUPERADMIN.
- Campaigns: an Organization ADMIN picks a template, a domain, the audience and a sending window; emails are
  spread over that window and sent every minute through SENSI_PHISHING_SMTP_* (never the platform's mail).
- Tracking, served on the simulation domain: /s/<token> (link), /s/<token>/o.gif (open), the page's own
  script confirms a human click (link scanners rarely run it), and the fake sign-in form never sends what is
  typed: only the fact that it was submitted is recorded.
- Teachable moment: /s/<token>/learn shows the clues; a review course is assigned when the campaign has one.
"""
import hashlib
import hmac
import html
import json
import logging
import os
import random
import re
import secrets
import smtplib
import ssl
from datetime import date, datetime, timedelta, timezone
from email.message import EmailMessage
from email.utils import formataddr, make_msgid
from types import SimpleNamespace
from pathlib import Path
from typing import Literal, Optional

from fastapi import Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, RedirectResponse, Response
from pydantic import Field
from sqlmodel import Session, select

from api.languages import normalize, ui_language
from api.messages import direction, message
from api.platform import (Input, audit, author_organization_id, course_owner_ids, get_org_config, make_admin_guard,
                          make_author_guard, make_superadmin_guard, platform_organization_id)
from api.platform_models import (CourseException, Notification, PhishingCampaign, PhishingDomain, PhishingTarget,
                                 PhishingTemplate, utcnow)
from models import Course, Team, User

log = logging.getLogger("waresens.phishing")
CATEGORIES = ("delivery", "invoice", "account", "share", "hr", "other")
DEFAULT_TEMPLATES = Path(__file__).resolve().parents[1] / "content" / "phishing_templates.json"
REMEDIATION_DAYS = 14
BATCH = 200
PIXEL = bytes.fromhex("47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b")
_TOKEN = re.compile(r"^[a-f0-9]{32}$")
_DOMAIN = re.compile(r"^(?=.{3,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$")


class DomainInput(Input):
    domain: str = Field(min_length=3, max_length=253)
    is_active: bool = True


class TemplateInput(Input):
    name: str = Field(min_length=1, max_length=150)
    category: Literal["delivery", "invoice", "account", "share", "hr", "other"] = "other"
    difficulty: int = Field(default=1, ge=1, le=3)
    sender_name: str = Field(min_length=1, max_length=120)
    sender_local: str = Field(min_length=1, max_length=64, pattern=r"^[a-zA-Z0-9._+-]+$")
    subject: str = Field(min_length=1, max_length=200)
    body_html: str = Field(min_length=1, max_length=60000)
    landing: Literal["click", "credentials"] = "click"
    landing_title: Optional[str] = Field(default=None, max_length=120)
    clues: list[str] = Field(default_factory=list, max_length=12)
    status: Literal["draft", "published"] = "draft"


class TestSendInput(Input):
    template_id: int
    domain_id: int
    remediation_course_id: Optional[int] = None


class CampaignInput(Input):
    name: str = Field(min_length=1, max_length=150)
    template_id: int
    domain_id: int
    team_ids: Optional[list[int]] = Field(default=None, max_length=200)
    starts_at: datetime
    spread_hours: int = Field(default=0, ge=0, le=336)
    remediation_course_id: Optional[int] = None
    acknowledged: bool = False  # the people concerned were informed (charter, works council)


def smtp_configured():
    return bool(os.environ.get("SENSI_PHISHING_SMTP_HOST", "").strip())


def link_base(domain):
    return f"{os.environ.get('SENSI_PHISHING_LINK_SCHEME', 'https')}://{domain}"


def public_origin():
    return os.environ.get("SENSI_PUBLIC_URL", "http://localhost:8001").rstrip("/")


def clean_html(source):
    """Template HTML is written by authors; scripts, event handlers and javascript: links are removed anyway."""
    source = re.sub(r"<\s*(script|iframe|object|embed|form)\b.*?<\s*/\s*\1\s*>", "", source, flags=re.I | re.S)
    source = re.sub(r"<\s*(script|iframe|object|embed|form|meta|base)\b[^>]*>", "", source, flags=re.I)
    source = re.sub(r"\s+on[a-z]+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", "", source, flags=re.I)
    return re.sub(r"(href|src)\s*=\s*([\"'])\s*javascript:[^\"']*\2", r'\1="#"', source, flags=re.I)


def personalize(source, user, company, link, escape=True):
    first = (user.name or "").split(" ")[0]
    values = {"first_name": first, "name": user.name or "", "email": user.email or "", "company": company,
              "link": link, "date": date.today().strftime("%d/%m/%Y")}
    return re.sub(r"\{\{\s*(\w+)\s*\}\}", lambda m: (html.escape(values[m.group(1)]) if escape else values[m.group(1)])
                  if m.group(1) in values else m.group(0), source)


def build_email(source, user, company, domain, token):
    """(subject, html, text) for one person: placeholders filled, personal link, open pixel."""
    link = f"{link_base(domain)}/s/{token}"
    body = personalize(clean_html(source.body_html), user, company, link)
    body += f'<img src="{link}/o.gif" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">'
    text = re.sub(r"<[^>]+>", " ", re.sub(r"<(br|/p|/div|/tr|/h\d)\s*/?>", "\n", body, flags=re.I))
    text = re.sub(r"[ \t]+", " ", html.unescape(text)).strip()
    return personalize(source.subject, user, company, link, escape=False), body, text


def deliver(message):
    """Sends through the simulation mail server (own Postfix or an external SMTP), never the platform's provider."""
    host = os.environ["SENSI_PHISHING_SMTP_HOST"]
    port = int(os.environ.get("SENSI_PHISHING_SMTP_PORT", "25"))
    context = ssl.create_default_context()  # verifies the server's certificate
    # Implicit TLS (usually port 465) for providers that do not offer STARTTLS.
    ssl_setting = os.environ.get("SENSI_PHISHING_SMTP_SSL", "").strip().lower()  # empty means automatic
    implicit = ssl_setting == "true" or (not ssl_setting and port == 465)
    connection = smtplib.SMTP_SSL(host, port, timeout=20, context=context) if implicit else smtplib.SMTP(host, port, timeout=20)
    with connection as smtp:
        if not implicit and os.environ.get("SENSI_PHISHING_SMTP_TLS", "false").lower() == "true":
            smtp.starttls(context=context)
        if os.environ.get("SENSI_PHISHING_SMTP_USER"):
            smtp.login(os.environ["SENSI_PHISHING_SMTP_USER"], os.environ.get("SENSI_PHISHING_SMTP_PASSWORD", ""))
        smtp.send_message(message)


def compose(source, user, company, domain, token, subject_prefix=""):  # gitleaks:allow -- subject prefix, not a secret
    """The simulation email for one person, ready for deliver()."""
    subject, body, text = build_email(source, user, company, domain, token)
    mail = EmailMessage()
    mail["From"] = formataddr((source.sender_name, f"{source.sender_local}@{domain}"))
    mail["To"], mail["Subject"] = user.email, subject_prefix + subject
    mail["Message-ID"] = make_msgid(domain=domain)
    header = os.environ.get("SENSI_PHISHING_HEADER", "")  # optional "Name: value" for client allow-list rules
    if ":" in header:
        mail[header.split(":", 1)[0].strip()] = header.split(":", 1)[1].strip()
    mail.set_content(text)
    mail.add_alternative(f"<!doctype html><html><body>{body}</body></html>", subtype="html")
    return mail


def test_token(secret, template_id, organization_id, course_id=0):
    """A test email's link: 32 hex characters like a real token, but signed instead of stored, so the pages work
    for the admin who checks the rendering and nothing is ever recorded. Layout: 8 signature + 8 template +
    8 organization + 8 course."""
    payload = f"{template_id:08x}{organization_id:08x}{course_id:08x}"
    return hmac.new(secret.encode(), b"phishing-test:" + payload.encode(), hashlib.sha256).hexdigest()[:8] + payload


def read_test_token(secret, token):
    if not _TOKEN.match(token or ""):
        return None
    payload = token[8:]
    expected = hmac.new(secret.encode(), b"phishing-test:" + payload.encode(), hashlib.sha256).hexdigest()[:8]
    if not hmac.compare_digest(expected, token[:8]):
        return None
    return int(payload[:8], 16), int(payload[8:16], 16), int(payload[16:], 16)


def dispatch_due(session, now=None):
    """Sends the simulation emails whose time has come (called every minute). Returns how many were sent."""
    now = now or utcnow()
    rows = session.exec(select(PhishingTarget, PhishingCampaign).join(PhishingCampaign, PhishingCampaign.id == PhishingTarget.campaign_id)
                        .where(PhishingTarget.sent_at == None, PhishingTarget.send_error == None, PhishingTarget.send_at <= now,  # noqa: E711
                               PhishingCampaign.status.in_(["scheduled", "running"])).order_by(PhishingTarget.send_at).limit(BATCH)).all()
    if not rows or not smtp_configured():
        return 0
    sent, companies, touched = 0, {}, set()
    for target, campaign in rows:
        user = session.get(User, target.user_id)
        if not user or not user.is_active or not user.email:
            target.send_error = "Recipient unavailable"
        else:
            company = companies.setdefault(campaign.organization_id, get_org_config(session, campaign.organization_id).company_name or "")
            mail = compose(campaign, user, company, campaign.domain, target.token)
            try:
                deliver(mail)
                target.sent_at = utcnow()
                sent += 1
            except Exception as exc:  # one refused address never stops the batch
                target.send_error = str(exc)[:300] or "Delivery failed"
                log.warning("Phishing simulation email to user %s failed: %s", user.id, exc)
        session.add(target)
        touched.add(campaign.id)
    for campaign_id in touched:
        campaign = session.get(PhishingCampaign, campaign_id)
        remaining = session.exec(select(PhishingTarget.id).where(PhishingTarget.campaign_id == campaign_id,
                                 PhishingTarget.sent_at == None, PhishingTarget.send_error == None)).first()  # noqa: E711
        campaign.status = "running" if remaining else "sent"
        session.add(campaign)
    session.commit()
    return sent


def remediate(session, target, campaign):
    """Assigns the campaign's review course once to someone who clicked or submitted the form."""
    if target.remediated or not campaign.remediation_course_id:
        return
    target.remediated = True
    exists = session.exec(select(CourseException).where(CourseException.user_id == target.user_id,
        CourseException.course_id == campaign.remediation_course_id, CourseException.mode == "include")).first()
    if not exists:
        session.add(CourseException(user_id=target.user_id, course_id=campaign.remediation_course_id, mode="include",
                                    is_mandatory=True, deadline=date.today() + timedelta(days=REMEDIATION_DAYS),
                                    created_by=campaign.created_by))
        course = session.get(Course, campaign.remediation_course_id)
        user = session.get(User, target.user_id)
        lang = ui_language(user) if user else "fr"
        session.add(Notification(user_id=target.user_id, event_key=f"phishing:{campaign.id}:remediation",
                                 title=message(lang, "phishing.remediationTitle"),
                                 body=message(lang, "phishing.remediationBody", course=course.title if course else ""),
                                 link=f"/learn/#/courses/{campaign.remediation_course_id}"))


def target_dto(target, user, teams):
    return {"user_id": target.user_id, "name": user.name if user else "", "email": user.email if user else "",
            "team": teams.get(user.team_id) if user else None, "send_at": target.send_at, "sent_at": target.sent_at,
            "send_error": target.send_error, "opened_at": target.opened_at, "clicked_at": target.clicked_at,
            "submitted_at": target.submitted_at}


def stats(targets):
    sent = [t for t in targets if t.sent_at]
    count = lambda field: sum(1 for t in sent if getattr(t, field))  # noqa: E731
    rate = lambda value: round(value / len(sent) * 100, 1) if sent else None  # noqa: E731
    opened, clicked, submitted = count("opened_at"), count("clicked_at"), count("submitted_at")
    return {"targets": len(targets), "sent": len(sent), "failed": sum(1 for t in targets if t.send_error),
            "opened": opened, "clicked": clicked, "submitted": submitted,
            "open_rate": rate(opened), "click_rate": rate(clicked), "submit_rate": rate(submitted)}


def campaign_dto(session, campaign, detailed=False):
    targets = session.exec(select(PhishingTarget).where(PhishingTarget.campaign_id == campaign.id)).all()
    dto = {**campaign.model_dump(mode="json", exclude={"body_html"}), "stats": stats(targets)}
    if detailed:
        users = {u.id: u for u in session.exec(select(User).where(User.id.in_([t.user_id for t in targets] or [-1]))).all()}
        teams = {t.id: t.name for t in session.exec(select(Team).where(Team.organization_id == campaign.organization_id)).all()}
        dto["body_html"] = campaign.body_html
        dto["people"] = [target_dto(t, users.get(t.user_id), teams) for t in sorted(targets, key=lambda t: t.send_at)]
        by_team = {}
        for target in targets:
            user = users.get(target.user_id)
            by_team.setdefault(teams.get(user.team_id) if user and user.team_id else None, []).append(target)
        dto["teams"] = [{"team": name, **stats(rows)} for name, rows in sorted(by_team.items(), key=lambda item: item[0] or "~")]
    return dto


# --- Pages served on the simulation domain -------------------------------------------------------------

_PAGE_CSS = ("*{box-sizing:border-box}body{margin:0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;"
             "background:#EEF2F8;color:#0A1630}.wrap{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px}"
             ".card{width:100%;max-width:440px;background:#fff;border:1px solid #DCE3EE;border-radius:16px;padding:32px}"
             "h1{font-size:20px;margin:0 0 6px}p{color:#3A4A63;line-height:1.6}label{display:block;font-size:13px;font-weight:600;margin:16px 0 6px}"
             "input{width:100%;height:44px;border:1px solid #CBD5E1;border-radius:10px;padding:0 12px;font:inherit}"
             "button{width:100%;height:46px;margin-top:22px;border:0;border-radius:10px;background:#2563EB;color:#fff;font:inherit;font-weight:600;cursor:pointer}"
             ".muted{font-size:12.5px;color:#7A879C}")


def page(lang, title, body, status=200):
    return HTMLResponse(f'<!doctype html><html lang="{html.escape(lang)}" dir="{direction(lang)}"><head><meta charset="utf-8">'
                        f'<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow">'
                        f'<title>{html.escape(title)}</title><style>{_PAGE_CSS}</style></head><body>{body}</body></html>',
                        status_code=status, headers={"X-Robots-Tag": "noindex, nofollow", "Cache-Control": "no-store",
                                                     "Referrer-Policy": "no-referrer"})


def landing_page(campaign, token, lang, company):
    t = lambda key, **v: message(lang, "phishing." + key, **v)  # noqa: E731
    learn = f"/s/{token}/learn"
    beacon = (f"<script>fetch('/s/{token}/c',{{method:'POST',keepalive:true}}).finally(function(){{"
              f"{'' if campaign.landing == 'credentials' else f'location.replace({json.dumps(learn)})'}}});</script>")
    if campaign.landing != "credentials":
        return page(lang, t("loading"), f'<div class="wrap"><div class="card"><p>{html.escape(t("loading"))}</p>'
                    f'<noscript><a href="{learn}?n=1">{html.escape(t("continue"))}</a></noscript></div></div>{beacon}')
    title = campaign.landing_title or t("signInTitle", company=company or "")
    # The fields have no name: the browser never sends what is typed, with or without the script.
    form = (f'<form method="post" action="/s/{token}/submit" onsubmit="event.preventDefault();fetch(\'/s/{token}/submit\','
            f'{{method:\'POST\'}}).finally(function(){{location.replace({html.escape(json.dumps(learn))})}})">'
            f'<label for="u">{html.escape(t("email"))}</label><input id="u" type="email" autocomplete="off">'
            f'<label for="p">{html.escape(t("password"))}</label><input id="p" type="password" autocomplete="off">'
            f'<button type="submit">{html.escape(t("signIn"))}</button></form>')
    return page(lang, title, f'<div class="wrap"><div class="card"><h1>{html.escape(title)}</h1>'
                f'<p class="muted">{html.escape(t("signInHint"))}</p>{form}</div></div>{beacon}')


def learn_page(campaign, lang, submitted):
    t = lambda key, **v: message(lang, "phishing." + key, **v)  # noqa: E731
    clues = "".join(f'<li style="margin:0 0 10px">{html.escape(clue)}</li>' for clue in (campaign.clues or []))
    course = ""
    if campaign.remediation_course_id:
        course = (f'<p>{html.escape(t("courseAssigned"))}</p><p><a href="{public_origin()}/learn/#/courses/{campaign.remediation_course_id}" '
                  f'style="display:inline-block;padding:12px 22px;border-radius:10px;background:#2563EB;color:#fff;text-decoration:none;font-weight:600">'
                  f'{html.escape(t("openCourse"))} &rarr;</a></p>')
    body = (f'<div class="wrap"><div class="card" style="max-width:600px">'
            f'<p style="margin:0 0 8px;color:#2F5BEA;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase">Waresens</p>'
            f'<h1 style="font-size:24px">{html.escape(t("learnTitle"))}</h1>'
            f'<p>{html.escape(t("learnSubmitted") if submitted else t("learnClicked"))}</p>'
            + (f'<h2 style="font-size:16px;margin:24px 0 10px">{html.escape(t("cluesTitle"))}</h2><ul style="padding-left:20px;color:#3A4A63;line-height:1.6">{clues}</ul>' if clues else "")
            + f'<div style="background:#F4FBF7;border:1px solid #D2EEDD;border-radius:12px;padding:14px 16px;margin:18px 0">'
              f'<strong style="color:#15803D;font-size:12px;letter-spacing:.08em;text-transform:uppercase">{html.escape(t("reflexTitle"))}</strong>'
              f'<p style="margin:6px 0 0;color:#1E3A2C">{html.escape(t("reflex"))}</p></div>'
            + course + f'<p class="muted" style="margin-top:22px">Be Aware. Be Waresens.</p></div></div>')
    return page(lang, t("learnTitle"), body)


def register_phishing(app, session_dependency, current_user, same_origin):
    SessionDep = Depends(session_dependency)
    AuthorDep = Depends(make_author_guard(current_user))
    AdminDep = Depends(make_admin_guard(current_user))
    SuperadminDep = Depends(make_superadmin_guard(current_user))
    writes = [Depends(same_origin)]
    base = "/api/native"

    # --- Simulation domains (SUPERADMIN) ---
    @app.get(base + "/superadmin/phishing/domains")
    def list_domains(user=SuperadminDep, session: Session = SessionDep):
        return {"domains": [d.model_dump(mode="json") for d in session.exec(select(PhishingDomain).order_by(PhishingDomain.domain)).all()]}

    @app.post(base + "/superadmin/phishing/domains", dependencies=writes)
    def add_domain(data: DomainInput, user=SuperadminDep, session: Session = SessionDep):
        domain = data.domain.strip().lower().rstrip(".")
        if not _DOMAIN.match(domain):
            raise HTTPException(422, "Enter a domain such as delivery-tracking.com")
        if session.exec(select(PhishingDomain).where(PhishingDomain.domain == domain)).first():
            raise HTTPException(409, "This domain is already listed")
        row = PhishingDomain(domain=domain, is_active=data.is_active)
        session.add(row)
        audit(session, user, "superadmin.phishing.domain", "phishing_domain", None, {"domain": domain})
        session.commit()
        return {"domain": row.model_dump(mode="json")}

    @app.patch(base + "/superadmin/phishing/domains/{domain_id}", dependencies=writes)
    def toggle_domain(domain_id: int, data: DomainInput, user=SuperadminDep, session: Session = SessionDep):
        row = session.get(PhishingDomain, domain_id)
        if not row:
            raise HTTPException(404, "Record not found")
        row.is_active = data.is_active
        session.add(row)
        session.commit()
        return {"domain": row.model_dump(mode="json")}

    @app.get(base + "/admin/phishing/domains")
    def active_domains(user=AdminDep, session: Session = SessionDep):
        return {"domains": [{"id": d.id, "domain": d.domain} for d in session.exec(
            select(PhishingDomain).where(PhishingDomain.is_active == True).order_by(PhishingDomain.domain)).all()],  # noqa: E712
            "sender_configured": smtp_configured()}

    # --- Templates (library and Organization's own) ---
    def owned_template(session, user, template_id):
        row = session.get(PhishingTemplate, template_id)
        if not row or row.organization_id != author_organization_id(session, user):
            raise HTTPException(404, "Record not found")
        return row

    def usable_template(session, user, template_id):
        row = session.get(PhishingTemplate, template_id)
        if not row or row.organization_id not in course_owner_ids(session, user.organization_id) \
                or (row.organization_id != user.organization_id and row.status != "published"):
            raise HTTPException(404, "Record not found")
        return row

    def template_dto(row, organization_id=None):
        return {**row.model_dump(mode="json"), "shared": organization_id is not None and row.organization_id != organization_id}

    @app.get(base + "/studio/phishing/templates")
    def list_templates(user=AuthorDep, session: Session = SessionDep):
        org_id = author_organization_id(session, user)
        return {"templates": [template_dto(r, org_id) for r in session.exec(select(PhishingTemplate)
                .where(PhishingTemplate.organization_id == org_id).order_by(PhishingTemplate.name)).all()]}

    @app.get(base + "/studio/phishing/templates/library")
    def template_library(user=AuthorDep, session: Session = SessionDep):
        return {"templates": [template_dto(r) for r in session.exec(select(PhishingTemplate).where(
            PhishingTemplate.organization_id == platform_organization_id(session), PhishingTemplate.status == "published")
            .order_by(PhishingTemplate.difficulty, PhishingTemplate.name)).all()]}

    @app.post(base + "/studio/phishing/templates", dependencies=writes)
    def create_template(data: TemplateInput, user=AuthorDep, session: Session = SessionDep):
        row = PhishingTemplate(**data.model_dump(), organization_id=author_organization_id(session, user), created_by=user.id)
        row.body_html, row.clues = clean_html(row.body_html), [c.strip() for c in data.clues if c.strip()]
        session.add(row)
        session.flush()
        audit(session, user, "admin.phishing.template.create", "phishing_template", row.id)
        session.commit()
        return {"template": template_dto(row, row.organization_id)}

    @app.patch(base + "/studio/phishing/templates/{template_id}", dependencies=writes)
    def update_template(template_id: int, data: TemplateInput, user=AuthorDep, session: Session = SessionDep):
        row = owned_template(session, user, template_id)
        for key, value in data.model_dump().items():
            setattr(row, key, value)
        row.body_html, row.clues, row.updated_at = clean_html(row.body_html), [c.strip() for c in data.clues if c.strip()], utcnow()
        session.add(row)
        audit(session, user, "admin.phishing.template.update", "phishing_template", row.id)
        session.commit()
        return {"template": template_dto(row, row.organization_id)}

    @app.delete(base + "/studio/phishing/templates/{template_id}", dependencies=writes)
    def delete_template(template_id: int, user=AuthorDep, session: Session = SessionDep):
        row = owned_template(session, user, template_id)
        session.delete(row)  # campaigns keep their own copy
        audit(session, user, "admin.phishing.template.delete", "phishing_template", template_id)
        session.commit()
        return {"ok": True}

    @app.post(base + "/studio/phishing/templates/preview", dependencies=writes)
    def preview_template(data: TemplateInput, domain_id: Optional[int] = None, user=AuthorDep, session: Session = SessionDep):
        """The email as a person of the author's organization would receive it (nothing sent). A template only
        holds the part before the @; the campaign picks the domain, so the preview shows the chosen one when
        given (domain_id) and a placeholder otherwise."""
        company = "" if user.role == "superadmin" else (get_org_config(session, user.organization_id).company_name or "")
        chosen = session.get(PhishingDomain, domain_id) if domain_id else None
        domain = chosen.domain if chosen and chosen.is_active else "simulation.example"
        sample = PhishingTemplate(**data.model_dump(), organization_id=0)
        subject, body, _ = build_email(sample, user, company or "Waresens", domain, "0" * 32)
        return {"subject": subject, "from": formataddr((data.sender_name, f"{data.sender_local}@{domain}")),
                "html": f"<!doctype html><html><body>{body}</body></html>"}

    @app.post(base + "/superadmin/phishing/templates/defaults", dependencies=writes)
    def import_defaults(user=SuperadminDep, session: Session = SessionDep):
        """Adds the default French templates (content/phishing_templates.json) to the library, by name, once."""
        org_id = platform_organization_id(session)
        existing = set(session.exec(select(PhishingTemplate.name).where(PhishingTemplate.organization_id == org_id)).all())
        created = 0
        for item in json.loads(DEFAULT_TEMPLATES.read_text(encoding="utf-8")):
            if item["name"] in existing:
                continue
            data = TemplateInput(**item)
            session.add(PhishingTemplate(**data.model_dump(), organization_id=org_id, created_by=user.id))
            created += 1
        audit(session, user, "superadmin.phishing.defaults", "phishing_template", None, {"created": created})
        session.commit()
        return {"created": created}

    # --- Campaigns (Organization ADMIN) ---
    def own_campaign(session, user, campaign_id):
        row = session.get(PhishingCampaign, campaign_id)
        if not row or row.organization_id != user.organization_id:
            raise HTTPException(404, "Record not found")
        return row

    @app.get(base + "/admin/phishing/campaigns")
    def list_campaigns(user=AdminDep, session: Session = SessionDep):
        rows = session.exec(select(PhishingCampaign).where(PhishingCampaign.organization_id == user.organization_id)
                            .order_by(PhishingCampaign.starts_at.desc())).all()
        return {"campaigns": [campaign_dto(session, row) for row in rows]}

    @app.get(base + "/admin/phishing/campaigns/{campaign_id}")
    def get_campaign(campaign_id: int, user=AdminDep, session: Session = SessionDep):
        return {"campaign": campaign_dto(session, own_campaign(session, user, campaign_id), detailed=True)}

    @app.post(base + "/admin/phishing/campaigns", dependencies=writes)
    def create_campaign(data: CampaignInput, user=AdminDep, session: Session = SessionDep):
        if not data.acknowledged:
            raise HTTPException(422, "Confirm that the people concerned were informed before launching a simulation")
        if not smtp_configured():
            raise HTTPException(422, "The simulation mail server is not configured on this platform yet")
        template = usable_template(session, user, data.template_id)
        domain = session.get(PhishingDomain, data.domain_id)
        if not domain or not domain.is_active:
            raise HTTPException(422, "Choose an active simulation domain")
        team_ids = sorted(set(data.team_ids or []))
        if team_ids and set(session.exec(select(Team.id).where(Team.id.in_(team_ids), Team.organization_id == user.organization_id)).all()) != set(team_ids):
            raise HTTPException(404, "Record not found")
        if data.remediation_course_id is not None:
            course = session.get(Course, data.remediation_course_id)
            if not course or course.status != "published" or course.organization_id not in course_owner_ids(session, user.organization_id):
                raise HTTPException(422, "Choose a published course of the catalogue or of your organization")
        starts = data.starts_at.astimezone(timezone.utc).replace(tzinfo=None) if data.starts_at.tzinfo else data.starts_at
        if starts < utcnow() - timedelta(minutes=10):
            raise HTTPException(422, "The campaign cannot start in the past")
        people = audience(session, user, team_ids)
        if not people:
            raise HTTPException(422, "No active member to include in this campaign")
        campaign = PhishingCampaign(organization_id=user.organization_id, name=data.name.strip(), template_id=template.id,
            category=template.category, difficulty=template.difficulty, sender_name=template.sender_name,
            sender_local=template.sender_local, subject=template.subject, body_html=template.body_html, landing=template.landing,
            landing_title=template.landing_title, clues=template.clues, domain=domain.domain, team_ids=team_ids or None,
            starts_at=starts, spread_hours=data.spread_hours, remediation_course_id=data.remediation_course_id, created_by=user.id)
        session.add(campaign)
        session.flush()
        window = data.spread_hours * 3600
        for person in people:
            session.add(PhishingTarget(campaign_id=campaign.id, user_id=person.id, token=secrets.token_hex(16),
                                       send_at=starts + timedelta(seconds=random.randint(0, window) if window else 0)))
        audit(session, user, "admin.phishing.campaign.create", "phishing_campaign", campaign.id,
              {"targets": len(people), "domain": domain.domain, "template": template.id, "acknowledged": True})
        session.commit()
        return {"campaign": campaign_dto(session, campaign)}

    def audience(session, user, team_ids):
        """The active members of the admin's organization a campaign would reach (all, or the given teams)."""
        query = select(User).where(User.organization_id == user.organization_id, User.is_active == True)  # noqa: E712
        if team_ids:
            query = query.where(User.team_id.in_(team_ids))
        return [person for person in session.exec(query).all() if person.email]

    @app.get(base + "/admin/phishing/audience")
    def audience_count(team_ids: Optional[list[int]] = Query(default=None), user=AdminDep, session: Session = SessionDep):
        """How many people a campaign would reach, for the recap shown before launch."""
        return {"recipients": len(audience(session, user, sorted(set(team_ids or []))))}

    @app.post(base + "/admin/phishing/campaigns/test", dependencies=writes)
    def send_test(data: TestSendInput, user=AdminDep, session: Session = SessionDep):
        """Sends one copy of the campaign email to the admin, before launch, to check the real rendering, sender
        and links. Its link is a signed test token: the pages open but nothing is recorded."""
        if not smtp_configured():
            raise HTTPException(422, "The simulation mail server is not configured on this platform yet")
        template = usable_template(session, user, data.template_id)
        domain = session.get(PhishingDomain, data.domain_id)
        if not domain or not domain.is_active:
            raise HTTPException(422, "Choose an active simulation domain")
        if not user.email:
            raise HTTPException(422, "Your account has no email address")
        company = get_org_config(session, user.organization_id).company_name or ""
        token = test_token(app.state.secret_key, template.id, user.organization_id, data.remediation_course_id or 0)
        try:
            deliver(compose(template, user, company, domain.domain, token, subject_prefix="[TEST] "))  # gitleaks:allow -- subject prefix
        except Exception as exc:
            log.warning("Phishing test email failed: %s", exc)
            raise HTTPException(502, f"The mail server refused the test email: {str(exc)[:200]}")
        audit(session, user, "admin.phishing.campaign.test", "phishing_template", template.id, {"domain": domain.domain})
        session.commit()
        return {"sent_to": user.email}

    @app.post(base + "/admin/phishing/campaigns/{campaign_id}/cancel", dependencies=writes)
    def cancel_campaign(campaign_id: int, user=AdminDep, session: Session = SessionDep):
        campaign = own_campaign(session, user, campaign_id)
        if campaign.status in ("scheduled", "running"):
            campaign.status, campaign.completed_at = "cancelled", utcnow()
            session.add(campaign)
            audit(session, user, "admin.phishing.campaign.cancel", "phishing_campaign", campaign.id)
            session.commit()
        return {"campaign": campaign_dto(session, campaign)}

    # --- Tracking pages on the simulation domain (public: the personal token is the only key) ---
    def lookup(session, token):
        if not _TOKEN.match(token or ""):
            return None, None
        target = session.exec(select(PhishingTarget).where(PhishingTarget.token == token)).first()
        return (target, session.get(PhishingCampaign, target.campaign_id)) if target else (None, None)

    def test_view(session, token):
        """(campaign-like source, organization id) for a signed test token, else (None, None)."""
        values = read_test_token(app.state.secret_key, token)
        template = session.get(PhishingTemplate, values[0]) if values else None
        if not template:
            return None, None
        source = SimpleNamespace(landing=template.landing, landing_title=template.landing_title, clues=template.clues,
                                 remediation_course_id=values[2] or None)
        return source, values[1]

    def language_of(session, target):
        user = session.get(User, target.user_id) if target else None
        return normalize(ui_language(user)) if user else "fr"

    def not_found():
        return page("fr", "404", '<div class="wrap"><div class="card"><h1>404</h1></div></div>', status=404)

    @app.get("/s/{token}")
    def open_link(token: str, session: Session = SessionDep):
        target, campaign = lookup(session, token)
        if not target:
            source, organization_id = test_view(session, token)
            if not source:
                return not_found()
            return landing_page(source, token, "fr", get_org_config(session, organization_id).company_name or "")
        if not target.link_fetched_at:
            target.link_fetched_at = utcnow()
            session.add(target)
            session.commit()
        lang = language_of(session, target)
        return landing_page(campaign, token, lang, get_org_config(session, campaign.organization_id).company_name or "")

    @app.get("/s/{token}/o.gif")
    def open_pixel(token: str, session: Session = SessionDep):
        target, _ = lookup(session, token)
        if target and not target.opened_at:
            target.opened_at = utcnow()
            session.add(target)
            session.commit()
        return Response(PIXEL, media_type="image/gif", headers={"Cache-Control": "no-store"})

    def record_click(session, target, campaign):
        now = utcnow()
        target.clicked_at = target.clicked_at or now
        target.opened_at = target.opened_at or now  # a click implies the email was opened (images often blocked)
        remediate(session, target, campaign)
        session.add(target)

    @app.post("/s/{token}/c", status_code=204)
    def confirm_click(token: str, request: Request, session: Session = SessionDep):
        target, campaign = lookup(session, token)
        if target and request.headers.get("user-agent"):
            record_click(session, target, campaign)
            session.commit()
        return Response(status_code=204)

    @app.post("/s/{token}/submit")
    async def submit_form(token: str, request: Request, session: Session = SessionDep):
        await request.body()  # read and discarded: the form has no named fields, nothing typed is ever stored
        target, campaign = lookup(session, token)
        if not target:
            if test_view(session, token)[0]:
                return RedirectResponse(f"/s/{token}/learn?t=1", status_code=303)
            return not_found()
        record_click(session, target, campaign)
        target.submitted_at = target.submitted_at or utcnow()
        session.commit()
        return RedirectResponse(f"/s/{token}/learn", status_code=303)

    @app.get("/s/{token}/learn")
    def teachable_moment(token: str, n: Optional[int] = None, t: Optional[int] = None, session: Session = SessionDep):
        target, campaign = lookup(session, token)
        if not target:
            source, _ = test_view(session, token)
            return learn_page(source, "fr", t == 1) if source else not_found()
        if n == 1 and not target.clicked_at:  # no-script browsers confirm their click by following this link
            record_click(session, target, campaign)
            session.commit()
        return learn_page(campaign, language_of(session, target), bool(target.submitted_at))

    hooks = getattr(app.state, "minute_hooks", None)
    if hooks is not None:
        hooks.append(dispatch_due)
