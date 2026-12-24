"""Cross-Organization isolation: an ADMIN/MANAGER/USER of one Organization must never be able to
read or write another Organization's data, and a client-supplied organization_id must never be
trusted for authorization. Only SUPERADMIN may act across Organizations, through its own routes.
"""
from datetime import date

import bcrypt
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlmodel import Session, select

from api.main import create_app
from api.platform_models import EmailOutbox
from models import ActivityLog, Assignment, Course, Module, Organization, Progress, QuizAttempt, QuizQuestion, Team, User
from models.config import GlobalConfig
from models.email_template import EmailTemplate

SECRET = "multitenancy-test-key-" * 4
HEADERS = {"X-Sensi-Request": "1"}
PASSWORD = "Multitenant-Test!2026"


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("SENSI_SMTP_ENABLED", "false")
    monkeypatch.setenv("SENSI_REMINDERS_ENABLED", "false")
    application = create_app(f"sqlite:///{tmp_path / 'multitenancy.sqlite'}", SECRET,
                             create_tables=True, secure_cookies=False)
    # SQLite never enforces foreign keys unless asked to; Postgres (production) always does. Turning
    # this on here lets tests catch FK-ordering bugs (e.g. in cascade deletes) that would otherwise
    # only surface in production.
    event.listen(application.state.engine, "connect",
                lambda conn, _: conn.execute("PRAGMA foreign_keys=ON"))
    # create_app() already opened a connection (schema check/table creation) before the listener
    # above was attached; dispose it so every connection from here on is fresh and gets the pragma.
    application.state.engine.dispose()
    hashed = bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()
    with Session(application.state.engine) as session:
        session.add(Organization(id=1, name="Org A", slug="org-a"))
        session.add(Organization(id=2, name="Org B", slug="org-b"))
        session.add(Organization(id=3, name="Default Organization", slug="default"))
        session.flush()
        session.add(User(id=1, name="Admin A", email="admin-a@example.test", role="admin",
                         hashed_password=hashed, organization_id=1))
        session.add(User(id=2, name="Admin B", email="admin-b@example.test", role="admin",
                         hashed_password=hashed, organization_id=2))
        session.add(User(id=3, name="Superadmin", email="superadmin@example.test", role="superadmin",
                         hashed_password=hashed, organization_id=None))
        session.add(User(id=4, name="Learner A", email="learner-a@example.test", role="user",
                         hashed_password=hashed, organization_id=1))
        session.flush()
        session.add(Team(id=10, name="Team A", organization_id=1))
        # manager_id creates a genuine circular FK with User.team_id below — the org-delete cascade
        # must handle it (see _delete_organization_cascade in api/superadmin.py).
        session.add(Team(id=20, name="Team B", organization_id=2, manager_id=2))
        session.flush()
        session.add(User(id=5, name="Learner B", email="learner-b@example.test", role="user",
                         hashed_password=hashed, organization_id=2, team_id=20))
        session.add(ActivityLog(organization_id=2, user_id=2, action="user.login"))
        session.flush()
        session.add(Course(id=1, title="Cours A", category="phishing",
                           status="published", organization_id=3))
        session.add(Course(id=2, title="Cours B", category="phishing",
                           status="published", organization_id=3))
        session.flush()
        session.add(Module(id=1, course_id=1, title="Module A",
                           content_type="article", article_fr="Contenu A.", article_en="Content A."))
        session.add(Module(id=2, course_id=2, title="Module B",
                           content_type="article", article_fr="Contenu B.", article_en="Content B."))
        session.flush()
        session.add(QuizQuestion(id=1, organization_id=3, module_id=1, question_text="Q A",
                                 question_type="true_false", correct_answer="true"))
        session.add(QuizQuestion(id=2, organization_id=3, module_id=2, question_text="Q B",
                                 question_type="true_false", correct_answer="true"))
        session.add(Assignment(id=1, course_id=1, team_id=10, deadline=date.today()))
        session.add(Assignment(id=2, course_id=2, team_id=20, deadline=date.today()))
        session.commit()
    yield application
    application.state.engine.dispose()


def login(app, email):
    client = TestClient(app)
    response = client.post("/api/native/login", headers=HEADERS, json={"email": email, "password": PASSWORD})
    assert response.status_code == 200, response.text
    return client


@pytest.fixture
def admin_a(app):
    with login(app, "admin-a@example.test") as client:
        yield client


@pytest.fixture
def admin_b(app):
    with login(app, "admin-b@example.test") as client:
        yield client


@pytest.fixture
def superadmin(app):
    with login(app, "superadmin@example.test") as client:
        yield client


def test_list_endpoints_never_include_another_organization(admin_a):
    assert {row["id"] for row in admin_a.get("/api/native/admin/teams").json()["teams"]} == {10}
    # Courses and questions are a single shared catalog now: every ADMIN reads the same rows.
    assert {row["id"] for row in admin_a.get("/api/native/admin/courses").json()["courses"]} == {1, 2}
    assert {row["id"] for row in admin_a.get("/api/native/admin/users").json()["users"]} == {1, 4}
    assert {row["id"] for row in admin_a.get("/api/native/admin/questions").json()["questions"]} == {1, 2}
    assert {row["id"] for row in admin_a.get("/api/native/admin/assignments").json()["assignments"]} == {1}


@pytest.mark.parametrize("method,path,body", [
    ("patch", "/api/native/admin/teams/20", {"name": "Hijacked", "level": 1}),
    ("delete", "/api/native/admin/teams/20", None),
    ("patch", "/api/native/admin/users/2", {"name": "Hijacked"}),
    ("patch", "/api/native/admin/assignments/2", {"course_id": 2, "team_id": 20}),
    ("delete", "/api/native/admin/assignments/2", None),
])
def test_cross_organization_id_access_returns_404(admin_a, method, path, body):
    response = getattr(admin_a, method)(path, headers=HEADERS, json=body) if body is not None \
        else getattr(admin_a, method)(path, headers=HEADERS)
    assert response.status_code == 404, response.text


def test_admin_reads_the_shared_catalog_but_its_write_routes_no_longer_exist(admin_a):
    # The catalog is shared: any ADMIN can read any course/module/question by ID...
    assert admin_a.get("/api/native/admin/courses/2").status_code == 200
    # ...but authoring moved to the SUPERADMIN Studio: these methods no longer exist on /admin routes
    # (course still has a GET at this path, so mismatched methods report 405 rather than 404).
    assert admin_a.patch("/api/native/admin/courses/2", headers=HEADERS, json={"title": "Hijacked"}).status_code == 405
    assert admin_a.delete("/api/native/admin/courses/2", headers=HEADERS).status_code == 405
    assert admin_a.patch("/api/native/admin/modules/2", headers=HEADERS,
        json={"title": "Hijacked", "content_type": "article", "article_fr": "x"}).status_code == 404
    assert admin_a.delete("/api/native/admin/modules/2", headers=HEADERS).status_code == 404
    assert admin_a.patch("/api/native/admin/questions/2", headers=HEADERS, json={"question_type": "true_false",
        "question_text": "x", "correct_answer": True}).status_code == 404
    assert admin_a.delete("/api/native/admin/questions/2", headers=HEADERS).status_code == 404


def test_admin_can_assign_any_catalog_course_to_their_own_team_but_not_anothers(admin_a):
    # The catalog is shared, so referencing any course ID is fine; only the team must belong to the actor's org.
    response = admin_a.post("/api/native/admin/assignments", headers=HEADERS,
                            json={"course_id": 2, "team_id": 10})
    assert response.status_code == 200, response.text
    response = admin_a.post("/api/native/admin/assignments", headers=HEADERS,
                            json={"course_id": 1, "team_id": 20})
    assert response.status_code == 404


def test_spoofed_organization_id_in_request_body_is_rejected(admin_a):
    response = admin_a.post("/api/native/admin/teams", headers=HEADERS,
                            json={"name": "New team", "level": 1, "organization_id": 2})
    assert response.status_code == 422


def test_settings_are_isolated_per_organization(admin_a, admin_b):
    response = admin_a.patch("/api/native/admin/config", headers=HEADERS, json={"company_name": "Org A Co"})
    assert response.status_code == 200
    assert admin_a.get("/api/native/admin/config").json()["config"]["company_name"] == "Org A Co"
    assert admin_b.get("/api/native/admin/config").json()["config"]["company_name"] != "Org A Co"

    saved = admin_a.put("/api/native/admin/email-templates/invitation", headers=HEADERS, json={
        "subject_fr": "Bienvenue", "subject_en": "Welcome",
        "body_fr": "Lien : {{login_url}}", "body_en": "Link: {{login_url}}"})
    assert saved.status_code == 200
    assert any(t["type"] == "invitation" for t in admin_a.get("/api/native/admin/email-templates").json()["templates"])
    assert not any(t["type"] == "invitation" for t in admin_b.get("/api/native/admin/email-templates").json()["templates"])


def test_created_records_are_stamped_with_the_actors_organization(admin_a, app):
    response = admin_a.post("/api/native/admin/teams", headers=HEADERS, json={"name": "New team", "level": 2})
    assert response.status_code == 200
    team_id = response.json()["team"]["id"]
    with Session(app.state.engine) as session:
        assert session.get(Team, team_id).organization_id == 1


def test_superadmin_created_courses_are_stamped_with_the_platform_organization(superadmin, app):
    response = superadmin.post("/api/native/studio/courses", headers=HEADERS,
                               json={"title": "Nouveau cours", "category": "phishing"})
    assert response.status_code == 200, response.text
    course_id = response.json()["course"]["id"]
    with Session(app.state.engine) as session:
        default_org_id = session.exec(select(Organization.id).where(Organization.slug == "default")).one()
        assert session.get(Course, course_id).organization_id == default_org_id


def test_admin_cannot_create_a_superadmin_via_the_ordinary_endpoint(admin_a):
    response = admin_a.post("/api/native/admin/users", headers=HEADERS,
                            json={"email": "escalate@example.test", "name": "Escalate", "role": "superadmin"})
    assert response.status_code == 422


def test_superadmin_sees_every_organization_and_can_filter(superadmin):
    all_users = {row["id"] for row in superadmin.get("/api/native/superadmin/users").json()["users"]}
    assert {1, 2, 3, 4} <= all_users
    scoped = {row["id"] for row in superadmin.get("/api/native/superadmin/users?organization_id=1").json()["users"]}
    assert scoped == {1, 4}


def test_superadmin_manages_organizations_and_admins(superadmin, app):
    created = superadmin.post("/api/native/superadmin/organizations", headers=HEADERS,
                              json={"name": "Org C", "slug": "org-c", "admin_email": "admin-c@example.test",
                                    "admin_name": "Admin C", "admin_password": "Admin-C-Password!2026"})
    assert created.status_code == 200, created.text
    org_id = created.json()["organization"]["id"]
    with Session(app.state.engine) as session:
        new_admin = session.exec(select(User).where(User.email == "admin-c@example.test")).first()
        assert new_admin.role == "admin" and new_admin.organization_id == org_id

    logged_in = TestClient(app).post("/api/native/login", headers=HEADERS,
                                     json={"email": "admin-c@example.test", "password": "Admin-C-Password!2026"})
    assert logged_in.status_code == 200, logged_in.text

    invited = superadmin.post(f"/api/native/superadmin/organizations/{org_id}/admins", headers=HEADERS,
                              json={"email": "second-admin-c@example.test", "name": "Second Admin C"})
    assert invited.status_code == 200
    assert invited.json()["user"]["role"] == "admin"
    for role in ("manager", "user"):
        added = superadmin.post(f"/api/native/superadmin/organizations/{org_id}/users", headers=HEADERS,
                                json={"email": f"{role}-c@example.test", "name": f"{role} C", "role": role})
        assert added.status_code == 200 and added.json()["user"]["role"] == role
    with Session(app.state.engine) as session:
        outbox = session.exec(select(EmailOutbox).where(EmailOutbox.recipient == "user-c@example.test")).one()
        assert "administra" not in outbox.subject.lower()  # the regular invitation, not the admin one

    deactivated = superadmin.patch(f"/api/native/superadmin/organizations/2", headers=HEADERS,
                                   json={"is_active": False})
    assert deactivated.status_code == 200
    with Session(app.state.engine) as session:
        assert session.get(User, 2).is_active is False

    reactivated = superadmin.patch(f"/api/native/superadmin/organizations/2", headers=HEADERS,
                                   json={"is_active": True})
    assert reactivated.status_code == 200
    with Session(app.state.engine) as session:
        assert session.get(User, 2).is_active is True


def test_superadmin_routes_are_unreachable_by_a_plain_admin(admin_a):
    assert admin_a.get("/api/native/superadmin/organizations").status_code == 403


def test_an_admin_cannot_change_the_shared_catalog(admin_a):
    assert admin_a.get("/api/native/studio/courses").json() == {"courses": []}  # only the organization's own
    assert admin_a.patch("/api/native/studio/courses/1", headers=HEADERS, json={"title": "x"}).status_code == 403
    assert admin_a.post("/api/native/studio/courses/1/modules", headers=HEADERS,
                        json={"title": "x", "content_type": "article", "article_fr": "x"}).status_code == 403
    assert admin_a.patch("/api/native/studio/questions/1", headers=HEADERS, json={"question_type": "true_false",
        "question_text": "x", "correct_answer": True}).status_code == 403
    assert admin_a.post("/api/native/studio/questions", headers=HEADERS, json={"question_type": "true_false",
        "question_text": "x", "correct_answer": True, "module_id": 1}).status_code == 403


def test_superadmin_cannot_use_ordinary_admin_routes(superadmin):
    assert superadmin.get("/api/native/admin/courses").status_code == 403


def test_superadmin_can_delete_a_user_without_history(superadmin, app):
    response = superadmin.delete("/api/native/superadmin/users/4", headers=HEADERS)
    assert response.status_code == 200
    with Session(app.state.engine) as session:
        assert session.get(User, 4) is None


def test_superadmin_cannot_delete_a_user_with_learning_history(superadmin, app):
    with Session(app.state.engine) as session:
        session.add(Progress(user_id=4, module_id=1, completion_pct=50))
        session.commit()
    response = superadmin.delete("/api/native/superadmin/users/4", headers=HEADERS)
    assert response.status_code == 409
    with Session(app.state.engine) as session:
        assert session.get(User, 4) is not None


def test_superadmin_cannot_delete_own_account(superadmin):
    response = superadmin.delete("/api/native/superadmin/users/3", headers=HEADERS)
    assert response.status_code == 409


def test_superadmin_permanently_deletes_an_organization_and_everything_in_it(superadmin, app):
    with Session(app.state.engine) as session:
        session.add(EmailTemplate(organization_id=2, type="invitation",
            subject_fr="s", subject_en="s", body_fr="{{login_url}}", body_en="{{login_url}}"))
        session.add(GlobalConfig(organization_id=2, company_name="Org B"))
        session.commit()

    response = superadmin.delete("/api/native/superadmin/organizations/2", headers=HEADERS)
    assert response.status_code == 200, response.text

    with Session(app.state.engine) as session:
        assert session.get(Organization, 2) is None
        assert session.get(User, 2) is None
        assert session.get(User, 5) is None
        assert session.get(Team, 20) is None
        # Course 2 lives in the shared "default" catalog (org 3), not in the deleted org: untouched.
        assert session.get(Course, 2) is not None
        assert session.get(Module, 2) is not None
        assert session.get(QuizQuestion, 2) is not None
        # Its assignment to Org B's own (now-deleted) team is gone.
        assert session.get(Assignment, 2) is None
        assert not session.exec(select(EmailTemplate).where(EmailTemplate.organization_id == 2)).all()
        assert not session.exec(select(GlobalConfig).where(GlobalConfig.organization_id == 2)).all()
        assert not session.exec(select(ActivityLog).where(ActivityLog.organization_id == 2)).all()
        # Org A is completely untouched.
        assert session.get(Organization, 1) is not None
        assert session.get(User, 1) is not None
        assert session.get(Course, 1) is not None


def test_deleting_an_organization_requires_superadmin(admin_a):
    assert admin_a.delete("/api/native/superadmin/organizations/2", headers=HEADERS).status_code == 403


def test_global_dashboard_counts_across_every_organization(superadmin):
    data = superadmin.get("/api/native/superadmin/dashboard").json()
    assert data["organizations_count"] == 3
    assert data["active_organizations_count"] == 3
    assert data["users_count"] == 5
    assert data["courses_count"] == 2
    assert data["published_courses_count"] == 2


def test_global_dashboard_is_unreachable_by_a_plain_admin(admin_a):
    assert admin_a.get("/api/native/superadmin/dashboard").status_code == 403


def test_global_logs_see_activity_from_every_organization(admin_a, admin_b, superadmin):
    admin_a.patch("/api/native/admin/config", headers=HEADERS, json={"company_name": "Org A Renamed"})
    admin_b.patch("/api/native/admin/config", headers=HEADERS, json={"company_name": "Org B Renamed"})
    logs = superadmin.get("/api/native/superadmin/logs").json()["logs"]
    org_ids = {row["organization_id"] for row in logs}
    assert {1, 2} <= org_ids
    scoped = superadmin.get("/api/native/superadmin/logs?organization_id=1").json()["logs"]
    assert all(row["organization_id"] == 1 for row in scoped)
    assert admin_a.get("/api/native/admin/logs").json()["logs"]
    assert all(row["organization_id"] == 1 for row in admin_a.get("/api/native/admin/logs").json()["logs"])


def test_global_logs_are_unreachable_by_a_plain_admin(admin_a):
    assert admin_a.get("/api/native/superadmin/logs").status_code == 403


def test_global_outbox_lists_messages_across_organizations_with_their_organization_name(superadmin, app):
    with Session(app.state.engine) as session:
        session.add(EmailOutbox(user_id=1, event_key="test:a", recipient="admin-a@example.test",
                                subject="Subject A", body="Body A"))
        session.add(EmailOutbox(user_id=2, event_key="test:b", recipient="admin-b@example.test",
                                subject="Subject B", body="Body B"))
        session.commit()
    messages = superadmin.get("/api/native/superadmin/outbox").json()["messages"]
    by_recipient = {m["recipient"]: m["organization"] for m in messages}
    assert by_recipient["admin-a@example.test"] == "Org A"
    assert by_recipient["admin-b@example.test"] == "Org B"


def test_global_outbox_is_unreachable_by_a_plain_admin(admin_a):
    assert admin_a.get("/api/native/superadmin/outbox").status_code == 403


def test_superadmin_can_manage_other_superadmin_accounts(superadmin, app):
    created = superadmin.post("/api/native/superadmin/superadmins", headers=HEADERS,
                              json={"email": "second-super@example.test", "name": "Second Super",
                                    "password": "another-strong-password"})
    assert created.status_code == 200, created.text
    new_id = created.json()["user"]["id"]

    listed = superadmin.get("/api/native/superadmin/superadmins").json()["users"]
    assert {row["email"] for row in listed} == {"superadmin@example.test", "second-super@example.test"}

    logged_in = TestClient(app).post("/api/native/login", headers=HEADERS,
        json={"email": "second-super@example.test", "password": "another-strong-password"})
    assert logged_in.status_code == 200
    assert logged_in.json()["user"]["role"] == "superadmin"

    deleted = superadmin.delete(f"/api/native/superadmin/superadmins/{new_id}", headers=HEADERS)
    assert deleted.status_code == 200


def test_superadmin_who_signed_out_can_still_be_deleted(superadmin, app):
    # Signing out writes a platform_user_security row; deletion must clear it rather than hit the FK.
    new_id = superadmin.post("/api/native/superadmin/superadmins", headers=HEADERS,
        json={"email": "signed-out@example.test", "name": "Signed Out", "password": "another-strong-password"}
        ).json()["user"]["id"]
    other = TestClient(app)
    other.post("/api/native/login", headers=HEADERS,
               json={"email": "signed-out@example.test", "password": "another-strong-password"})
    other.post("/api/native/superadmin/superadmins", headers=HEADERS,
               json={"email": "third-super@example.test", "name": "Third", "password": "another-strong-password"})
    assert other.post("/api/native/logout", headers=HEADERS).status_code == 204

    deleted = superadmin.delete(f"/api/native/superadmin/superadmins/{new_id}", headers=HEADERS)
    assert deleted.status_code == 200, deleted.text
    with Session(app.state.engine) as session:
        assert session.get(User, new_id) is None
        logs = session.exec(select(ActivityLog).where(ActivityLog.action == "superadmin.superadmin.create",
                                                      ActivityLog.target_id != new_id)).all()
        assert logs and all(log.user_id != new_id for log in logs)


def test_superadmin_cannot_remove_the_last_superadmin_account(superadmin):
    response = superadmin.delete("/api/native/superadmin/superadmins/3", headers=HEADERS)
    assert response.status_code == 409


def test_superadmin_account_management_is_unreachable_by_a_plain_admin(admin_a):
    assert admin_a.get("/api/native/superadmin/superadmins").status_code == 403
    assert admin_a.post("/api/native/superadmin/superadmins", headers=HEADERS,
                        json={"email": "x@example.test", "name": "X", "password": "a-strong-password-1"}
                        ).status_code == 403


def test_superadmin_can_reset_an_organization_admins_password(superadmin, app):
    response = superadmin.patch("/api/native/superadmin/users/1", headers=HEADERS,
                                json={"password": "a-brand-new-strong-password"})
    assert response.status_code == 200
    logged_in = TestClient(app).post("/api/native/login", headers=HEADERS,
        json={"email": "admin-a@example.test", "password": "a-brand-new-strong-password"})
    assert logged_in.status_code == 200


def test_organization_user_quota_is_enforced_for_the_organizations_own_admin(admin_a, superadmin):
    superadmin.patch("/api/native/superadmin/organizations/1", headers=HEADERS, json={"max_users": 2})
    # Org A already has 2 users (admin-a, learner-a): the quota is already reached.
    response = admin_a.post("/api/native/admin/users", headers=HEADERS,
                            json={"email": "one-too-many@example.test", "name": "One Too Many"})
    assert response.status_code == 409
    superadmin.patch("/api/native/superadmin/organizations/1", headers=HEADERS, json={"max_users": None})
    response = admin_a.post("/api/native/admin/users", headers=HEADERS,
                            json={"email": "now-allowed@example.test", "name": "Now Allowed"})
    assert response.status_code == 200


def test_organizations_without_a_quota_are_unlimited(admin_a):
    for index in range(3):
        response = admin_a.post("/api/native/admin/users", headers=HEADERS,
                                json={"email": f"extra-{index}@example.test", "name": f"Extra {index}"})
        assert response.status_code == 200


def test_global_dashboard_shows_the_deployed_commit(superadmin, monkeypatch):
    monkeypatch.delenv("SOURCE_COMMIT", raising=False)
    assert superadmin.get("/api/native/superadmin/dashboard").json()["version"] is None
    monkeypatch.setenv("SOURCE_COMMIT", "c12e3725f0a9d1b2c3d4e5f60718293a4b5c6d7e")
    assert superadmin.get("/api/native/superadmin/dashboard").json()["version"] == "c12e372"
