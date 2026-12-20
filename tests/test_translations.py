"""Multi-language architecture: French canonical content plus the `translations` table."""
import json

import bcrypt
import httpx
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from api.learning_schema import convert_legacy_block, public_learning_content, validate_learning_content
from api.main import create_app
from models import Course, Module, Organization, Team, Translation, User

HEADERS = {"X-Sensi-Request": "1"}
PASSWORD = "Translations-Test!2026"
BASE = "/api/native"


def blocks():
    return [
        {"id": "intro", "kind": "text", "title": "Introduction", "body": "Vérifiez toujours l'expéditeur."},
        {"id": "compare", "kind": "tabs", "title": "Comparer", "items": [
            {"id": "one", "title": "Personnel", "body": "Un accès par personne."},
            {"id": "two", "title": "Partagé", "body": "Un accès pour l'équipe."}]},
        {"id": "cards", "kind": "flashcards", "title": "Réflexes", "cards": [
            {"id": "c1", "front": "Une demande urgente ?", "back": "Vérifier par un canal connu."}]},
        {"id": "case", "kind": "scenario", "title": "Mise en situation", "steps": [
            {"id": "s1", "situation_body": "Un appel demande un code.", "debrief_body": "Ne jamais donner de code.",
             "decisions": [{"id": "d1", "label": "Donner le code", "is_correct": False, "next_step_id": "s2"},
                           {"id": "d2", "label": "Raccrocher", "is_correct": True}]},
            {"id": "s2", "situation_body": "Suite hypothétique.",
             "decisions": [{"id": "e1", "label": "A", "is_correct": True}, {"id": "e2", "label": "B"}]}]},
    ]


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.delenv("SENSI_OLLAMA_URL", raising=False)
    monkeypatch.delenv("SENSI_OLLAMA_MODEL", raising=False)
    monkeypatch.setenv("SENSI_UPLOAD_DIR", str(tmp_path / "uploads"))
    application = create_app(f"sqlite:///{tmp_path / 'i18n.sqlite'}", "translations-test-secret-" * 3,
                             create_tables=True, secure_cookies=False)
    hashed = bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()
    with Session(application.state.engine) as session:
        session.add(Organization(id=1, name="Default", slug="default"))
        session.flush()
        session.add(Team(id=1, name="Learners", level=3, organization_id=1))
        session.flush()
        session.add(User(id=1, email="admin@example.test", name="Admin", role="admin", hashed_password=hashed, organization_id=1))
        session.add(User(id=2, email="learner@example.test", name="Learner", role="user", hashed_password=hashed, organization_id=1, team_id=1))
        session.add(User(id=9, email="super@example.test", name="Super", role="superadmin", hashed_password=hashed, organization_id=None))
        session.add(Course(id=1, title="Hameçonnage", description="Repérer les pièges.", category="phishing",
                           status="published", organization_id=1))
        session.flush()
        session.add(Module(id=1, course_id=1, title="Premiers réflexes", content_type="learning_blocks",
                           article_fr=json.dumps({"type": "learning_blocks", "schema_version": 2, "blocks": blocks()}),
                           article_en="__interactive__"))
        session.commit()
    yield application
    application.state.engine.dispose()


def login(app, email):
    client = TestClient(app)
    assert client.post(f"{BASE}/login", headers=HEADERS, json={"email": email, "password": PASSWORD}).status_code == 200
    return client


def status_of(dashboard, scope, field, block_id=""):
    return next(e for e in dashboard["entries"]
                if e["scope"] == scope and e["field"] == field and e["block_id"] == block_id)


def test_dashboard_lists_every_translatable_field_and_the_catalog_is_superadmin_only(app):
    with login(app, "super@example.test") as superadmin:
        dashboard = superadmin.get(f"{BASE}/studio/courses/1/translations?lang=es").json()
        fields = {(e["scope"], e["block_id"], e["field"]) for e in dashboard["entries"]}
        assert {("course", "", "title"), ("course", "", "description"), ("module", "", "title"),
                ("block", "intro", "body"), ("block", "compare", "items.one.title"),
                ("block", "cards", "cards.c1.back"), ("block", "case", "situation_body"),
                ("block", "case", "choices"), ("block", "case", "debrief_body")} <= fields
        assert dashboard["counts"]["missing"] == len(dashboard["entries"])
        assert superadmin.get(f"{BASE}/studio/courses/1/translations?lang=fr").status_code == 422
        assert superadmin.get(f"{BASE}/studio/courses/1/translations?lang=xx").status_code == 422
    with login(app, "admin@example.test") as admin:
        assert admin.get(f"{BASE}/studio/courses/1/translations?lang=es").status_code == 403
        assert admin.patch(f"{BASE}/studio/translations", headers=HEADERS, json={
            "scope": "course", "scope_id": 1, "field": "title", "lang": "es", "value": "x"}).status_code == 403


def test_corrections_render_for_learners_and_missing_fields_fall_back_to_french(app):
    with login(app, "super@example.test") as superadmin:
        for scope, block_id, field, value in [("module", "", "title", "Primeros reflejos"),
                                              ("block", "intro", "title", "Introducción"),
                                              ("block", "compare", "items.two.body", "Un acceso para el equipo.")]:
            response = superadmin.patch(f"{BASE}/studio/translations", headers=HEADERS, json={
                "scope": scope, "scope_id": 1, "block_id": block_id, "field": field, "lang": "es", "value": value})
            assert response.status_code == 200, response.text
        assert status_of(superadmin.get(f"{BASE}/studio/courses/1/translations?lang=es").json(),
                         "block", "title", "intro")["status"] == "reviewed"
        assert superadmin.patch(f"{BASE}/studio/translations", headers=HEADERS, json={
            "scope": "block", "scope_id": 1, "block_id": "intro", "field": "unknown", "lang": "es",
            "value": "x"}).status_code == 404
    with login(app, "learner@example.test") as learner:
        detail = learner.get(f"{BASE}/modules/1?lang=es").json()
        assert detail["title"] == "Primeros reflejos"
        assert detail["course_title"] == "Hameçonnage"  # no Spanish course title yet: French fallback
        by_id = {block["id"]: block for block in detail["content"]["blocks"]}
        assert by_id["intro"]["title"] == "Introducción"
        assert by_id["intro"]["body"] == "Vérifiez toujours l'expéditeur."
        assert [item["body"] for item in by_id["compare"]["items"]] == ["Un accès par personne.", "Un acceso para el equipo."]
        courses = learner.get(f"{BASE}/courses?lang=es").json()["courses"]
        assert courses[0]["modules"][0]["title"] == "Primeros reflejos"


def test_french_edit_marks_only_dependent_translations_outdated_and_keeps_their_text(app):
    with login(app, "super@example.test") as superadmin:
        for block_id, field in [("intro", "body"), ("intro", "title")]:
            superadmin.patch(f"{BASE}/studio/translations", headers=HEADERS, json={
                "scope": "block", "scope_id": 1, "block_id": block_id, "field": field, "lang": "es", "value": "ES " + field})
        edited = blocks()
        edited[0]["body"] = "Vérifiez l'expéditeur et le lien."
        response = superadmin.patch(f"{BASE}/studio/modules/1", headers=HEADERS, json={
            "title": "Premiers réflexes", "content_type": "learning_blocks",
            "content": {"type": "learning_blocks", "schema_version": 2, "blocks": edited}})
        assert response.status_code == 200, response.text
        dashboard = superadmin.get(f"{BASE}/studio/courses/1/translations?lang=es").json()
        body, title = status_of(dashboard, "block", "body", "intro"), status_of(dashboard, "block", "title", "intro")
        assert body["status"] == "outdated" and body["value"] == "ES body"
        assert title["status"] == "reviewed"
        # A fresh correction after the edit is current again.
        superadmin.patch(f"{BASE}/studio/translations", headers=HEADERS, json={
            "scope": "block", "scope_id": 1, "block_id": "intro", "field": "body", "lang": "es", "value": "ES body v2"})
        assert status_of(superadmin.get(f"{BASE}/studio/courses/1/translations?lang=es").json(),
                         "block", "body", "intro")["status"] == "reviewed"


def test_content_version_ignores_translations_and_language_toggles_but_not_french_edits(app):
    with login(app, "learner@example.test") as learner:
        first = learner.get(f"{BASE}/modules/1?lang=fr").json()
        saved = learner.patch(f"{BASE}/modules/1/progress?lang=fr", headers=HEADERS, json={
            "version": first["version"], "revision": first["progress"]["revision"], "position": 1, "answers": {}})
        assert saved.status_code == 200, saved.text
        spanish = learner.get(f"{BASE}/modules/1?lang=es").json()
        assert spanish["version"] == first["version"]
        assert spanish["progress"]["position"] == 1  # toggling ?lang= must never reset progress
    with login(app, "super@example.test") as superadmin:
        superadmin.patch(f"{BASE}/studio/translations", headers=HEADERS, json={
            "scope": "block", "scope_id": 1, "block_id": "intro", "field": "body", "lang": "es", "value": "ES"})
    with login(app, "learner@example.test") as learner:
        after_translation = learner.get(f"{BASE}/modules/1?lang=es").json()
        assert after_translation["version"] == first["version"] and after_translation["progress"]["position"] == 1
    with Session(app.state.engine) as session:
        module = session.get(Module, 1)
        raw = json.loads(module.article_fr)
        raw["blocks"][0]["body"] = "Nouveau texte."
        module.article_fr = json.dumps(raw)
        session.add(module)
        session.commit()
    with login(app, "learner@example.test") as learner:
        assert learner.get(f"{BASE}/modules/1?lang=es").json()["version"] != first["version"]


def test_generation_uses_one_model_call_per_language_and_stores_generated_rows(app, monkeypatch):
    monkeypatch.setenv("SENSI_OLLAMA_URL", "http://local-model.test:11434")
    monkeypatch.setenv("SENSI_OLLAMA_MODEL", "test-model")
    calls = []
    original = httpx.AsyncClient

    def translate(text, mangle_arrays):
        if text.startswith("["):
            if mangle_arrays:
                return "ES: " + text  # what a careless model might return: no longer a JSON array
            return json.dumps(["ES: " + choice for choice in json.loads(text)])
        return "ES: " + text

    def handler(request):
        body = json.loads(request.content)
        calls.append(body)
        items = json.loads(body["messages"][1]["content"])["items"]
        answer = {"items": [{"path": item["path"], "text": translate(item["text"], len(calls) == 1)} for item in items]}
        return httpx.Response(200, json={"message": {"content": json.dumps(answer)}})

    def scenario_for_learner():
        with login(app, "learner@example.test") as learner:
            response = learner.get(f"{BASE}/modules/1?lang=es")
            assert response.status_code == 200, response.text
            return next(b for b in response.json()["content"]["blocks"] if b["id"] == "case")

    monkeypatch.setattr("api.assistance.httpx.AsyncClient",
                        lambda **kwargs: original(transport=httpx.MockTransport(handler), **kwargs))
    generate = {"scope": "course", "scope_id": 1, "lang": "es"}
    with login(app, "super@example.test") as superadmin:
        assert superadmin.post(f"{BASE}/superadmin/ai/translations/generate", headers=HEADERS,
                               json={**generate, "lang": "fr"}).status_code == 422
        response = superadmin.post(f"{BASE}/superadmin/ai/translations/generate", headers=HEADERS, json=generate)
        assert response.status_code == 200, response.text
        assert len(calls) == 1  # one model call for the whole course, not one per field
        dashboard = superadmin.get(f"{BASE}/studio/courses/1/translations?lang=es").json()
        # The mangled choices array was skipped (still missing); every other field was generated,
        # and the course title and module title did not overwrite each other.
        assert status_of(dashboard, "block", "choices", "case")["status"] == "missing"
        assert dashboard["counts"]["generated"] == len(dashboard["entries"]) - 1
        assert status_of(dashboard, "course", "title")["value"] == "ES: Hameçonnage"
        assert status_of(dashboard, "module", "title")["value"] == "ES: Premiers réflexes"
    scenario = scenario_for_learner()
    assert scenario["question"]["text"] == "ES: Un appel demande un code."
    assert scenario["question"]["choices"] == ["Donner le code", "Raccrocher"]
    with login(app, "super@example.test") as superadmin:
        assert superadmin.post(f"{BASE}/superadmin/ai/translations/generate", headers=HEADERS, json=generate).status_code == 200
        assert superadmin.patch(f"{BASE}/studio/translations", headers=HEADERS, json={
            "scope": "block", "scope_id": 1, "block_id": "case", "field": "choices", "lang": "es",
            "value": json.dumps(["Solo una"])}).status_code == 422
    assert scenario_for_learner()["question"]["choices"] == ["ES: Donner le code", "ES: Raccrocher"]


def test_a_malformed_stored_choices_translation_falls_back_to_french(app):
    with Session(app.state.engine) as session:
        session.add(Translation(scope="block", scope_id=1, block_id="case", field="choices", lang="es",
                                value="not json", status="generated", source_hash="x"))
        session.commit()
    with login(app, "learner@example.test") as learner:
        response = learner.get(f"{BASE}/modules/1?lang=es")
        assert response.status_code == 200, response.text
        scenario = next(b for b in response.json()["content"]["blocks"] if b["id"] == "case")
        assert scenario["question"]["choices"] == ["Donner le code", "Raccrocher"]


def test_scenario_grades_first_step_only_and_hides_correction():
    public, marking, _ = public_learning_content({"type": "learning_blocks", "schema_version": 2, "blocks": blocks()})
    scenario = next(b for b in public["blocks"] if b["id"] == "case")
    assert scenario["question"]["choices"] == ["Donner le code", "Raccrocher"]
    assert marking["case"]["expected"] == 1 and marking["case"]["choices"] == 2
    assert "Suite hypothétique" not in json.dumps(public) and "Ne jamais" not in json.dumps(public)


def test_legacy_block_conversion_preserves_english_as_translations():
    old = {"id": "q", "kind": "scenario", "title_fr": "Situation", "title_en": "Scenario",
           "body_fr": "Que faire ?", "body_en": "What now?", "choices_fr": ["A", "B"], "choices_en": ["X", "Y"],
           "correct_answer": 1, "explanation_fr": "Parce que.", "explanation_en": "Because."}
    new, english = convert_legacy_block(old)
    validate_learning_content({"type": "learning_blocks", "schema_version": 2, "blocks": [new]})
    assert [d["is_correct"] for d in new["steps"][0]["decisions"]] == [False, True]
    assert english == {"title": "Scenario", "situation_body": "What now?", "debrief_body": "Because.",
                       "choices": json.dumps(["X", "Y"])}
    cards, cards_english = convert_legacy_block({"id": "f", "kind": "flashcards", "title_fr": "T", "cards": [
        {"front_fr": "Recto", "front_en": "Front", "back_fr": "Verso", "back_en": "Back"}]})
    assert cards["cards"] == [{"id": "f-card-0", "front": "Recto", "back": "Verso"}]
    assert cards_english == {"cards.f-card-0.front": "Front", "cards.f-card-0.back": "Back"}
