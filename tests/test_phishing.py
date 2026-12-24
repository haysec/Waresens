"""Phishing simulations: library, campaigns, dedicated sending, tracking without ever storing what is typed,
teachable moment with automatic review course, reports and isolation between organizations."""
import re
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

import api.phishing as phishing
from api.platform_models import CourseException, Notification, PhishingTarget
from models import User
from tests.test_multitenancy import HEADERS, admin_a, admin_b, app, login, superadmin  # noqa: F401

API = "/api/native"


@pytest.fixture
def mailbox(monkeypatch):
    sent = []
    monkeypatch.setenv("SENSI_PHISHING_SMTP_HOST", "smtp.simulation.test")
    monkeypatch.setenv("SENSI_PHISHING_LINK_SCHEME", "http")
    monkeypatch.setattr(phishing, "deliver", sent.append)
    return sent


@pytest.fixture
def library(superadmin):
    domain = superadmin.post(f"{API}/superadmin/phishing/domains", headers=HEADERS, json={"domain": "Suivi-Colis.test"})
    assert domain.status_code == 200, domain.text
    assert superadmin.post(f"{API}/superadmin/phishing/templates/defaults", headers=HEADERS).json() == {"created": 4}
    assert superadmin.post(f"{API}/superadmin/phishing/templates/defaults", headers=HEADERS).json() == {"created": 0}
    return domain.json()["domain"]


def team_up(app):
    with Session(app.state.engine) as session:
        learner = session.get(User, 4)
        learner.team_id = 10
        session.add(learner)
        session.commit()


def launch(client, library, **values):
    templates = client.get(f"{API}/studio/phishing/templates/library").json()["templates"]
    template = next(t for t in templates if t["landing"] == "credentials")
    body = {"name": "Campagne test", "template_id": template["id"], "domain_id": library["id"],
            "starts_at": datetime.now(timezone.utc).isoformat(), "acknowledged": True, **values}
    return client.post(f"{API}/admin/phishing/campaigns", headers=HEADERS, json=body)


def run_dispatch(app, now=None):
    with Session(app.state.engine) as session:
        return phishing.dispatch_due(session, now)


def test_full_round_trip_without_storing_what_is_typed(app, admin_a, library, mailbox):
    team_up(app)
    created = launch(admin_a, library, team_ids=[10], remediation_course_id=1)
    assert created.status_code == 200, created.text
    campaign = created.json()["campaign"]
    assert campaign["stats"]["targets"] == 1 and campaign["domain"] == "suivi-colis.test"
    assert run_dispatch(app) == 1 and run_dispatch(app) == 0
    message = mailbox[0]
    assert message["To"] == "learner-a@example.test" and message["From"].endswith("@suivi-colis.test>")
    html_part = message.get_body(("html",)).get_content()
    with Session(app.state.engine) as session:
        token = session.exec(select(PhishingTarget)).one().token
    assert f"http://suivi-colis.test/s/{token}" in html_part and f"/s/{token}/o.gif" in html_part
    public = TestClient(app, follow_redirects=False)
    assert public.get(f"/s/{token}/o.gif").headers["content-type"] == "image/gif"
    landing = public.get(f"/s/{token}")
    assert landing.status_code == 200 and "noindex" in landing.headers["x-robots-tag"]
    assert 'type="password"' in landing.text and 'name="' not in landing.text.split("<form", 1)[1]  # no field is ever posted
    with Session(app.state.engine) as session:
        target = session.exec(select(PhishingTarget)).one()
        assert target.link_fetched_at and target.opened_at and not target.clicked_at  # a link scanner stops here
    assert public.post(f"/s/{token}/c", headers={"User-Agent": "Mozilla/5.0"}).status_code == 204
    submitted = public.post(f"/s/{token}/submit", data={"password": "Secret!123"})
    assert submitted.status_code == 303 and submitted.headers["location"] == f"/s/{token}/learn"
    learn = public.get(f"/s/{token}/learn")
    assert "exercice de sensibilisation" in learn.text and "rien de ce que vous avez saisi" in learn.text
    assert "Un transporteur ne demande pas" in learn.text and "/learn/#/courses/1" in learn.text
    with Session(app.state.engine) as session:
        target = session.exec(select(PhishingTarget)).one()
        assert target.clicked_at and target.submitted_at and target.remediated
        assert "Secret!123" not in str(target.model_dump())
        review = session.exec(select(CourseException).where(CourseException.user_id == 4, CourseException.course_id == 1)).one()
        assert review.mode == "include" and review.deadline
        assert session.exec(select(Notification).where(Notification.user_id == 4)).first()
    detail = admin_a.get(f"{API}/admin/phishing/campaigns/{campaign['id']}").json()["campaign"]
    assert detail["status"] == "sent"
    assert detail["stats"] == {"targets": 1, "sent": 1, "failed": 0, "opened": 1, "clicked": 1, "submitted": 1,
                               "open_rate": 100.0, "click_rate": 100.0, "submit_rate": 100.0}
    assert detail["teams"][0]["team"] == "Team A" and detail["people"][0]["email"] == "learner-a@example.test"


def test_sending_is_spread_and_a_cancelled_campaign_stops(app, admin_a, library, mailbox):
    campaign = launch(admin_a, library, spread_hours=48).json()["campaign"]
    with Session(app.state.engine) as session:
        moments = [t.send_at for t in session.exec(select(PhishingTarget)).all()]
    start = datetime.fromisoformat(campaign["starts_at"])
    assert all(start <= moment <= start + timedelta(hours=48) for moment in moments)
    admin_a.post(f"{API}/admin/phishing/campaigns/{campaign['id']}/cancel", headers=HEADERS)
    assert run_dispatch(app, datetime.utcnow() + timedelta(days=3)) == 0 and mailbox == []


def test_launch_rules(app, admin_a, library, mailbox, monkeypatch):
    assert launch(admin_a, library, acknowledged=False).status_code == 422
    assert launch(admin_a, library, team_ids=[20]).status_code == 404  # another organization's team
    assert launch(admin_a, library, starts_at=(datetime.now(timezone.utc) - timedelta(days=1)).isoformat()).status_code == 422
    assert launch(admin_a, library, remediation_course_id=999).status_code == 422
    monkeypatch.delenv("SENSI_PHISHING_SMTP_HOST")
    assert launch(admin_a, library).status_code == 422


def test_organizations_stay_apart(app, admin_a, admin_b, library, mailbox):
    own = admin_a.post(f"{API}/studio/phishing/templates", headers=HEADERS, json={
        "name": "Interne", "sender_name": "RH", "sender_local": "rh", "subject": "Mutuelle", "body_html": "<p>{{link}}</p>",
        "status": "published"}).json()["template"]
    campaign = launch(admin_a, library).json()["campaign"]
    assert admin_b.get(f"{API}/admin/phishing/campaigns/{campaign['id']}").status_code == 404
    assert admin_b.get(f"{API}/admin/phishing/campaigns").json() == {"campaigns": []}
    blocked = admin_b.post(f"{API}/admin/phishing/campaigns", headers=HEADERS, json={
        "name": "x", "template_id": own["id"], "domain_id": library["id"], "starts_at": datetime.now(timezone.utc).isoformat(), "acknowledged": True})
    assert blocked.status_code == 404
    editable = {key: own[key] for key in ("name", "category", "difficulty", "sender_name", "sender_local", "subject",
                                          "body_html", "landing", "landing_title", "clues", "status")}
    assert admin_a.patch(f"{API}/studio/phishing/templates/{own['id']}", headers=HEADERS, json=editable).status_code == 200
    assert admin_b.patch(f"{API}/studio/phishing/templates/{own['id']}", headers=HEADERS, json=editable).status_code == 404
    with login(app, "learner-a@example.test") as learner:
        assert learner.get(f"{API}/admin/phishing/campaigns").status_code == 403
        assert learner.post(f"{API}/studio/phishing/templates", headers=HEADERS, json={}).status_code in (403, 422)
    assert admin_a.post(f"{API}/superadmin/phishing/domains", headers=HEADERS, json={"domain": "x.test"}).status_code == 403


def test_templates_are_cleaned_and_previewed(admin_a, library):
    preview = admin_a.post(f"{API}/studio/phishing/templates/preview", headers=HEADERS, json={
        "name": "t", "sender_name": "Support", "sender_local": "support", "subject": "Bonjour {{first_name}}",
        "body_html": '<p onclick="steal()">Cliquez <a href="javascript:alert(1)">ici</a> {{link}}</p><script>alert(1)</script>'}).json()
    assert preview["subject"] == "Bonjour Admin" and "support@simulation.example" in preview["from"]
    assert "<script" not in preview["html"] and "onclick" not in preview["html"] and "javascript:" not in preview["html"]


def test_unknown_tokens_get_a_plain_404(app):
    public = TestClient(app)
    assert public.get("/s/" + "0" * 32).status_code == 404
    assert public.get("/s/not-a-token/learn").status_code == 404


def test_campaign_preview_uses_the_chosen_domain(admin_a, library):
    body = {"name": "t", "sender_name": "Support", "sender_local": "support", "subject": "Bonjour", "body_html": "<p>{{link}}</p>"}
    chosen = admin_a.post(f"{API}/studio/phishing/templates/preview?domain_id={library['id']}", headers=HEADERS, json=body).json()
    assert "support@suivi-colis.test" in chosen["from"] and "suivi-colis.test/s/" in chosen["html"]
    assert "support@simulation.example" in admin_a.post(f"{API}/studio/phishing/templates/preview", headers=HEADERS, json=body).json()["from"]


def test_test_email_reaches_the_admin_and_records_nothing(app, admin_a, library, mailbox):
    templates = admin_a.get(f"{API}/studio/phishing/templates/library").json()["templates"]
    template = next(t for t in templates if t["landing"] == "credentials")
    sent = admin_a.post(f"{API}/admin/phishing/campaigns/test", headers=HEADERS,
                        json={"template_id": template["id"], "domain_id": library["id"]})
    assert sent.status_code == 200, sent.text
    assert len(mailbox) == 1 and mailbox[0]["Subject"].startswith("[TEST] ")
    assert mailbox[0]["To"] == sent.json()["sent_to"] and "@suivi-colis.test" in mailbox[0]["From"]
    token = re.search(r"/s/([a-f0-9]{32})", mailbox[0].get_body(("html",)).get_content()).group(1)
    public = TestClient(app)
    assert public.get(f"/s/{token}").status_code == 200
    assert public.post(f"/s/{token}/submit", follow_redirects=False).status_code == 303
    assert public.get(f"/s/{token}/learn?t=1").status_code == 200
    tampered = token[:-1] + ("1" if token[-1] == "0" else "0")  # another course id without a new signature
    assert public.get(f"/s/{tampered}").status_code == 404
    with Session(app.state.engine) as session:
        assert session.exec(select(phishing.PhishingTarget)).all() == []
        assert session.exec(select(phishing.PhishingCampaign)).all() == []


class FakeSMTP:
    """Records how the simulation mail server was reached instead of opening a connection."""
    calls = []

    def __init__(self, host, port, timeout=None, context=None):
        self.kind = type(self).__name__
        self.calls.append(("connect", self.kind, host, port, context is not None))

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def starttls(self, context=None):
        self.calls.append(("starttls", context is not None))

    def login(self, user, password):
        self.calls.append(("login", user))

    def send_message(self, message):
        self.calls.append(("send", message["To"]))


class FakeSMTP_SSL(FakeSMTP):
    pass


@pytest.mark.parametrize("env, expected", [
    ({"SENSI_PHISHING_SMTP_PORT": "587", "SENSI_PHISHING_SMTP_TLS": "true"},
     [("connect", "FakeSMTP", "smtp.example.test", 587, False), ("starttls", True)]),
    ({"SENSI_PHISHING_SMTP_PORT": "465"}, [("connect", "FakeSMTP_SSL", "smtp.example.test", 465, True)]),
    ({"SENSI_PHISHING_SMTP_PORT": "2465", "SENSI_PHISHING_SMTP_SSL": "true", "SENSI_PHISHING_SMTP_TLS": "true"},
     [("connect", "FakeSMTP_SSL", "smtp.example.test", 2465, True)]),
    ({"SENSI_PHISHING_SMTP_PORT": "25"}, [("connect", "FakeSMTP", "smtp.example.test", 25, False)]),
    ({"SENSI_PHISHING_SMTP_PORT": "465", "SENSI_PHISHING_SMTP_SSL": ""}, [("connect", "FakeSMTP_SSL", "smtp.example.test", 465, True)]),
    ({"SENSI_PHISHING_SMTP_PORT": "465", "SENSI_PHISHING_SMTP_SSL": "false"}, [("connect", "FakeSMTP", "smtp.example.test", 465, False)]),
])
def test_deliver_supports_starttls_and_implicit_tls(monkeypatch, env, expected):
    from email.message import EmailMessage
    FakeSMTP.calls = []
    monkeypatch.setattr(phishing.smtplib, "SMTP", FakeSMTP)
    monkeypatch.setattr(phishing.smtplib, "SMTP_SSL", FakeSMTP_SSL)
    for name in ("SENSI_PHISHING_SMTP_PORT", "SENSI_PHISHING_SMTP_TLS", "SENSI_PHISHING_SMTP_SSL"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("SENSI_PHISHING_SMTP_HOST", "smtp.example.test")
    monkeypatch.setenv("SENSI_PHISHING_SMTP_USER", "sender")
    for name, value in env.items():
        monkeypatch.setenv(name, value)
    message = EmailMessage()
    message["To"] = "person@example.test"
    phishing.deliver(message)
    assert FakeSMTP.calls == expected + [("login", "sender"), ("send", "person@example.test")]
