import json
from datetime import timedelta

import bcrypt
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

import api.integrations as integrations
from api.content import content_version
from api.main import create_app
from api.models import NativeAttempt, NativeProgress
from api.platform import hydrate_questions
from api.platform_models import ExamAttempt, Notification, TeamManager
from models import Assignment, Course, Module, Organization, QuizQuestion, Team, User

SECRET = "exam-test-key-" * 4
HEADERS = {"X-Sensi-Request": "1"}
PASSWORD = "Exam-Test!2026"
BLOCKS = {"type": "learning_blocks", "schema_version": 2, "blocks": [{"id": "b1", "kind": "text", "title": "Intro", "body": "Vérifiez l'expéditeur."}]}


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("SENSI_UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("SENSI_SMTP_ENABLED", "false")
    monkeypatch.setenv("SENSI_REMINDERS_ENABLED", "false")
    application = create_app(f"sqlite:///{tmp_path / 'exam.sqlite'}", SECRET, create_tables=True, secure_cookies=False)
    hashed = bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()
    with Session(application.state.engine) as session:
        session.add(Organization(id=1, name="Org", slug="default"))
        session.flush()
        session.add(Team(id=10, name="Team", level=1, organization_id=1))
        session.flush()
        for uid, role, email in [(3, "user", "learner@example.test"), (5, "manager", "manager@example.test")]:
            session.add(User(id=uid, name=role, email=email, role=role, team_id=10 if role == "user" else None,
                             hashed_password=hashed, organization_id=1))
        session.add(User(id=9, name="Super", email="super@example.test", role="superadmin", hashed_password=hashed, organization_id=None))
        session.add(Course(id=1, title="Phishing", category="phishing", status="published", organization_id=1))
        session.flush()
        session.add(Module(id=1, course_id=1, title="Les signaux", content_type="learning_blocks", article_fr=json.dumps(BLOCKS)))
        session.add(Module(id=2, course_id=1, title="Les réflexes", content_type="learning_blocks", article_fr=json.dumps(BLOCKS)))
        session.add(Assignment(course_id=1, team_id=10))
        session.add(TeamManager(team_id=10, user_id=5))
        session.commit()
    yield application
    application.state.engine.dispose()


def login(app, email):
    client = TestClient(app)
    assert client.post("/api/native/login", headers=HEADERS, json={"email": email, "password": PASSWORD}).status_code == 200
    return client


def question(text, answer=0, level=1, module=1):
    return {"question_type": "mcq_single", "question_text": text, "choices": ["Bonne", "Mauvaise"], "correct_answer": answer,
            "explanation_text": "Parce que.", "level": level, "exam_module_id": module}


def finish_modules(app, user_id=3, course_id=1):
    with Session(app.state.engine) as session:
        for module in session.exec(select(Module).where(Module.course_id == course_id)).all():
            hydrate_questions(session, module)
            version = content_version(module)
            session.add(NativeProgress(user_id=user_id, module_id=module.id, content_version=version, completion_pct=100))
            session.add(NativeAttempt(user_id=user_id, module_id=module.id, content_version=version, idempotency_key=f"done-{module.id}",
                                      request_hash="-", response={"result": {"passed": True, "score": 100, "max_score": 0}}))
        session.commit()


def setup_exam(superadmin, count=10, pool=12, **settings):
    rows = [question(f"Question {n}", module=1 + n % 2) for n in range(pool)]
    assert superadmin.post("/api/native/studio/courses/1/exam/questions", headers=HEADERS, json={"questions": rows}).json()["created"] == pool
    response = superadmin.put("/api/native/studio/courses/1/exam", headers=HEADERS,
                              json={"enabled": True, "question_count": count, "max_attempts": 2, **settings})
    assert response.status_code == 200, response.text


def answer_all(learner, state, right=True):
    answers = {str(q["id"]): 0 if right else 1 for q in state["current"]["questions"]}
    return learner.post(f"/api/native/courses/1/exam/attempts/{state['current']['id']}/submit", headers=HEADERS, json={"answers": answers})


def test_final_exam_from_pool_to_certificate(app):
    with login(app, "super@example.test") as superadmin:
        assert superadmin.put("/api/native/studio/courses/1/exam", headers=HEADERS, json={"enabled": True}).status_code == 422  # empty pool
        setup_exam(superadmin)
        dto = superadmin.get("/api/native/studio/courses/1/exam").json()
        assert len(dto["pool"]) == 12 and dto["settings"]["enabled"]
    with login(app, "learner@example.test") as learner:
        course = next(c for c in learner.get("/api/native/courses").json()["courses"] if c["id"] == 1)
        assert course["exam"]["locked"] and course["completion_pct"] == 0
        assert learner.post("/api/native/courses/1/exam/start", headers=HEADERS).status_code == 409  # modules first
        finish_modules(app)
        course = next(c for c in learner.get("/api/native/courses").json()["courses"] if c["id"] == 1)
        assert not course["exam"]["locked"] and course["completion_pct"] == round(200 / 3, 2)  # the exam is one more step
        state = learner.post("/api/native/courses/1/exam/start", headers=HEADERS).json()
        questions = state["current"]["questions"]
        assert len(questions) == 10 and len({q["id"] for q in questions}) == 10
        assert "correct_answer" not in json.dumps(questions) and "explanation" not in json.dumps(questions)
        # Saved as the learner goes, and resumed.
        first = str(questions[0]["id"])
        assert learner.patch(f"/api/native/courses/1/exam/attempts/{state['current']['id']}", headers=HEADERS,
                             json={"answers": {first: 0}}).status_code == 200
        assert learner.patch(f"/api/native/courses/1/exam/attempts/{state['current']['id']}", headers=HEADERS,
                             json={"answers": {first: 7}}).status_code == 422
        assert learner.get("/api/native/courses/1/exam").json()["current"]["answers"] == {first: 0}

        failed = answer_all(learner, state, right=False).json()
        assert failed["last"]["score"] == 0 and not failed["last"]["passed"]
        assert failed["last"]["corrections"] is None and failed["last"]["topics"]  # topics to review, not the answers
        retry = learner.post("/api/native/courses/1/exam/start", headers=HEADERS).json()
        assert {q["id"] for q in retry["current"]["questions"]} != {q["id"] for q in questions} or len(questions) == 12
        out = answer_all(learner, retry, right=False).json()
        assert out["attempts_used"] == 2 and out["last"]["corrections"]  # no attempt left: full corrections
        assert learner.post("/api/native/courses/1/exam/start", headers=HEADERS).status_code == 409
    with login(app, "manager@example.test") as manager:
        member = manager.get("/api/native/manager/members").json()["members"][0]
        assert next(c for c in member["courses"] if c["id"] == 1)["exam"]["attempts_used"] == 2
        assert manager.post("/api/native/manager/members/3/courses/1/exam-attempt", headers=HEADERS).json()["attempts_allowed"] == 3
        insight = manager.get("/api/native/manager/dashboard").json()["exams"][0]
        assert insight["first_try_pass_rate"] == 0 and insight["blocked_count"] == 0
    with login(app, "learner@example.test") as learner:
        state = learner.post("/api/native/courses/1/exam/start", headers=HEADERS).json()
        passed = answer_all(learner, state).json()
        assert passed["passed"] and passed["last"]["score"] == 100 and passed["last"]["corrections"]
        course = next(c for c in learner.get("/api/native/courses").json()["courses"] if c["id"] == 1)
        assert course["completion_pct"] == 100 and course["status"] == "completed"
        history = learner.get("/api/native/history").json()
        assert any(a.get("is_exam") and a["passed"] for a in history["attempts"]) and history["certificates"]
    with Session(app.state.engine) as session:
        assert session.exec(select(Notification).where(Notification.event_key.startswith("certificate:1:"))).first()


def test_time_limit_submits_with_the_saved_answers(app):
    with login(app, "super@example.test") as superadmin:
        setup_exam(superadmin, count=2, pool=2, time_limit_minutes=1)
    finish_modules(app)
    with login(app, "learner@example.test") as learner:
        state = learner.post("/api/native/courses/1/exam/start", headers=HEADERS).json()
        assert 0 < state["current"]["remaining_seconds"] <= 60
        with Session(app.state.engine) as session:
            attempt = session.get(ExamAttempt, state["current"]["id"])
            attempt.deadline_at = attempt.started_at - timedelta(minutes=5)
            session.add(attempt)
            session.commit()
        late = learner.patch(f"/api/native/courses/1/exam/attempts/{state['current']['id']}", headers=HEADERS, json={"answers": {}})
        assert late.status_code == 409
        assert learner.get("/api/native/courses/1/exam").json()["attempts_used"] == 1


def test_thematic_exam_reuses_the_pools_of_its_source_courses(app):
    with login(app, "super@example.test") as superadmin:
        setup_exam(superadmin, count=3, pool=4)
        exam = superadmin.post("/api/native/studio/courses", headers=HEADERS, json={"title": "Certification phishing", "kind": "exam"}).json()["course"]
        assert superadmin.post(f"/api/native/studio/courses/{exam['id']}/publish", headers=HEADERS).status_code == 422  # no source yet
        assert superadmin.put(f"/api/native/studio/courses/{exam['id']}/exam", headers=HEADERS,
                              json={"enabled": True, "question_count": 3, "source_course_ids": [1]}).status_code == 200
        assert superadmin.post(f"/api/native/studio/courses/{exam['id']}/publish", headers=HEADERS).status_code == 200
        assert superadmin.post(f"/api/native/studio/courses/{exam['id']}/modules", headers=HEADERS,
                               json={"title": "M", "content_type": "learning_blocks", "content": BLOCKS}).status_code == 422
    with Session(app.state.engine) as session:
        session.add(Assignment(course_id=exam["id"], team_id=10))
        session.commit()
    with login(app, "learner@example.test") as learner:
        row = next(c for c in learner.get("/api/native/courses").json()["courses"] if c["id"] == exam["id"])
        assert row["kind"] == "exam" and row["exam"]["locked"] and row["exam"]["sources"][0]["id"] == 1
        finish_modules(app)
        state = learner.post(f"/api/native/courses/{exam['id']}/exam/start", headers=HEADERS).json()
        answers = {str(q["id"]): 0 for q in state["current"]["questions"]}
        done = learner.post(f"/api/native/courses/{exam['id']}/exam/attempts/{state['current']['id']}/submit",
                            headers=HEADERS, json={"answers": answers}).json()
        assert done["passed"]
        certificates = learner.get("/api/native/history").json()["certificates"]
        assert any(c["course_id"] == exam["id"] for c in certificates)


def test_exams_travel_with_the_catalogue_and_module_questions_can_be_adopted(app, tmp_path, monkeypatch):
    with Session(app.state.engine) as session:
        session.add(QuizQuestion(organization_id=1, module_id=1, question_text="Ancienne question", question_type="true_false",
                                 correct_answer="true", explanation_text="Oui."))
        session.commit()
    with login(app, "super@example.test") as superadmin:
        assert superadmin.get("/api/native/studio/courses/1/exam").json()["attached_module_questions"] == 1
        assert superadmin.post("/api/native/studio/courses/1/exam/adopt", headers=HEADERS).json()["moved"] == 1
        setup_exam(superadmin, count=3, pool=3)
        exported = superadmin.get("/api/native/superadmin/catalog/export").json()
        course = exported["courses"][0]
        assert len(course["exam_questions"]) == 4 and course["exam"]["enabled"]
        preview = superadmin.post("/api/native/studio/courses/1/exam/preview", headers=HEADERS, json={}).json()
        graded = superadmin.post("/api/native/studio/courses/1/exam/preview", headers=HEADERS,
                                 json={"question_ids": [q["id"] for q in preview["questions"]], "answers": {}}).json()
        assert graded["score"] == 0 and len(graded["corrections"]) == 3
    monkeypatch.setenv("SENSI_UPLOAD_DIR", str(tmp_path / "prod-uploads"))
    prod = create_app(f"sqlite:///{tmp_path / 'prod.sqlite'}", SECRET, create_tables=True, secure_cookies=False)
    with Session(prod.state.engine) as session:
        session.add(Organization(id=1, name="Platform", slug="default"))
        session.add(User(id=9, name="Super", email="super@example.test", role="superadmin", organization_id=None,
                         hashed_password=bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()))
        session.commit()
    with login(prod, "super@example.test") as superadmin:
        imported = superadmin.post("/api/native/superadmin/catalog/import", headers=HEADERS, json={"data": exported, "dry_run": False})
        assert imported.status_code == 200, imported.text
        course_id = superadmin.get("/api/native/studio/courses").json()["courses"][0]["id"]
        dto = superadmin.get(f"/api/native/studio/courses/{course_id}/exam").json()
        assert len(dto["pool"]) == 4 and dto["settings"]["enabled"] and dto["pool"][0]["exam_module_id"]
    prod.state.engine.dispose()


def test_ai_exam_draft_is_validated_and_mapped_to_modules(app, monkeypatch):
    async def fake(conn, system, prompt, schema, name):
        assert name == "exam" and "Module 1: Les réflexes" in prompt
        return json.dumps({"questions": [
            {"type": "mcq_single", "text": "Que vérifier ?", "choices": ["L'expéditeur", "La couleur"], "answers": [0], "answer_bool": False,
             "explanation": "L'adresse trahit l'usurpation.", "level": 1, "module_index": 1},
            {"type": "true_false", "text": "Un lien raccourci est toujours sûr.", "choices": [], "answers": [], "answer_bool": False,
             "explanation": "Il masque la destination.", "level": 2, "module_index": 0},
            {"type": "mcq_single", "text": "", "choices": [], "answers": [], "answer_bool": False, "explanation": "", "level": 1, "module_index": 0}]})
    monkeypatch.setattr(integrations, "call_structured", fake)
    with login(app, "super@example.test") as superadmin:
        assert superadmin.put("/api/native/integration", headers=HEADERS,
                              json={"base_url": "https://ai.example.test/v1", "api_key": "sk-test", "model": "test/model"}).status_code == 200
        job = superadmin.post("/api/native/integration/exam-draft", headers=HEADERS, json={"course_id": 1}).json()["job"]
        import time
        for _ in range(100):
            job = superadmin.get(f"/api/native/integration/jobs/{job['id']}").json()["job"]
            if job["status"] != "running":
                break
            time.sleep(0.05)
        assert job["status"] == "succeeded", job
        questions = job["result"]["questions"]
        assert len(questions) == 2 and questions[0]["exam_module_id"] == 2 and questions[1]["correct_answer"] == "false"
        assert superadmin.post("/api/native/studio/courses/1/exam/questions", headers=HEADERS, json={"questions": questions}).json()["created"] == 2
