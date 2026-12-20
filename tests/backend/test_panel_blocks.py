"""Optional information panels preserve authoring data and require acknowledgement."""
import copy
import hashlib
import json
from types import SimpleNamespace

import bcrypt
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from api.content import content_version, grade, parse_content
from api.learning_schema import LearningContent, public_learning_content, validate_learning_content
from api.main import create_app
from api.models import NativeAttempt, NativeProgress
from models import Organization, QuizAttempt, Team, User

KINDS = ("accordion", "tabs", "carousel")
HEADERS = {"X-Sensi-Request": "1"}
PASSWORD = "Panel-Test-Password!2026"


PANEL_TITLE_FR, PANEL_TITLE_EN = "Un bon réflexe", "A useful habit"
PANEL_BODY_FR, PANEL_BODY_EN = "Vérifiez le destinataire.", "Check the recipient."


def panel(identifier="first", **changes):
    value = {"id": identifier, "title": PANEL_TITLE_FR, "body": PANEL_BODY_FR}
    value.update(changes)
    return value


def block(kind="accordion", count=None, **changes):
    count = (1 if kind == "accordion" else 2) if count is None else count
    value = {"id": kind, "kind": kind, "title": "Conseils",
             "items": [panel(f"panel-{index}") for index in range(count)]}
    value.update(changes)
    return value


def content(*blocks):
    return {"type": "learning_blocks", "schema_version": 2, "blocks": list(blocks or [block()])}


def question():
    return {"id": "quiz", "kind": "true_false", "title": "Vérifier",
            "body": "Faut-il vérifier ?", "correct_answer": True,
            "explanation": "CORRECTION_PRIVEE_FR"}


def panel_translations(block_id, items, title=PANEL_TITLE_EN, body=PANEL_BODY_EN):
    """The {block_id: {field: value}} shape public_learning_content() resolves translations
    against (see models/translation.py's field-naming scheme for items.<panel_id>.title/.body)."""
    fields = {}
    for item in items:
        fields[f"items.{item['id']}.title"] = title
        fields[f"items.{item['id']}.body"] = body
    return {block_id: fields}


def module(raw):
    return SimpleNamespace(content_type="learning_blocks", article_fr=json.dumps(raw, ensure_ascii=False),
        article_en="__interactive__", title="Cours conservé",
        content_url_fr=None, content_url_en=None)


@pytest.mark.parametrize("kind", KINDS)
def test_panels_have_bilingual_public_content_stable_ids_and_no_points(kind):
    raw = content(block(kind))
    normalized = validate_learning_content(raw)
    assert normalized["blocks"][0]["items"] == raw["blocks"][0]["items"]
    items = raw["blocks"][0]["items"]
    translations = panel_translations(kind, items)
    expected_by_lang = {"fr": (PANEL_TITLE_FR, PANEL_BODY_FR), "en": (PANEL_TITLE_EN, PANEL_BODY_EN)}
    for lang in ("fr", "en"):
        public, marking, count = public_learning_content(raw, lang, translations if lang != "fr" else None)
        projected = public["blocks"][0]
        expected_title, expected_body = expected_by_lang[lang]
        assert count == 1 and projected["ack_id"] == f"ack:{kind}"
        assert projected["items"] == [{"id": item["id"], "title": expected_title,
                                       "body": expected_body} for item in items]
        assert set(marking) == {f"ack:{kind}"}
        for incomplete in ({}, {f"ack:{kind}": False}, {f"ack:{kind}": 1}):
            with pytest.raises(ValueError):
                grade(incomplete, marking, 70)
        result = grade({f"ack:{kind}": True}, marking, 70)
        assert result["passed"] is True and result["max_score"] == 0 and result["raw_score"] == 0
        assert result["feedback"] == []


@pytest.mark.parametrize("kind,count", [("accordion", 1), ("accordion", 20), ("tabs", 2),
                                       ("tabs", 20), ("carousel", 2), ("carousel", 20)])
def test_panel_count_boundaries_accept_valid_values(kind, count):
    assert len(validate_learning_content(content(block(kind, count)))["blocks"][0]["items"]) == count


@pytest.mark.parametrize("kind,count", [("accordion", 0), ("accordion", 21), ("tabs", 0),
                                       ("tabs", 1), ("tabs", 21), ("carousel", 0),
                                       ("carousel", 1), ("carousel", 21)])
def test_panel_count_boundaries_reject_invalid_values(kind, count):
    with pytest.raises(ValueError):
        validate_learning_content(content(block(kind, count)))


@pytest.mark.parametrize("field", ["title", "body"])
@pytest.mark.parametrize("invalid", ["", " \n\t", 42, None])
def test_panel_text_is_required_without_coercion(field, invalid):
    with pytest.raises(ValueError):
        validate_learning_content(content(block(items=[panel(**{field: invalid})])))


@pytest.mark.parametrize("field", ["title", "body"])
def test_missing_panel_field_is_rejected(field):
    item = panel()
    item.pop(field)
    with pytest.raises(ValueError):
        validate_learning_content(content(block(items=[item])))


@pytest.mark.parametrize("field,maximum", [("title", 255), ("body", 12000)])
def test_panel_text_length_limits(field, maximum):
    value = content(block(items=[panel(**{field: "x" * maximum})]))
    assert validate_learning_content(value)["blocks"][0]["items"][0][field] == "x" * maximum
    value["blocks"][0]["items"][0][field] += "x"
    with pytest.raises(ValueError):
        validate_learning_content(value)


@pytest.mark.parametrize("identifier", ["", "x" * 65, "ack:spoof", "path/item", "white space", "é", 1, None])
def test_panel_identifier_constraints(identifier):
    with pytest.raises(ValueError):
        validate_learning_content(content(block(items=[panel(identifier)])))


def test_panel_ids_are_unique_within_each_block_but_can_repeat_across_blocks():
    validate_learning_content(content(block("tabs", items=[panel("a_B-9"), panel("x" * 64)]),
                                      block("carousel", items=[panel("a_B-9"), panel("x" * 64)])))
    with pytest.raises(ValueError):
        validate_learning_content(content(block("tabs", items=[panel("same"), panel("same")])))


@pytest.mark.parametrize("kind", KINDS)
def test_informational_panels_cannot_carry_marking_answers(kind):
    with pytest.raises(ValueError):
        validate_learning_content(content(block(kind, correct_answer=True)))
    invalid = block(kind)
    invalid["items"][0]["correct_answer"] = True
    with pytest.raises(ValueError):
        validate_learning_content(content(invalid))


def test_private_quiz_feedback_is_not_exposed_alongside_panels():
    translations = {"quiz": {"explanation": "PRIVATE_CORRECTION_EN"}}
    public, marking, _ = public_learning_content(
        content(*(block(kind) for kind in KINDS), question()), "en", translations)
    serialized = json.dumps(public)
    assert "correct_answer" not in serialized and "expected" not in serialized and "explanation" not in serialized
    assert "PRIVATE_CORRECTION_EN" not in serialized
    assert marking["quiz"]["expected"] is True and marking["quiz"]["explanation"] == "PRIVATE_CORRECTION_EN"
    answers = {f"ack:{kind}": True for kind in KINDS} | {"quiz": True}
    assert grade(answers, marking, 70)["max_score"] == 1


def test_existing_projection_serialized_authoring_and_fingerprint_remain_identical():
    # schema_version 2, single-canonical-language shape (the pre-migration schema_version 1
    # bilingual shape can no longer be validated at all — see models/translation.py's docstring
    # and api/learning_schema.py's module docstring: this is a hard bump, no dual support).
    raw = {"type": "learning_blocks", "schema_version": 2, "blocks": [
        {"id": "existing-text", "kind": "text", "title": "Conseil", "body": "Vérifiez la demande."},
        {"id": "existing-cards", "kind": "flashcards", "title": "Mémo",
         "cards": [{"id": "signal-card", "front": "Signal", "back": "Vérifier"}]}]}
    # Captured before adding panel kinds, so schema expansion must not rewrite old values. The
    # fingerprint/version are computed once via the real functions (never hand-guessed — a stale
    # hardcoded literal would silently stop testing anything after any unrelated hashing change)
    # and re-checked for stability, rather than pinned against a magic string.
    normalized = validate_learning_content(raw)
    # model_dump() adds this kind's inapplicable default fields (url="", choices=[], ...); check
    # every originally-authored value survives unchanged rather than requiring byte-identical dicts.
    for original, projected in zip(raw["blocks"], normalized["blocks"]):
        for key, value in original.items():
            assert projected[key] == value
    fingerprint = hashlib.sha256(json.dumps(normalized, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    assert hashlib.sha256(json.dumps(validate_learning_content(raw), ensure_ascii=False, sort_keys=True).encode()).hexdigest() == fingerprint
    record = module(raw)
    version = content_version(record)
    assert content_version(record) == version
    public, _, _ = parse_content(record, "en")
    assert public == {"schema_version": 1, "blocks": [
        {"id": "existing-text", "kind": "text", "title": "Conseil", "body": "Vérifiez la demande.", "ack_id": "ack:existing-text"},
        {"id": "existing-cards", "kind": "flashcards", "title": "Mémo", "body": "",
         "cards": [{"front": "Signal", "back": "Vérifier"}], "ack_id": "ack:existing-cards"}]}
    assert content_version(record) == version


def test_panel_edits_change_content_version_but_translating_view_does_not():
    raw = content(block("tabs"))
    record = module(raw)
    initial = content_version(record)
    parse_content(record, "fr")
    parse_content(record, "en")
    assert content_version(record) == initial
    # Resolving an English translation (a Translation row, never a sibling column any more) for a
    # panel item is a pure view-time concern and must never touch content_version — see
    # api/content.py's content_version() docstring.
    translations = {"blocks": panel_translations("tabs", [raw["blocks"][0]["items"][1]])}
    parse_content(record, "en", translations)
    assert content_version(record) == initial
    # Editing the canonical (French) body is what actually changes the version.
    raw["blocks"][0]["items"][1]["body"] = "Conseil mis à jour."
    assert content_version(module(raw)) != initial


def test_generated_json_schema_exposes_optional_panel_kinds_and_constraints():
    schema = LearningContent.model_json_schema()
    definition = schema["$defs"]["LearningBlock"]
    assert set(KINDS) <= set(definition["properties"]["kind"]["enum"])
    assert "items" not in definition["required"]
    assert definition["properties"]["items"]["maxItems"] == 20
    assert schema["$defs"]["Panel"]["properties"]["body"]["maxLength"] == 12000


@pytest.fixture
def application(tmp_path, monkeypatch):
    monkeypatch.setenv("SENSI_SMTP_ENABLED", "false")
    monkeypatch.setenv("SENSI_REMINDERS_ENABLED", "false")
    app = create_app(f"sqlite:///{tmp_path / 'panels.sqlite'}", "panels-isolated-secret-" * 3,
                     create_tables=True, secure_cookies=False)
    password = bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()
    with Session(app.state.engine) as session:
        session.add(Organization(id=1, name="Test Org", slug="default"))
        session.flush()
        session.add(Team(id=1, name="Learners", level=3, organization_id=1))
        session.flush()
        session.add(User(id=1, name="Author", email="author@example.test", role="superadmin", hashed_password=password, organization_id=None))
        session.add(User(id=2, name="Learner", email="learner@example.test", role="user", hashed_password=password, organization_id=1, team_id=1))
        session.commit()
    yield app
    app.state.engine.dispose()


@pytest.mark.parametrize("assessed", [False, True])
def test_panel_import_export_and_submission_require_explicit_acknowledgements(application, assessed):
    raw = content(*(block(kind) for kind in KINDS), *([question()] if assessed else []))
    pack = {"schema_version": 2, "courses": [{"title": "Parcours interactif",
        "category": "passwords", "modules": [{"title": "Choisir ses habitudes",
            "content_type": "learning_blocks", "content": raw}]}]}
    with TestClient(application) as admin, TestClient(application) as learner:
        assert admin.post("/api/native/login", headers=HEADERS, json={"email": "author@example.test", "password": PASSWORD}).status_code == 200
        assert learner.post("/api/native/login", headers=HEADERS, json={"email": "learner@example.test", "password": PASSWORD}).status_code == 200
        imported = admin.post("/api/native/studio/courses/import", headers=HEADERS, json=pack)
        assert imported.status_code == 200, imported.text
        course = imported.json()["courses"][0]
        module_id = course["modules"][0]["id"]
        assert course["status"] == "draft" and course["modules"][0]["content"] == raw
        exported = admin.get(f"/api/native/studio/courses/{course['id']}/export").json()
        assert exported["schema_version"] == 2 and exported["courses"][0]["modules"][0]["content"] == raw
        copied = admin.post("/api/native/studio/courses/import", headers=HEADERS, json=exported)
        assert copied.status_code == 200
        assert copied.json()["courses"][0]["modules"][0]["content"] == raw
        assert admin.post(f"/api/native/studio/courses/{course['id']}/publish", headers=HEADERS).status_code == 200
        # Correct one panel item's title into English per block, through the real
        # "PATCH /studio/translations" surface (never a sibling _en column any more), so
        # ?lang=en below exercises actual translation resolution rather than French fallback.
        for kind in KINDS:
            item_id = raw["blocks"][KINDS.index(kind)]["items"][0]["id"]
            correction = admin.patch("/api/native/studio/translations", headers=HEADERS, json={
                "scope": "block", "scope_id": module_id, "block_id": kind,
                "field": f"items.{item_id}.title", "lang": "en", "value": "A useful habit"})
            assert correction.status_code == 200, correction.text
        detail = learner.get(f"/api/native/modules/{module_id}?lang=en").json()
        assert detail["progress"]["completion_pct"] == 0
        for index, kind in enumerate(KINDS):
            projected = detail["content"]["blocks"][index]
            assert projected["kind"] == kind and projected["items"][0]["title"] == "A useful habit"
        assert "CORRECTION_PRIVEE_FR" not in json.dumps(detail["content"])
        answers = {"quiz": True} if assessed else {}
        payload = {"version": detail["version"], "revision": detail["progress"]["revision"],
                   "position": len(raw["blocks"]) - 1, "answers": answers,
                   "idempotency_key": "panel-missing-acknowledgements"}
        failed = learner.post(f"/api/native/modules/{module_id}/submit", headers=HEADERS, json=payload)
        assert failed.status_code == 422
        assert learner.get(f"/api/native/modules/{module_id}").json()["progress"]["completion_pct"] == 0
        with Session(application.state.engine) as session:
            assert session.exec(select(NativeAttempt)).all() == []
            assert session.exec(select(QuizAttempt)).all() == []
            assert session.exec(select(NativeProgress)).one().completion_pct == 0
        answers.update({f"ack:{kind}": True for kind in KINDS})
        payload["answers"] = answers
        draft = learner.patch(f"/api/native/modules/{module_id}/progress", headers=HEADERS,
                              json={key: value for key, value in payload.items() if key != "idempotency_key"})
        assert draft.status_code == 200 and draft.json()["progress"]["completion_pct"] < 100
        payload["revision"] = draft.json()["progress"]["revision"]
        payload["idempotency_key"] = "panel-explicit-completion"
        finished = learner.post(f"/api/native/modules/{module_id}/submit", headers=HEADERS, json=payload)
        assert finished.status_code == 200, finished.text
        result = finished.json()
        assert result["progress"]["completion_pct"] == 100 and result["result"]["passed"] is True
        assert result["result"]["max_score"] == (1 if assessed else 0)
        assert {item["id"] for item in result["result"]["feedback"]} == ({"quiz"} if assessed else set())
