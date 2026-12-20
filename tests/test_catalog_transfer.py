import copy
import json

import bcrypt
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from api.main import create_app
from models import Course, Module, Organization, User
from models.translation import Translation
from tests.test_simulations import CHAT

SECRET = "catalog-transfer-key-" * 4
HEADERS = {"X-Sensi-Request": "1"}
PASSWORD = "Catalog-Test!2026"
BLOCKS = {"type": "learning_blocks", "schema_version": 2, "blocks": [
    {"id": "intro", "kind": "text", "title": "Introduction", "body": "Un contenu utile."}]}


def instance(tmp_path, name, monkeypatch, catalogue=True):
    monkeypatch.setenv("SENSI_UPLOAD_DIR", str(tmp_path / (name + "-uploads")))
    monkeypatch.setenv("SENSI_SMTP_ENABLED", "false")
    monkeypatch.setenv("SENSI_REMINDERS_ENABLED", "false")
    app = create_app(f"sqlite:///{tmp_path / (name + '.sqlite')}", SECRET, create_tables=True, secure_cookies=False)
    with Session(app.state.engine) as session:
        session.add(Organization(id=1, name="Platform", slug="default"))
        session.add(User(id=9, name="Super", email="super@example.test", role="superadmin", organization_id=None,
                         hashed_password=bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()))
        if catalogue:
            session.add(Course(id=1, title="Phishing", category="phishing", status="published", organization_id=1))
            session.add(Course(id=2, title="Fraude", category="social_engineering", status="published", kind="simulation", organization_id=1))
            session.flush()
            session.add(Module(id=1, course_id=1, title="Les bases", content_type="learning_blocks", article_fr=json.dumps(BLOCKS)))
            session.add(Module(id=2, course_id=2, title="Chat", content_type="simulation", article_fr=json.dumps(CHAT)))
        session.commit()
    client = TestClient(app)
    assert client.post("/api/native/login", headers=HEADERS, json={"email": "super@example.test", "password": PASSWORD}).status_code == 200
    return app, client


def translate(client, scope, scope_id, block_id, field, value):
    assert client.patch("/api/native/studio/translations", headers=HEADERS, json={
        "scope": scope, "scope_id": scope_id, "block_id": block_id, "field": field, "lang": "en", "value": value}).status_code == 200


@pytest.fixture
def staging(tmp_path, monkeypatch):
    app, client = instance(tmp_path, "staging", monkeypatch)
    translate(client, "course", 1, "", "title", "Phishing basics")
    translate(client, "block", 1, "intro", "body", "Useful content.")
    translate(client, "block", 2, "request-verify", "label", "Check their identity")
    yield client
    client.close()
    app.state.engine.dispose()


def test_catalogue_moves_to_another_instance_with_its_translations(staging, tmp_path, monkeypatch):
    exported = staging.get("/api/native/superadmin/catalog/export").json()
    assert exported["schema_version"] == 3 and len(exported["courses"]) == 2
    simulation = next(course for course in exported["courses"] if course["kind"] == "simulation")
    assert simulation["uid"] and simulation["translations"][0]["block_id"] == "request-verify"
    assert len(staging.get("/api/native/superadmin/catalog/export?kind=simulation").json()["courses"]) == 1

    app, prod = instance(tmp_path, "prod", monkeypatch, catalogue=False)
    preview = prod.post("/api/native/superadmin/catalog/import", headers=HEADERS, json={"data": exported}).json()
    assert preview["dry_run"] and [c["title"] for c in preview["plan"]["create"]] == ["Phishing", "Fraude"]
    with Session(app.state.engine) as session:
        assert session.exec(select(Course)).all() == []  # the preview writes nothing

    applied = prod.post("/api/native/superadmin/catalog/import", headers=HEADERS, json={"data": exported, "dry_run": False}).json()
    assert applied["plan"]["translations"] == 3 and applied["plan"]["skipped_translations"] == 0
    with Session(app.state.engine) as session:
        courses = {course.title: course for course in session.exec(select(Course)).all()}
        assert courses["Fraude"].status == "published" and courses["Fraude"].kind == "simulation"
        assert courses["Fraude"].uid == simulation["uid"]
        rows = session.exec(select(Translation)).all()
        assert {row.value for row in rows} == {"Phishing basics", "Useful content.", "Check their identity"}
        assert {row.status for row in rows} == {"reviewed"}

    # Importing again updates the same courses; a changed French text turns its translation outdated.
    changed = copy.deepcopy(exported)
    block_course = next(course for course in changed["courses"] if course["kind"] == "course")
    block_course["modules"][0]["content"]["blocks"][0]["body"] = "Un contenu revu."
    again = prod.post("/api/native/superadmin/catalog/import", headers=HEADERS, json={"data": changed, "dry_run": False}).json()
    assert len(again["plan"]["update"]) == 2 and again["plan"]["create"] == []
    with Session(app.state.engine) as session:
        assert len(session.exec(select(Course)).all()) == 2
        body = session.exec(select(Translation).where(Translation.field == "body")).one()
        assert body.status == "outdated" and body.value == "Useful content."
        assert session.exec(select(Translation).where(Translation.field == "label")).one().status == "reviewed"
    prod.close()
    app.state.engine.dispose()


def test_a_course_without_uid_is_matched_by_title_and_kind(staging, tmp_path, monkeypatch):
    exported = staging.get("/api/native/superadmin/catalog/export").json()
    for course in exported["courses"]:
        course.pop("uid")
    app, prod = instance(tmp_path, "prod", monkeypatch)  # same titles, seeded independently
    plan = prod.post("/api/native/superadmin/catalog/import", headers=HEADERS, json={"data": exported}).json()["plan"]
    assert len(plan["update"]) == 2 and plan["create"] == []
    broken = copy.deepcopy(exported)
    broken["courses"][1]["modules"][0]["content"]["nodes"][1]["actions"][0]["next_node_id"] = "request"  # a loop
    assert prod.post("/api/native/superadmin/catalog/import", headers=HEADERS, json={"data": broken}).status_code == 422
    prod.close()
    app.state.engine.dispose()
