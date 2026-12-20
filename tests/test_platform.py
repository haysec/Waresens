import json
import re
from datetime import date, timedelta
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qs, urlsplit

import bcrypt
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from api.main import create_app
from api.platform_models import EmailOutbox, Notification, QuestionVersion, TeamManager
from models import ActivityLog, Assignment, Course, Module, Organization, Progress, QuizAttempt, Team, User

ORG_ID = 1

SECRET = "platform-test-key-" * 4
HEADERS = {"X-Sensi-Request": "1"}
PASSWORD = "Platform-Test!2026"


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("SENSI_UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("SENSI_SMTP_ENABLED", "false")
    monkeypatch.setenv("SENSI_REMINDERS_ENABLED", "false")
    application = create_app(f"sqlite:///{tmp_path / 'platform.sqlite'}", SECRET,
                             create_tables=True, secure_cookies=False)
    hashed = bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()
    with Session(application.state.engine) as session:
        session.add(Organization(id=ORG_ID, name="Test Org", slug="default"))
        session.flush()
        for uid, role, name in [(1,"admin","Admin"),(2,"manager","Manager"),(3,"user","Learner"),(4,"user","Other"),(5,"manager","Second manager")]:
            session.add(User(id=uid, name=name, email=f"user{uid}@example.test", role=role, hashed_password=hashed, organization_id=ORG_ID))
        session.add(User(id=9, name="Superadmin", email="user9@example.test", role="superadmin", hashed_password=hashed, organization_id=None))
        session.flush()
        session.add(Team(id=10, name="First team", organization_id=ORG_ID))
        session.add(Team(id=20, name="Other team", organization_id=ORG_ID))
        session.flush()
        session.add(TeamManager(team_id=10, user_id=2))
        session.add(TeamManager(team_id=20, user_id=5))
        session.get(User, 3).team_id = 10
        session.get(User, 4).team_id = 20
        for cid, status in [(1,"draft"),(2,"published"),(3,"published")]:
            session.add(Course(id=cid, title=f"Cours {cid}", category="phishing", status=status, organization_id=ORG_ID))
        session.flush()
        for mid in (1,2,3):
            session.add(Module(id=mid, course_id=mid, title=f"Article {mid}",
                               content_type="article", article_fr="Un contenu pédagogique utile.", article_en="Useful learning content."))
        session.add(Assignment(course_id=2, team_id=10, deadline=date.today()-timedelta(days=1)))
        session.add(Assignment(course_id=3, team_id=20, deadline=date.today()-timedelta(days=1)))
        session.commit()
    yield application
    application.state.engine.dispose()


@pytest.fixture
def admin(app):
    with TestClient(app) as client:
        assert client.post("/api/native/login", headers=HEADERS,
                           json={"email":"user1@example.test","password":PASSWORD}).status_code == 200
        yield client


@pytest.fixture
def superadmin(app):
    with TestClient(app) as client:
        assert client.post("/api/native/login", headers=HEADERS,
                           json={"email":"user9@example.test","password":PASSWORD}).status_code == 200
        yield client


def login(app, uid):
    client = TestClient(app)
    response = client.post("/api/native/login", headers=HEADERS,
                           json={"email":f"user{uid}@example.test","password":PASSWORD})
    assert response.status_code == 200
    return client


def test_rbac_manager_scope_and_reports(admin, app):
    with login(app, 2) as manager:
        assert manager.get("/api/native/admin/users").status_code == 403
        assert manager.get("/api/native/admin/outbox").status_code == 403
        assert manager.post("/api/native/studio/courses/1/publish",headers=HEADERS).status_code == 403
        members = manager.get("/api/native/manager/members").json()["members"]
        assert [member["id"] for member in members] == [3]
        assert members[0]["status"] == "late"
        assert manager.get("/api/native/manager/dashboard").json()["overdue_count"] == 1
        report = manager.get("/api/native/manager/report.csv")
        assert "Learner" in report.text and "user4@example.test" not in report.text
        assert manager.get("/api/native/manager/report.pdf").content.startswith(b"%PDF")
        assert manager.post("/api/native/manager/reminders",headers=HEADERS,json={"user_id":4}).status_code == 404
    with login(app, 3) as learner:
        assert learner.get("/api/native/manager/members").status_code == 403
        assert learner.get("/api/native/admin/courses").status_code == 403
    assert admin.get("/api/native/admin/dashboard").json()["members_count"] == 2


def test_user_csv_validation_partial_import_and_last_admin(admin, app):
    source = "email,name,role,lang\nnew@example.test,New User,user,en\ninvalid,No,user,fr\nnew@example.test,Duplicate,user,fr\n"
    preview = admin.post("/api/native/admin/users/import",headers=HEADERS,json={"csv":source,"dry_run":True}).json()
    assert len(preview["valid"]) == 1 and len(preview["errors"]) == 2 and preview["created"] == 0
    response = admin.post("/api/native/admin/users/import",headers=HEADERS,
                          json={"csv":source,"dry_run":False,"allow_partial":True}).json()
    assert response["created"] == 1
    assert "hashed_password" not in admin.get("/api/native/admin/users").text
    assert admin.patch("/api/native/admin/users/1",headers=HEADERS,json={"role":"user"}).status_code == 409
    with Session(app.state.engine) as session:
        invite = session.exec(select(EmailOutbox)).one()
        assert "token=" in invite.body
        assert session.exec(select(User).where(User.email == "new@example.test")).one().lang == "en"


def test_course_authoring_publish_idempotence_preview_and_export(superadmin, app):
    assert superadmin.post("/api/native/studio/courses/1/publish",headers=HEADERS).status_code == 200
    assert superadmin.post("/api/native/studio/courses/1/publish",headers=HEADERS).status_code == 200
    with Session(app.state.engine) as session:
        assert len(session.exec(select(ActivityLog).where(ActivityLog.action == "admin.course.publish")).all()) == 1
    course = superadmin.post("/api/native/studio/courses",headers=HEADERS,
                       json={"title":"Nouveau", "category":"passwords"}).json()["course"]
    assert course["status"] == "draft"
    assert superadmin.post(f"/api/native/studio/courses/{course['id']}/publish",headers=HEADERS).status_code == 422
    module = superadmin.post(f"/api/native/studio/courses/{course['id']}/modules",headers=HEADERS,
                        json={"title":"Lire", "content_type":"article", "article_fr":"Contenu"}).json()["module"]
    preview = superadmin.get(f"/api/native/studio/modules/{module['id']}/preview").json()
    assert preview["preview"] and "blocks" in preview["content"]
    assert superadmin.post(f"/api/native/studio/courses/{course['id']}/publish",headers=HEADERS).status_code == 200
    exported = superadmin.get(f"/api/native/studio/courses/{course['id']}/export").json()
    imported = superadmin.post("/api/native/studio/courses/import",headers=HEADERS,json=exported)
    assert imported.status_code == 200, imported.text
    assert imported.json()["courses"][0]["status"] == "draft"
    assert superadmin.post(f"/api/native/studio/courses/{course['id']}/reorder",headers=HEADERS,
                      json={"module_ids":[999]}).status_code == 422
    assert superadmin.post(f"/api/native/studio/courses/{course['id']}/archive",headers=HEADERS).status_code == 200
    assert superadmin.post(f"/api/native/studio/courses/{course['id']}/restore",headers=HEADERS).json()["course"]["status"] == "draft"


def test_invalid_published_content_cannot_replace_valid_module(admin, superadmin):
    response = superadmin.patch("/api/native/studio/modules/2",headers=HEADERS,
        json={"title":"Bad", "content_type":"video", "content_url_fr":"javascript:alert(1)"})
    assert response.status_code == 422
    assert admin.get("/api/native/admin/courses/2").json()["course"]["modules"][0]["content_type"] == "article"


def test_questions_version_and_private_marking(superadmin, app):
    payload = {"module_id":2,"question_text":"Choisissez", "question_type":"mcq_multiple",
               "choices":["A","B","C"], "correct_answer":[0,2],
               "explanation_text":"Correction privée", "score":3}
    response = superadmin.post("/api/native/studio/questions",headers=HEADERS,json=payload)
    assert response.status_code == 200, response.text
    question = response.json()["question"]
    with login(app,3) as learner:
        detail = learner.get("/api/native/modules/2").json()
        assert "Correction privée" not in json.dumps(detail, ensure_ascii=False)
        assert len(detail["content"]["blocks"]) == 2
        old_version = detail["version"]
        payload["correct_answer"] = [1]
        assert superadmin.patch(f"/api/native/studio/questions/{question['id']}",headers=HEADERS,json=payload).status_code == 200
        assert learner.get("/api/native/modules/2").json()["version"] != old_version
    assert len(superadmin.get(f"/api/native/studio/questions/{question['id']}/versions").json()["versions"]) == 2
    payload["correct_answer"] = [True]
    assert superadmin.post("/api/native/studio/questions",headers=HEADERS,json=payload).status_code == 422


def test_assignments_notifications_reminders_deduplicated(admin, app):
    payload={"course_id":1,"team_id":10,"deadline":date.today().isoformat(),"is_mandatory":True}
    first=admin.post("/api/native/admin/assignments",headers=HEADERS,json=payload)
    second=admin.post("/api/native/admin/assignments",headers=HEADERS,json=payload)
    assert first.status_code == second.status_code == 200
    assert first.json()["assignment"]["id"] == second.json()["assignment"]["id"]
    admin.post("/api/native/admin/reminders/run",headers=HEADERS)
    admin.post("/api/native/admin/reminders/run",headers=HEADERS)
    with login(app,3) as learner:
        notices=learner.get("/api/native/notifications").json()["notifications"]
        ids=[row["event_key"] for row in notices]
        assert len(ids)==len(set(ids))
        nid=notices[0]["id"]
        assert learner.post(f"/api/native/notifications/{nid}/read",headers=HEADERS).status_code == 200
        with login(app,4) as other:
            assert other.post(f"/api/native/notifications/{nid}/read",headers=HEADERS).status_code == 404
    assert admin.post("/api/native/admin/outbox/dispatch",headers=HEADERS).json()["status"] == "disabled"


def test_password_reset_is_private_single_use_and_revokes_sessions(admin, app):
    with login(app,3) as learner:
        unknown=learner.post("/api/native/password-reset/request",headers=HEADERS,json={"email":"nobody@example.test"})
        known=learner.post("/api/native/password-reset/request",headers=HEADERS,json={"email":"user3@example.test"})
        assert unknown.json()==known.json()=={"ok":True}
        with Session(app.state.engine) as session:
            outbox=session.exec(select(EmailOutbox).where(EmailOutbox.user_id == 3)).one()
            token=outbox.body.split("token=")[1]
            assert session.get(User,3).reset_token != token
        changed=learner.post("/api/native/password-reset/confirm",headers=HEADERS,json={"token":token,"password":"New-Password!2026"})
        assert changed.status_code == 200
        assert learner.get("/api/native/me").status_code == 401
        assert learner.post("/api/native/password-reset/confirm",headers=HEADERS,json={"token":token,"password":"New-Password!2026"}).status_code == 400
        assert learner.post("/api/native/login",headers=HEADERS,json={"email":"user3@example.test","password":"New-Password!2026"}).status_code == 200


def test_media_magic_auth_and_draft_scope(admin, superadmin, app):
    bad=admin.post("/api/native/admin/uploads",headers=HEADERS,files={"file":("bad.pdf",b"<html>script</html>","application/pdf")})
    assert bad.status_code == 422
    upload=admin.post("/api/native/admin/uploads",headers=HEADERS,files={"file":("memo.pdf",b"%PDF-1.4\nminimal", "application/pdf")})
    assert upload.status_code == 200, upload.text
    url=upload.json()["url"]
    assert admin.get(url).status_code == 200
    with login(app,3) as learner:
        assert learner.get(url).status_code == 404
        assert learner.post("/api/native/admin/uploads",headers=HEADERS,files={"file":("x.pdf",b"%PDF-1.4", "application/pdf")}).status_code == 403
        updated=superadmin.patch("/api/native/studio/modules/2",headers=HEADERS,
                            json={"title":"Memo", "content_type":"pdf", "content_url_fr":url})
        assert updated.status_code == 200, updated.text
        assert learner.get(url,headers={"Range":"bytes=0-3"}).status_code == 206
    with TestClient(app) as anonymous:
        assert anonymous.get(url).status_code == 401


def test_certificate_requires_complete_course_and_profile_update(admin, superadmin, app):
    with login(app,3) as learner:
        assert learner.get("/api/native/courses/2/certificate").status_code == 403
        assert learner.patch("/api/native/profile",headers=HEADERS,json={"name":"Updated", "lang":"en"}).json()["user"]["lang"] == "en"
        detail=learner.get("/api/native/modules/2").json()
        answer_id=detail["content"]["blocks"][0]["ack_id"]
        finished=learner.post("/api/native/modules/2/submit",headers=HEADERS,json={
            "version":detail["version"],"revision":detail["progress"]["revision"],"position":0,
            "answers":{answer_id:True},"idempotency_key":"certificate-test-key"})
        assert finished.status_code == 200, finished.text
        certificate=learner.get("/api/native/courses/2/certificate")
        assert certificate.status_code == 200 and certificate.content.startswith(b"%PDF")
        assert len(learner.get("/api/native/history").json()["certificates"]) == 1
        assert superadmin.patch("/api/native/studio/modules/2",headers=HEADERS,json={
            "title":"New revision", "content_type":"article", "article_fr":"Changed content"}).status_code == 200
        assert learner.get("/api/native/courses/2/certificate").status_code == 403
        assert learner.get("/api/native/history").json()["certificates"] == []


def test_multiple_manager_memberships(admin, app):
    changed=admin.patch("/api/native/admin/teams/20",headers=HEADERS,
                        json={"name":"Other team", "level":1, "manager_ids":[2,5]})
    assert changed.status_code == 200
    with login(app,2) as manager:
        assert {row["id"] for row in manager.get("/api/native/manager/members").json()["members"]} == {3,4}
    assert admin.delete("/api/native/admin/teams/20",headers=HEADERS).status_code == 409



def test_logout_revokes_copied_session_and_allows_new_login(app):
    with login(app,3) as learner:
        token=learner.cookies.get("sensi_native_session")
        assert learner.post("/api/native/logout",headers=HEADERS).status_code == 204
        with TestClient(app) as copied:
            copied.cookies.set("sensi_native_session", token)
            assert copied.get("/api/native/me").status_code == 401
        assert learner.post("/api/native/login",headers=HEADERS,json={"email":"user3@example.test","password":PASSWORD}).status_code == 200
        assert learner.get("/api/native/me").status_code == 200


def test_concurrent_reset_link_can_only_be_consumed_once(admin,app):
    admin.post("/api/native/password-reset/request",headers=HEADERS,json={"email":"user3@example.test"})
    with Session(app.state.engine) as session:
        token=session.exec(select(EmailOutbox).where(EmailOutbox.user_id == 3)).one().body.split("token=")[1]
    def reset(_):
        with TestClient(app) as browser:
            return browser.post("/api/native/password-reset/confirm",headers=HEADERS,
                json={"token":token,"password":"New-Password!2026"}).status_code
    with ThreadPoolExecutor(max_workers=2) as executor:
        assert sorted(executor.map(reset,range(2))) == [200,400]


def test_publication_is_idempotent_under_concurrency(superadmin,app):
    token=superadmin.cookies.get("sensi_native_session")
    def publish(_):
        with TestClient(app) as browser:
            browser.cookies.set("sensi_native_session",token)
            return browser.post("/api/native/studio/courses/1/publish",headers=HEADERS).status_code
    with ThreadPoolExecutor(max_workers=2) as executor:
        assert list(executor.map(publish,range(2))) == [200,200]
    with Session(app.state.engine) as session:
        assert len(session.exec(select(ActivityLog).where(ActivityLog.action == "admin.course.publish")).all()) == 1


def test_maintenance_queues_without_sending_and_reuses_window(app,monkeypatch):
    def no_smtp(*args,**kwargs):
        raise AssertionError("No email may be sent without explicit SMTP configuration")
    monkeypatch.setattr("api.mail.smtplib.SMTP", no_smtp)
    app.state.run_maintenance()
    with Session(app.state.engine) as session:
        count=len(session.exec(select(EmailOutbox)).all())
        assert count > 0
    app.state.run_maintenance()
    with Session(app.state.engine) as session:
        assert len(session.exec(select(EmailOutbox)).all()) == count
        # The hourly job is logged as a system action (no user) of the organisation, and only when it queued
        # something: the second run, with nothing new, adds no line.
        runs=session.exec(select(ActivityLog).where(ActivityLog.action == "system.reminders.run")).all()
        assert len(runs) == 1 and runs[0].user_id is None and runs[0].organization_id == ORG_ID


def test_delete_preserves_learning_history(admin,superadmin,app):
    with login(app,3) as learner:
        learner.get("/api/native/modules/2")
    assert superadmin.delete("/api/native/studio/courses/2",headers=HEADERS).status_code == 409
    assert superadmin.delete("/api/native/studio/modules/2",headers=HEADERS).status_code == 409
    assert superadmin.delete("/api/native/studio/courses/1",headers=HEADERS).status_code == 200
    assert admin.get("/api/native/admin/courses/1").status_code == 404


def test_archived_course_without_history_can_be_deleted(superadmin,admin):
    assert superadmin.post("/api/native/studio/courses/3/archive",headers=HEADERS).status_code == 200
    assert superadmin.delete("/api/native/studio/courses/3",headers=HEADERS).status_code == 200
    assert admin.get("/api/native/admin/courses/3").status_code == 404


def test_published_course_without_history_can_be_deleted(admin,superadmin):
    assert superadmin.delete("/api/native/studio/courses/2",headers=HEADERS).status_code == 200
    assert admin.get("/api/native/admin/courses/2").status_code == 404



def test_login_and_reset_rate_limits_return_429(app):
    with TestClient(app) as browser:
        responses=[browser.post("/api/native/login",headers=HEADERS,json={
            "email":"user3@example.test","password":"wrong-password"}).status_code for _ in range(11)]
        assert responses[:10] == [401]*10 and responses[-1] == 429
        responses=[browser.post("/api/native/password-reset/request",headers=HEADERS,json={
            "email":"missing@example.test"}).status_code for _ in range(6)]
        assert responses[:5] == [200]*5 and responses[-1] == 429



def test_quiz_averages_exclude_missing_scores_and_reading_acknowledgements(admin,app):
    with Session(app.state.engine) as session:
        session.add(User(id=6,name="No attempt",email="user6@example.test",team_id=10,hashed_password="unused",organization_id=ORG_ID))
        session.add(QuizAttempt(user_id=3,module_id=2,score=50,raw_score=1,max_score=2,passed=False))
        session.add(QuizAttempt(user_id=4,module_id=3,score=100,raw_score=0,max_score=0,passed=True))
        session.commit()
    data=admin.get("/api/native/admin/dashboard").json()
    assert data["average_score"] == 50
    teams={row["id"]:row for row in data["teams"]}
    assert teams[10]["average_score"] == 50 and teams[20]["average_score"] is None
    with login(app,2) as manager:
        members={row["id"]:row for row in manager.get("/api/native/manager/members").json()["members"]}
        assert members[6]["average_score"] is None


def test_email_templates_render_invitation_and_reset_links(admin,app,monkeypatch):
    monkeypatch.setenv("SENSI_PUBLIC_URL","https://training.example.test")
    template={"subject_fr":"Bienvenue {{user_name}}", "subject_en":"Welcome {{user_name}}",
              "body_fr":"Compte {{email}} : {{login_url}}", "body_en":"Account {{email}}: {{login_url}}"}
    assert admin.put("/api/native/admin/email-templates/invitation",headers=HEADERS,json=template).status_code == 200
    response=admin.post("/api/native/admin/users",headers=HEADERS,
                        json={"name":"New member","email":"newmember@example.test","lang":"en"})
    assert response.status_code == 200
    with Session(app.state.engine) as session:
        row=session.exec(select(EmailOutbox).where(EmailOutbox.recipient == "newmember@example.test")).one()
        assert row.subject == "Welcome New member"
        assert "https://training.example.test/learn/#/reset-password?token=" in row.body
        assert "{{" not in row.body
    template["body_fr"]="No link"
    assert admin.put("/api/native/admin/email-templates/password_reset",headers=HEADERS,json=template).status_code == 422



def test_course_export_import_preserves_attached_question_semantics(superadmin,app):
    question={"module_id":2,"category":"phishing","level":2,"question_text":"Quels indices ?",
        "question_type":"mcq_multiple","choices":["A","B","C"],
        "correct_answer":[0,2],"score":4,"explanation_text":"Explication FR",
        "explanation_video_url_fr":"https://example.test/fr.mp4",
        "explanation_video_url_en":"https://example.test/en.mp4","explanation_course_ref":"chapter-2"}
    assert superadmin.post("/api/native/studio/questions",headers=HEADERS,json=question).status_code == 200
    exported=superadmin.get("/api/native/studio/courses/2/export").json()
    assert exported["schema_version"] == 2
    attached=exported["courses"][0]["modules"][0]["questions"][0]
    assert attached["score"] == 4 and attached["level"] == 2
    imported=superadmin.post("/api/native/studio/courses/import",headers=HEADERS,json=exported)
    assert imported.status_code == 200, imported.text
    course=imported.json()["courses"][0]
    module_id=course["modules"][0]["id"]
    restored=superadmin.get("/api/native/studio/questions",params={"module_id":module_id}).json()["questions"][0]
    assert {key:restored[key] for key in attached} == attached
    assert restored["module_id"] == module_id and module_id != 2
    assert superadmin.post(f"/api/native/studio/courses/{course['id']}/publish",headers=HEADERS).status_code == 200
    with Session(app.state.engine) as session:
        session.get(Team, 10).level = 2  # the attached question is Reinforced
        session.commit()
    with login(app,3) as learner:
        detail=learner.get(f"/api/native/modules/{module_id}").json()
        blocks=detail["content"]["blocks"]
        assert len(blocks) == 2
        answers={blocks[0]["ack_id"]:True,blocks[1]["question"]["id"]:[1]}
        result=learner.post(f"/api/native/modules/{module_id}/submit",headers=HEADERS,json={
            "version":detail["version"],"revision":detail["progress"]["revision"],"position":1,
            "answers":answers,"idempotency_key":"roundtrip-test-key"})
        assert result.status_code == 200, result.text
        assert result.json()["result"]["passed"] is False
        assert result.json()["result"]["max_score"] == 4
        assert result.json()["progress"]["completion_pct"] < 100



@pytest.mark.parametrize("changes",[{"password":"Admin-Password!2026"},{"email":"changed@example.test"}])
def test_admin_change_invalidates_existing_invitation(admin,app,changes):
    response=admin.post("/api/native/admin/users",headers=HEADERS,
                       json={"name":"Invitee","email":"invitee@example.test"})
    uid=response.json()["user"]["id"]
    with Session(app.state.engine) as session:
        token=session.exec(select(EmailOutbox).where(EmailOutbox.user_id == uid)).one().body.split("token=")[1]
    assert admin.patch(f"/api/native/admin/users/{uid}",headers=HEADERS,json=changes).status_code == 200
    result=admin.post("/api/native/password-reset/confirm",headers=HEADERS,
                     json={"token":token,"password":"Should-Not-Work!2026"})
    assert result.status_code == 400


def test_incompatible_course_is_hidden_as_a_whole_and_preserved_for_admin(admin,app):
    with Session(app.state.engine) as session:
        session.add(Module(course_id=2,title="Old export",content_type="html5_embed",
                           content_url_fr="/old-export/index.html",order_index=1))
        session.commit()
    detail=admin.get("/api/native/admin/courses/2").json()["course"]
    assert detail["status"] == "published" and detail["requires_conversion"] and not detail["compatible"]
    assert len(detail["modules"]) == 2 and detail["issues"]
    with login(app,3) as learner:
        assert 2 not in [course["id"] for course in learner.get("/api/native/courses").json()["courses"]]
        assert 2 not in [module["course_id"] for module in learner.get("/api/native/modules").json()["modules"]]
        assert learner.get("/api/native/modules/2").status_code == 404
        assert learner.get("/api/native/courses/2/certificate").status_code == 403


def test_certificate_uses_latest_passing_current_attempt_after_failed_practice(superadmin, app, monkeypatch):
    from datetime import datetime
    from api.models import NativeAttempt
    from models.config import GlobalConfig
    captures = []
    def render(*args):
        captures.append(args)
        return b"%PDF-test-certificate"
    monkeypatch.setattr("api.certificates.generate_certificate", render)
    with Session(app.state.engine) as session:
        config = session.exec(select(GlobalConfig).where(GlobalConfig.organization_id == ORG_ID)).first() \
            or GlobalConfig(organization_id=ORG_ID)
        config.min_pass_score = 50
        config.company_name = "Example company"
        session.add(config)
        session.commit()
    for index in range(2):
        response = superadmin.post("/api/native/studio/questions", headers=HEADERS, json={
            "module_id":2,"question_type":"mcq_single","question_text":f"Question {index}",
            "choices":["Oui","Non"],"correct_answer":0,"score":1})
        assert response.status_code == 200, response.text
    with login(app,3) as learner:
        detail = learner.get("/api/native/modules/2").json()
        blocks = detail["content"]["blocks"]
        answers = {blocks[0]["ack_id"]:True,blocks[1]["question"]["id"]:0,blocks[2]["question"]["id"]:1}
        def submit(key, draft):
            latest = learner.get("/api/native/modules/2").json()
            response = learner.post("/api/native/modules/2/submit",headers=HEADERS,json={
                "version":latest["version"],"revision":latest["progress"]["revision"],
                "position":len(blocks)-1,"answers":draft,"idempotency_key":key})
            assert response.status_code == 200, response.text
            return response.json()
        first = submit("certificate-first-pass", answers)
        assert first["result"]["score"] == 50 and first["result"]["passed"]
        proof_date = datetime(2025,4,12,9,30)
        with Session(app.state.engine) as session:
            attempt = session.get(NativeAttempt,first["result"]["attempt_id"])
            attempt.created_at = proof_date
            session.add(attempt)
            session.commit()
        assert learner.get("/api/native/courses/2/certificate?lang=en").status_code == 200
        assert captures[-1][2:6] == ("Example company","en",proof_date,50.0)
        progress = learner.get("/api/native/modules/2").json()
        assert learner.patch("/api/native/modules/2/progress",headers=HEADERS,json={
            "version":progress["version"],"revision":progress["progress"]["revision"],
            "position":0,"answers":{}}).status_code == 200
        assert learner.get("/api/native/courses/2/certificate").status_code == 200
        assert captures[-1][4:6] == (proof_date,50.0)
        answers[blocks[1]["question"]["id"]] = 1
        failed = submit("certificate-failed-practice",answers)
        assert failed["result"]["passed"] is False and failed["progress"]["completion_pct"] == 100
        assert learner.get("/api/native/courses/2/certificate").status_code == 200
        assert captures[-1][4:6] == (proof_date,50.0)
        assert learner.get("/api/native/history").json()["certificates"][0]["completed_at"] == proof_date.isoformat()
        answers[blocks[1]["question"]["id"]] = 0
        answers[blocks[2]["question"]["id"]] = 0
        assert submit("certificate-improved-pass",answers)["result"]["score"] == 100
        assert learner.get("/api/native/courses/2/certificate").status_code == 200
        assert captures[-1][5] == 100 and captures[-1][4] > proof_date
