"""Awareness capsules: shared library and organization capsules, sending, weekly schedule, learner feed, email."""
import json
import time
from datetime import datetime
from zoneinfo import ZoneInfo

from sqlmodel import Session, select

import api.integrations as integrations
from api import capsules
from api.platform_models import CapsuleDelivery, EmailOutbox, Notification
from models import User
from tests.test_multitenancy import HEADERS, admin_a, admin_b, app, login, superadmin  # noqa: F401

API = "/api/native"
TIP = {"kind": "tip", "title": "Survolez les liens avant de cliquer",
       "body": "Les fraudeurs imitent l'urgence.\n\n- Passez la souris sur le lien\n- Comparez avec l'expéditeur",
       "reflex": "Un doute ? Ouvrez le site **vous-même**.", "status": "published"}


def create(client, **values):
    response = client.post(f"{API}/studio/capsules", headers=HEADERS, json={**TIP, **values})
    assert response.status_code == 200, response.text
    return response.json()["capsule"]


def members(app, team_id=10, frequency="all"):
    """Learner A (org 1) joins team 10 and gets an email address preference."""
    with Session(app.state.engine) as session:
        learner = session.get(User, 4)
        learner.team_id, learner.email_notification_frequency = team_id, frequency
        session.add(learner)
        session.commit()


def test_library_and_organization_capsules_stay_apart(admin_a, admin_b, superadmin):
    shared = create(superadmin, title="Astuce partagée")
    draft = create(superadmin, title="Brouillon partagé", status="draft")
    own = create(admin_a, title="Alerte interne")
    assert {c["title"] for c in admin_a.get(f"{API}/studio/capsules").json()["capsules"]} == {"Alerte interne"}
    assert [c["id"] for c in admin_a.get(f"{API}/studio/capsules/library").json()["capsules"]] == [shared["id"]]
    assert draft["id"] not in {c["id"] for c in admin_b.get(f"{API}/studio/capsules/library").json()["capsules"]}
    for client, capsule in ((admin_b, own), (superadmin, own), (admin_a, shared)):
        assert client.patch(f"{API}/studio/capsules/{capsule['id']}", headers=HEADERS, json=TIP).status_code == 404
        assert client.delete(f"{API}/studio/capsules/{capsule['id']}", headers=HEADERS).status_code == 404
    assert admin_b.post(f"{API}/admin/capsules/{own['id']}/send", headers=HEADERS, json={}).status_code == 404


def test_sending_notifies_members_queues_html_emails_and_feeds_the_app(app, admin_a, superadmin):
    members(app)
    shared = create(superadmin)
    sent = admin_a.post(f"{API}/admin/capsules/{shared['id']}/send", headers=HEADERS, json={})
    assert sent.status_code == 200, sent.text
    delivery = sent.json()["delivery"]
    assert delivery["recipients"] == 2 and delivery["emails"] == 2  # admin A and learner A
    with Session(app.state.engine) as session:
        email = session.exec(select(EmailOutbox).where(EmailOutbox.user_id == 4)).one()
        assert email.subject == "Astuce · Survolez les liens avant de cliquer"
        assert capsules.SLOGAN in email.html and "<strong" in email.html and "Le bon réflexe" in email.html
        assert session.exec(select(Notification).where(Notification.user_id == 4)).one().link == "/learn/#/tips"
    with login(app, "learner-a@example.test") as learner:
        feed = learner.get(f"{API}/capsules").json()["capsules"]
        assert [item["title"] for item in feed] == [TIP["title"]] and feed[0]["reflex"] == TIP["reflex"]
    with login(app, "learner-b@example.test") as other:
        assert other.get(f"{API}/capsules").json() == {"capsules": []}
    again = admin_a.post(f"{API}/admin/capsules/{shared['id']}/send", headers=HEADERS, json={})
    assert again.status_code == 409


def test_team_audience_and_email_preferences(app, admin_a):
    members(app, team_id=10, frequency="none")
    capsule = create(admin_a)
    delivery = admin_a.post(f"{API}/admin/capsules/{capsule['id']}/send", headers=HEADERS, json={"team_ids": [10]}).json()["delivery"]
    assert delivery["recipients"] == 1 and delivery["emails"] == 0  # in the app only
    assert admin_a.post(f"{API}/admin/capsules/{capsule['id']}/send", headers=HEADERS, json={"team_ids": [20]}).status_code == 404
    news = create(admin_a, kind="news", title="Arnaque aux faux colis")
    members(app, team_id=10, frequency="urgent_only")
    assert admin_a.post(f"{API}/admin/capsules/{news['id']}/send", headers=HEADERS, json={"team_ids": [10]}).json()["delivery"]["emails"] == 1


def test_drafts_cannot_be_sent_and_previews_render_the_email(admin_a, superadmin):
    draft = create(admin_a, status="draft")
    assert admin_a.post(f"{API}/admin/capsules/{draft['id']}/send", headers=HEADERS, json={}).status_code == 422
    preview = admin_a.post(f"{API}/studio/capsules/preview", headers=HEADERS, json={**TIP, "course_id": 1}).json()
    assert preview["html"].startswith("<!doctype html>") and "/learn/#/courses/1" in preview["html"] and "Revoir le module" in preview["html"]
    assert "<script" not in admin_a.post(f"{API}/studio/capsules/preview", headers=HEADERS,
                                         json={**TIP, "body": "<script>alert(1)</script>"}).json()["html"]
    assert admin_a.post(f"{API}/studio/capsules", headers=HEADERS, json={**TIP, "course_id": 999}).status_code == 422
    assert admin_a.post(f"{API}/studio/capsules", headers=HEADERS, json={**TIP, "link_url": "javascript:alert(1)"}).status_code == 422


def test_weekly_schedule_sends_the_next_capsule_once(app, admin_a, superadmin):
    members(app)
    first, second = create(superadmin, title="Première"), create(admin_a, title="Interne")
    assert admin_a.put(f"{API}/admin/capsules/settings", headers=HEADERS,
                       json={"enabled": True, "weekday": 0, "hour": 9, "include_catalog": True}).status_code == 200
    assert admin_a.get(f"{API}/admin/capsules/settings").json()["next"]["title"] == "Interne"  # own capsules first
    monday = datetime(2026, 11, 23, 10, tzinfo=ZoneInfo("Europe/Paris"))
    with Session(app.state.engine) as session:
        assert capsules.run_schedule(session, datetime(2026, 11, 23, 8, tzinfo=ZoneInfo("Europe/Paris"))) == 0  # before 9:00
        assert capsules.run_schedule(session, monday) == 1
        assert capsules.run_schedule(session, monday) == 0  # once a week
        titles = [row.title for row in session.exec(select(CapsuleDelivery)).all()]
    assert titles == ["Interne"]
    history = admin_a.get(f"{API}/admin/capsules/deliveries").json()["deliveries"]
    assert history[0]["scheduled"] is True and history[0]["title"] == "Interne"
    assert admin_a.get(f"{API}/admin/capsules/settings").json()["next"]["id"] == first["id"]
    assert second["id"] != first["id"]


def test_only_admins_send_and_learners_cannot_author(app, admin_a):
    capsule = create(admin_a)
    with login(app, "learner-a@example.test") as learner:
        assert learner.post(f"{API}/admin/capsules/{capsule['id']}/send", headers=HEADERS, json={}).status_code == 403
        assert learner.post(f"{API}/studio/capsules", headers=HEADERS, json=TIP).status_code == 403
        assert learner.get(f"{API}/admin/capsules/settings").status_code == 403


def test_ai_drafts_a_capsule_for_review(admin_a, monkeypatch):
    async def fake(conn, system, prompt, schema, name):
        assert name == "capsule" and 'Kind: "news"' in prompt and "faux colis" in prompt
        return json.dumps({"title": "Faux colis : le SMS piège", "body": "Un SMS annonce un colis bloqué.", "reflex": "Ne cliquez pas."})
    monkeypatch.setattr(integrations, "call_structured", fake)
    admin_a.put(f"{API}/integration", headers=HEADERS, json={"base_url": "https://ai.example.test/v1", "model": "m1"})
    job = admin_a.post(f"{API}/integration/capsule-draft", headers=HEADERS,
                       json={"prompt": "Arnaque aux faux colis par SMS", "kind": "news"}).json()["job"]
    for _ in range(100):
        job = admin_a.get(f"{API}/integration/jobs/{job['id']}").json()["job"]
        if job["status"] != "running":
            break
        time.sleep(0.05)
    assert job["status"] == "succeeded", job
    assert job["result"]["capsule"] == {"title": "Faux colis : le SMS piège", "body": "Un SMS annonce un colis bloqué.",
                                        "reflex": "Ne cliquez pas.", "kind": "news"}
    assert admin_a.get(f"{API}/studio/capsules").json() == {"capsules": []}  # nothing saved


def test_deleting_an_organization_removes_its_capsules(app, admin_a, superadmin):
    capsule = create(admin_a)
    members(app)
    admin_a.post(f"{API}/admin/capsules/{capsule['id']}/send", headers=HEADERS, json={})
    assert superadmin.delete(f"{API}/superadmin/organizations/1", headers=HEADERS).status_code in (200, 204)
    with Session(app.state.engine) as session:
        assert session.exec(select(CapsuleDelivery)).all() == []


def test_ai_text_is_tidied_into_paragraphs_and_one_item_per_line():
    glued = ("Une porte ouverte suffit parfois. Quelques réflexes : - Verrouillez votre poste. - Portez votre badge. "
             "- Signalez un inconnu. Ce n'est pas une accusation, c'est un coup de main.")
    assert capsules.tidy_text(glued) == ("Une porte ouverte suffit parfois. Quelques réflexes :\n\n- Verrouillez votre poste.\n"
                                         "- Portez votre badge.\n- Signalez un inconnu.\n\nCe n'est pas une accusation, c'est un coup de main.")


def test_a_type_illustration_appears_only_once_its_file_exists(tmp_path, monkeypatch):
    from api.platform_models import Capsule
    capsule = Capsule(organization_id=1, kind="tip", title="Titre", body="Texte")
    monkeypatch.setattr(capsules, "ILLUSTRATIONS", tmp_path)
    assert "/assets/capsules/" not in capsules.render_capsule_email(capsule, "Org")[2]
    (tmp_path / "tip.png").write_bytes(b"png")
    page = capsules.render_capsule_email(capsule, "Org")[2]
    assert '/assets/capsules/tip.png" width="600" alt="Astuce"' in page
