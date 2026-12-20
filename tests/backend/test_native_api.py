import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import bcrypt
import pytest
from fastapi.testclient import TestClient
from jose import jwt
from sqlmodel import Session, select

from api.main import COOKIE_NAME, create_app
from api.models import NativeAttempt, NativeProgress
from models import Course, Module, Organization, Progress, QuizAttempt, Team, User
from models.config import GlobalConfig
from models.translation import Translation

SECRET = "test-secret-for-native-api-" * 3
HEADERS = {"X-Sensi-Request": "1"}
PASSWORD = "Testing!Sensi2026"
ORG_ID = 1


@pytest.fixture(scope="session")
def password_hash():
    return bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()


@pytest.fixture
def application(tmp_path, password_hash):
    app = create_app(f"sqlite:///{tmp_path / 'test.sqlite'}", SECRET,
                     create_tables=True, secure_cookies=False)
    slides = {"type": "interactive_slides", "slides": [
        {"title_fr": "Repérer", "title_en": "Recognize", "body_fr": "Un réflexe", "body_en": "A habit",
         "question": {"text_fr": f"Question {i}", "text_en": f"English question {i}",
                      "choices_fr": ["Oui", "Non"], "choices_en": ["Yes", "No"],
                      "correct_index": 0, "explanation_fr": "Explication cachée",
                      "explanation_en": "Hidden explanation"}} for i in range(3)]}
    phishing = {"type": "phishing_sim", "email_from_fr": "Service externe",
        "email_from_en": "External service", "from_is_element": True, "from_is_suspicious": True,
        "from_explanation_fr": "Domaine inattendu", "from_explanation_en": "Unexpected domain",
        "email_subject_fr": "Compte", "email_subject_en": "Account", "subject_is_element": False,
        "body_markup_fr": "Attention [[le lien|suspicious:URL inattendue]] et [[bonjour|safe:Salutation]].",
        "body_markup_en": "Different text\n[[the link|suspicious:Unexpected URL]] [[hello|safe:Greeting]]."}
    with Session(app.state.engine) as session:
        session.add(Organization(id=ORG_ID, name="Test Org", slug="default"))
        session.flush()
        session.add(Team(id=1, name="Learners", level=3, organization_id=ORG_ID))
        session.flush()
        session.add(User(id=1, name="Alice", email="alice@example.test", hashed_password=password_hash, organization_id=ORG_ID, team_id=1))
        session.add(User(id=2, name="Bob", email="bob@example.test", hashed_password=password_hash, organization_id=ORG_ID, team_id=1))
        session.add(User(id=3, name="Disabled", email="disabled@example.test",
                         hashed_password=password_hash, is_active=False, organization_id=ORG_ID, team_id=1))
        session.add(GlobalConfig(organization_id=ORG_ID, min_pass_score=70))
        session.add(Course(id=1, title="Formation", category="passwords", status="published", organization_id=ORG_ID))
        session.add(Course(id=2, title="Secret", category="passwords", status="draft", organization_id=ORG_ID))
        session.add(Course(id=4, title="Invalid course", category="other", status="published", organization_id=ORG_ID))
        session.flush()
        session.add(Module(id=1, course_id=1, title="Mots de passe",
                           content_type="interactive_slides", article_fr=json.dumps(slides)))
        session.add(Module(id=2, course_id=1, title="Phishing",
                           content_type="phishing_sim", article_fr=json.dumps(phishing)))
        session.add(Module(id=3, course_id=2, title="Brouillon",
                           content_type="interactive_slides", article_fr=json.dumps(slides)))
        session.add(Module(id=4, course_id=4, title="Invalide",
                           content_type="interactive_slides", article_fr="{not json"))
        session.flush()
        # The module's own English title is now a Translation row, not a `title_en` sibling
        # column — seed it so lang=en assertions below exercise real translation resolution.
        session.add(Translation(scope="module", scope_id=1, field="title", lang="en",
            value="Passwords", status="reviewed", source_hash=""))
        session.commit()
    yield app
    app.state.engine.dispose()


@pytest.fixture
def client(application):
    with TestClient(application) as client:
        response = client.post("/api/native/login", headers=HEADERS,
                               json={"email": "alice@example.test", "password": PASSWORD})
        assert response.status_code == 200
        yield client


def payload(client, answers=None, module_id=1, **overrides):
    data = client.get(f"/api/native/modules/{module_id}").json()
    value = {"version": data["version"], "revision": data["progress"]["revision"],
             "position": 2 if module_id == 1 else 0,
             "answers": answers if answers is not None else {"slide:0": 0, "slide:1": 0, "slide:2": 0},
             "idempotency_key": "attempt-key-one"}
    value.update(overrides)
    return value


def test_configuration_has_no_implicit_database(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("SENSI_SECRET_KEY", raising=False)
    with pytest.raises(RuntimeError, match="DATABASE_URL"):
        create_app()
    with pytest.raises(RuntimeError, match="SENSI_SECRET_KEY"):
        create_app("sqlite://", "weak")


def test_authentication_and_cookie(client, application):
    assert client.get("/api/native/me").json()["user"]["id"] == 1
    assert "hashed_password" not in client.get("/api/native/me").text
    with TestClient(application) as anonymous:
        assert anonymous.get("/api/native/modules").status_code == 401
        for email in ("alice@example.test", "disabled@example.test"):
            assert anonymous.post("/api/native/login", headers=HEADERS,
                json={"email": email, "password": "wrong"}).status_code == 401
        login = anonymous.post("/api/native/login", headers=HEADERS,
                json={"email": "alice@example.test", "password": PASSWORD})
        assert "HttpOnly" in " ".join(login.headers.get_list("set-cookie"))
        assert "SameSite=lax" in login.headers["set-cookie"]
    with Session(application.state.engine) as session:
        user = session.get(User, 1)
        user.is_active = False
        session.add(user)
        session.commit()
    assert client.get("/api/native/me").status_code == 401


def test_legacy_cookie_and_expired_token(application):
    with TestClient(application) as client:
        token = jwt.encode({"uid": 1, "sub": "alice@example.test", "role": "admin",
            "exp": datetime.now(timezone.utc) + timedelta(hours=1)}, SECRET, algorithm="HS256")
        client.cookies.set("sensi_token", token)
        # Role is refreshed from the database, never trusted from token claims.
        assert client.get("/api/native/me").json()["user"]["role"] == "user"
        expired = jwt.encode({"uid": 1, "exp": datetime.now(timezone.utc) - timedelta(hours=1)},
                             SECRET, algorithm="HS256")
        client.cookies.set("sensi_token", expired)
        assert client.get("/api/native/me").status_code == 401


def test_csrf_and_logout(client):
    assert client.post("/api/native/logout").status_code == 403
    assert client.post("/api/native/logout", headers={**HEADERS, "Origin": "https://evil.test"}).status_code == 403
    assert client.post("/api/native/logout", headers={**HEADERS, "Sec-Fetch-Site": "cross-site"}).status_code == 403
    assert client.post("/api/native/logout", headers=HEADERS).status_code == 204
    assert client.get("/api/native/me").status_code == 401


def test_catalogue_access_language_and_no_answer_leak(client):
    catalogue = client.get("/api/native/modules?lang=en")
    assert catalogue.status_code == 200
    assert [m["id"] for m in catalogue.json()["modules"]] == [1, 2]
    data = client.get("/api/native/modules/1?lang=en").json()
    assert data["title"] == "Passwords"
    assert data["threshold"] == 70
    assert data["content"]["slides"][0]["question"]["choices"] == ["Yes", "No"]
    for secret in ("correct_index", "expected", "Hidden explanation", "Explication cachée"):
        assert secret not in json.dumps(data)
    assert client.get("/api/native/modules/3").status_code == 404
    assert client.get("/api/native/modules/4").status_code == 404
    assert client.get("/api/native/modules/999").status_code == 404
    # "de" is now a supported language (SUPPORTED_LANGUAGES covers ~34 ISO codes, not just fr/en
    # — see api/content.py's LangCode); use a code outside that set to exercise the rejection.
    assert client.get("/api/native/modules?lang=xx").status_code == 422


def test_draft_resume_and_user_isolation(client, application):
    data = payload(client, {"slide:0": 1}, position=1)
    data.pop("idempotency_key")
    saved = client.patch("/api/native/modules/1/progress", json=data, headers=HEADERS)
    assert saved.status_code == 200
    progress = saved.json()["progress"]
    assert 0 < progress["completion_pct"] < 100
    assert progress["revision"] == 1
    assert client.get("/api/native/modules/1").json()["progress"] == progress
    assert client.patch("/api/native/modules/1/progress", json=data, headers=HEADERS).status_code == 409
    with TestClient(application) as bob:
        bob.post("/api/native/login", headers=HEADERS, json={"email": "bob@example.test", "password": PASSWORD})
        assert bob.get("/api/native/modules/1").json()["progress"]["answers"] == {}
    with Session(application.state.engine) as session:
        legacy = session.exec(select(Progress).where(Progress.user_id == 1)).one()
        assert legacy.position == 1
        assert legacy.completion_pct == progress["completion_pct"]


def test_failed_then_passed_server_scoring_and_retry(client, application):
    failed = client.post("/api/native/modules/1/submit", headers=HEADERS,
                         json=payload(client, {"slide:0": 0, "slide:1": 1, "slide:2": 1}))
    assert failed.status_code == 200
    assert failed.json()["result"]["score"] == 33.33
    assert failed.json()["result"]["passed"] is False
    assert failed.json()["progress"]["completion_pct"] == 90
    assert failed.json()["result"]["feedback"][1]["expected"] == 0
    passed = client.post("/api/native/modules/1/submit?lang=en", headers=HEADERS,
                         json=payload(client, idempotency_key="attempt-key-two"))
    assert passed.status_code == 200
    assert passed.json()["result"]["score"] == 100
    assert passed.json()["result"]["feedback"][0]["explanation"] == "Hidden explanation"
    assert passed.json()["progress"]["completion_pct"] == 100
    retry = payload(client, {}, position=0)
    retry.pop("idempotency_key")
    reset = client.patch("/api/native/modules/1/progress", json=retry, headers=HEADERS).json()["progress"]
    assert reset["last_result"] is None and reset["answers"] == {}
    assert reset["completion_pct"] == 100
    with Session(application.state.engine) as session:
        attempts = session.exec(select(QuizAttempt).where(QuizAttempt.user_id == 1)).all()
        assert len(attempts) == 2
        assert [(a.raw_score, a.max_score, a.passed) for a in attempts] == [(1, 3, False), (3, 3, True)]


def test_idempotent_submission(client, application):
    data = payload(client)
    first = client.post("/api/native/modules/1/submit", json=data, headers=HEADERS)
    replay = client.post("/api/native/modules/1/submit", json=data, headers=HEADERS)
    assert first.status_code == replay.status_code == 200
    assert first.json() == replay.json()
    data["answers"]["slide:0"] = 1
    assert client.post("/api/native/modules/1/submit", json=data, headers=HEADERS).status_code == 409
    with Session(application.state.engine) as session:
        assert len(session.exec(select(NativeAttempt)).all()) == 1
        assert len(session.exec(select(QuizAttempt)).all()) == 1
        assert len(session.exec(select(NativeProgress)).all()) == 1


@pytest.mark.parametrize("overrides", [
    {"answers": {"slide:0": 99}}, {"answers": {"slide:0": True}},
    {"answers": {"other-user-question": 0}}, {"answers": {"slide:0": "0"}},
    {"position": -1}, {"position": 999}, {"position": True}, {"position": 0},
])
def test_reject_malformed_and_incomplete_submissions(client, overrides):
    data = payload(client, **overrides)
    assert client.post("/api/native/modules/1/submit", json=data, headers=HEADERS).status_code == 422
    assert client.get("/api/native/modules/1").json()["progress"]["completion_pct"] == 0


def test_content_version_invalidates_progress(client, application):
    data = payload(client)
    assert client.post("/api/native/modules/1/submit", json=data, headers=HEADERS).status_code == 200
    with Session(application.state.engine) as session:
        module = session.get(Module, 1)
        content = json.loads(module.article_fr)
        content["slides"][0]["body_fr"] += " Updated"
        module.article_fr = json.dumps(content)
        session.add(module)
        session.commit()
    changed = client.get("/api/native/modules/1").json()
    assert changed["version"] != data["version"]
    assert changed["progress"]["answers"] == {}
    assert changed["progress"]["last_result"] is None
    assert changed["progress"]["completion_pct"] == 0
    assert client.post("/api/native/modules/1/submit", json=data, headers=HEADERS).status_code == 409
    with Session(application.state.engine) as session:
        assert session.exec(select(Progress)).one().completion_pct == 0


def test_check_answer_grades_one_question_without_leaking_others_or_touching_progress(client):
    data = client.get("/api/native/modules/1").json()
    correct = client.post("/api/native/modules/1/check", headers=HEADERS,
                          json={"version": data["version"], "question_id": "slide:0", "answer": 0})
    assert correct.status_code == 200
    assert correct.json() == {"correct": True, "explanation": "Explication cachée", "expected": 0}
    wrong = client.post("/api/native/modules/1/check", headers=HEADERS,
                        json={"version": data["version"], "question_id": "slide:0", "answer": 1})
    assert wrong.status_code == 200
    assert wrong.json() == {"correct": False, "explanation": "Explication cachée", "expected": 0}
    # Checking never advances progress or reveals another question's answer.
    unchanged = client.get("/api/native/modules/1").json()
    assert unchanged["progress"] == data["progress"]
    assert "slide:1" not in correct.text and "slide:2" not in correct.text


def test_check_answer_rejects_unknown_question_stale_version_and_bad_shape(client):
    data = client.get("/api/native/modules/1").json()
    assert client.post("/api/native/modules/1/check", headers=HEADERS,
                       json={"version": data["version"], "question_id": "slide:99", "answer": 0}).status_code == 404
    assert client.post("/api/native/modules/1/check", headers=HEADERS,
                       json={"version": "stale-version", "question_id": "slide:0", "answer": 0}).status_code == 409
    assert client.post("/api/native/modules/1/check", headers=HEADERS,
                       json={"version": data["version"], "question_id": "slide:0", "answer": 99}).status_code == 422


def test_phishing_ids_stable_between_languages_and_grade(client):
    fr = client.get("/api/native/modules/2?lang=fr").json()["content"]
    en = client.get("/api/native/modules/2?lang=en").json()["content"]
    assert [s["id"] for s in fr["segments"] if s["interactive"]] == ["body:0", "body:1"]
    assert [s["id"] for s in en["segments"] if s["interactive"]] == ["body:0", "body:1"]
    assert "Unexpected URL" not in json.dumps(en)
    answers = {"from": True, "body:0": True, "body:1": False}
    data = payload(client, answers, module_id=2)
    result = client.post("/api/native/modules/2/submit", json=data, headers=HEADERS).json()
    assert result["result"]["score"] == 100


def test_concurrent_progress_uses_revision(client, application):
    original = payload(client, {"slide:0": 0}, position=1)
    original.pop("idempotency_key")
    cookie = client.cookies.get(COOKIE_NAME)
    def save(_):
        with TestClient(application) as browser:
            browser.cookies.set(COOKIE_NAME, cookie)
            return browser.patch("/api/native/modules/1/progress", json=original, headers=HEADERS).status_code
    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(executor.map(save, range(2))) == [200, 409]
    assert client.get("/api/native/modules/1").json()["progress"]["revision"] == 1


def test_native_login_clears_legacy_and_reflex_identity_wins(client, application):
    bob_token = jwt.encode({"uid": 2, "exp": datetime.now(timezone.utc) + timedelta(hours=1)},
                           SECRET, algorithm="HS256")
    client.cookies.set("sensi_token", bob_token)
    assert client.get("/api/native/me").json()["user"]["id"] == 2
    response = client.post("/api/native/login", headers=HEADERS,
                           json={"email": "alice@example.test", "password": PASSWORD})
    cookies = response.headers.get_list("set-cookie")
    assert any("sensi_token=" in cookie and "Max-Age=0" in cookie for cookie in cookies)


def test_english_fallback_and_feedback_language(client, application):
    with Session(application.state.engine) as session:
        module = session.get(Module, 1)
        content = json.loads(module.article_fr)
        content["slides"][0]["question"]["choices_en"] = []
        module.article_fr = json.dumps(content)
        session.add(module)
        session.commit()
    detail = client.get("/api/native/modules/1?lang=en").json()
    assert detail["content"]["slides"][0]["question"]["choices"] == ["Oui", "Non"]
    result = client.post("/api/native/modules/1/submit?lang=fr", json=payload(client), headers=HEADERS)
    assert result.status_code == 200
    feedback = client.get("/api/native/modules/1?lang=en").json()["progress"]["last_result"]["feedback"]
    assert feedback[0]["explanation"] == "Hidden explanation"


def test_simultaneous_idempotent_submissions(client, application):
    data = payload(client)
    cookie = client.cookies.get(COOKIE_NAME)
    def submit(_):
        with TestClient(application) as browser:
            browser.cookies.set(COOKIE_NAME, cookie)
            response = browser.post("/api/native/modules/1/submit", json=data, headers=HEADERS)
            return response.status_code, response.json()
    with ThreadPoolExecutor(max_workers=2) as executor:
        results = list(executor.map(submit, range(2)))
    assert [status for status, _ in results] == [200, 200]
    assert results[0][1] == results[1][1]
    with Session(application.state.engine) as session:
        assert len(session.exec(select(NativeAttempt)).all()) == 1
        assert len(session.exec(select(QuizAttempt)).all()) == 1


def test_zero_question_slides_cannot_certify(client, application):
    with Session(application.state.engine) as session:
        module = session.get(Module, 1)
        content = json.loads(module.article_fr)
        for slide in content["slides"]:
            slide["question"] = None
        module.article_fr = json.dumps(content)
        session.add(module)
        session.commit()
    assert client.get("/api/native/modules/1").status_code == 404


def test_native_activity_replaces_unverified_legacy_completion(client, application):
    with Session(application.state.engine) as session:
        session.add(Progress(user_id=1, module_id=1, completion_pct=100))
        session.commit()
    failed = client.post("/api/native/modules/1/submit", headers=HEADERS,
                         json=payload(client, {"slide:0": 1, "slide:1": 1, "slide:2": 1}))
    assert failed.status_code == 200
    assert failed.json()["progress"]["completion_pct"] == 90
    with Session(application.state.engine) as session:
        assert session.exec(select(Progress)).one().completion_pct == 90
