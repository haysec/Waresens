"""Outbound email delivery: Resend when configured, else SMTP, else queued only.

Every message is always recorded in EmailOutbox first, regardless of delivery outcome — that
table is the audit trail and what admins see in Settings → Outbox. Provider credentials
(RESEND_API_KEY, SENSI_SMTP_*) are backend-only environment variables; nothing here is ever
reachable from the frontend or stored per-organization, matching how SMTP already worked.
"""
import os
import re
import smtplib
from email.message import EmailMessage

from api.languages import normalize
from api import email_template
from api.messages import message
from api.platform_models import EmailOutbox, utcnow


def provider_enabled():
    if os.environ.get("RESEND_API_KEY"):
        return "resend"
    if os.environ.get("SENSI_SMTP_ENABLED", "false").lower() == "true" and os.environ.get("SENSI_SMTP_HOST"):
        return "smtp"
    return None


def _mail_from():
    return os.environ.get("SENSI_MAIL_FROM") or os.environ.get("SENSI_SMTP_FROM", "Waresens <waresens@localhost>")


_ACTION_URL_RE = re.compile(r"(https?://\S+)\s*$")
_FRENCH_HINT_RE = re.compile(r"[éèêàçùôâûîœ]", re.IGNORECASE)


# Call-to-action label and category badge chosen from where the trailing link leads.
_ACTIONS = [("reset-password?token=", "setPassword"), ("/courses/", "openCourse"), ("/manager", "viewTeam")]
_BADGES = {"setPassword": "account", "openCourse": "training", "viewTeam": "team"}


def _html_body(subject, body, lang=None):
    """A platform email (invitation, reset, reminder…) in the single Waresens design (api/email_template.py):
    the subject is the headline, a trailing URL becomes the blue call to action. The added chrome follows the
    recipient's language stored on the outbox row; older rows fall back to guessing FR vs EN."""
    lang = normalize(lang) or ("fr" if _FRENCH_HINT_RE.search(subject + " " + body) else "en")
    match = _ACTION_URL_RE.search(body.strip())
    action_url = match.group(1) if match else None
    text_part = body.strip()[:match.start()].rstrip() if match else body
    lines = [line.strip() for line in text_part.split("\n") if line.strip()]
    action = next((key for marker, key in _ACTIONS if marker in action_url), "openApp") if action_url else None
    sensitive = bool(action_url and "reset-password?token=" in action_url)
    badge = message(lang, "email.layout.badge." + _BADGES[action]) if action in _BADGES else None
    return email_template.render(
        subject=subject, title=subject, content="\n\n".join(lines), lang=lang, preheader=lines[0] if lines else subject,
        badge=badge, cta_label=message(lang, "email.button." + action) if action else None, cta_url=action_url,
        notice=message(lang, "email.ignore") if sensitive else None, preferences=action not in ("setPassword", None) or not action_url)


def _row_html(row):
    """The row's own HTML (capsules) or the shared layout built from its text."""
    return getattr(row, "html", None) or _html_body(row.subject, row.body, row.lang)


def _send_via_resend(to_address, subject, body, html_body):
    import resend
    resend.api_key = os.environ["RESEND_API_KEY"]
    resend.Emails.send({"from": _mail_from(), "to": [to_address], "subject": subject, "text": body, "html": html_body})


def dispatch(rows):
    """Attempt delivery for each EmailOutbox row, updating its status/error/sent_at/attempts in
    place. Returns the number successfully sent. Raises RuntimeError only for a connection-level
    failure that affects the whole batch (e.g. SMTP server unreachable); per-message failures are
    recorded on that row instead.
    """
    provider = provider_enabled()
    if provider == "resend":
        return _dispatch_resend(rows)
    if provider == "smtp":
        return _dispatch_smtp(rows)
    return 0


def _dispatch_resend(rows):
    sent = 0
    for row in rows:
        row.attempts += 1
        try:
            _send_via_resend(row.recipient, row.subject, row.body, _row_html(row))
            row.status, row.error, row.sent_at = "sent", None, utcnow()
            sent += 1
        except Exception:
            row.status, row.error = "failed", "Resend delivery failed; check RESEND_API_KEY and the sender domain"
    return sent


def _dispatch_smtp(rows):
    sent = 0
    try:
        with smtplib.SMTP(os.environ["SENSI_SMTP_HOST"], int(os.environ.get("SENSI_SMTP_PORT", "587")), timeout=15) as smtp:
            if os.environ.get("SENSI_SMTP_TLS", "true").lower() == "true":
                smtp.starttls()
            if os.environ.get("SENSI_SMTP_USER"):
                smtp.login(os.environ["SENSI_SMTP_USER"], os.environ.get("SENSI_SMTP_PASSWORD", ""))
            for row in rows:
                email = EmailMessage()
                email["From"], email["To"], email["Subject"] = _mail_from(), row.recipient, row.subject
                email.set_content(row.body)
                email.add_alternative(_row_html(row), subtype="html")
                row.attempts += 1
                try:
                    smtp.send_message(email)
                    row.status, row.error, row.sent_at = "sent", None, utcnow()
                    sent += 1
                except Exception:
                    row.status, row.error = "failed", "SMTP delivery failed; check server configuration"
    except Exception:
        raise RuntimeError("SMTP connection failed; check server configuration") from None
    return sent


def queue_and_send(session, *, user_id, event_key, recipient, subject, body, immediate=False, lang=None, html_body=None):
    """Record an outbound email and, for transactional messages (invitation, password reset),
    attempt delivery immediately instead of waiting for the next manual or scheduled dispatch —
    those are time-sensitive in a way a course reminder is not. Always returns the EmailOutbox
    row; its status reflects the outcome when immediate=True and a provider is configured.
    """
    row = EmailOutbox(user_id=user_id, event_key=event_key, recipient=recipient, subject=subject, body=body, lang=lang, html=html_body)
    session.add(row)
    if immediate and provider_enabled():
        session.flush()
        dispatch([row])
        session.add(row)
    return row
