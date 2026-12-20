"""Organization courses: each ADMIN authors private courses next to the read-only shared catalog."""
import os
import subprocess
import sys
from pathlib import Path

from sqlalchemy import create_engine, text
from sqlmodel import Session, select

from models import Course, Module, Organization, QuizQuestion, User
from models.translation import Translation
from tests.test_multitenancy import HEADERS, PASSWORD, admin_a, admin_b, app, login, superadmin  # noqa: F401

API = "/api/native"
ROOT = Path(__file__).resolve().parents[1]


def create_course(client, **values):
    response = client.post(f"{API}/studio/courses", headers=HEADERS,
                           json={"title": "Procédure interne", "category": "phishing", **values})
    assert response.status_code == 200, response.text
    return response.json()["course"]


def publish_with_module(client, course_id):
    module = client.post(f"{API}/studio/courses/{course_id}/modules", headers=HEADERS,
                         json={"title": "Signaler", "content_type": "article", "article_fr": "Transférez le message."})
    assert module.status_code == 200, module.text
    published = client.post(f"{API}/studio/courses/{course_id}/publish", headers=HEADERS)
    assert published.status_code == 200, published.text


def put_learner_in_team(app, user_id, team_id):
    with Session(app.state.engine) as session:
        user = session.get(User, user_id)
        user.team_id = team_id
        session.add(user)
        session.commit()


def test_an_admin_course_stays_inside_its_organization(admin_a, admin_b, superadmin):
    assert admin_a.get(f"{API}/brand").json()["can_author_courses"] is True
    course = create_course(admin_a)
    assert course["organization_id"] == 1 and course["status"] == "draft"
    assert [row["id"] for row in admin_a.get(f"{API}/studio/courses").json()["courses"]] == [course["id"]]
    assert admin_b.get(f"{API}/studio/courses").json() == {"courses": []}
    assert course["id"] not in {row["id"] for row in superadmin.get(f"{API}/studio/courses").json()["courses"]}
    for client in (admin_b, superadmin):
        assert client.get(f"{API}/studio/courses/{course['id']}").status_code == 404
        assert client.patch(f"{API}/studio/courses/{course['id']}", headers=HEADERS, json={"title": "x"}).status_code == 404
        assert client.get(f"{API}/studio/courses/{course['id']}/export").status_code == 404
        assert client.post(f"{API}/studio/courses/{course['id']}/duplicate", headers=HEADERS).status_code == 404
    assert admin_b.get(f"{API}/admin/courses").json()["courses"] and \
        course["id"] not in {row["id"] for row in admin_b.get(f"{API}/admin/courses").json()["courses"]}


def test_learners_receive_their_organization_courses_only(app, admin_a):
    course = create_course(admin_a)
    publish_with_module(admin_a, course["id"])
    put_learner_in_team(app, 4, 10)
    with login(app, "learner-a@example.test") as learner_a:
        ids = {row["id"] for row in learner_a.get(f"{API}/courses").json()["courses"]}
        assert course["id"] in ids and 1 in ids  # own course by level, plus the catalog
    with login(app, "learner-b@example.test") as learner_b:
        ids = {row["id"] for row in learner_b.get(f"{API}/courses").json()["courses"]}
        assert course["id"] not in ids
        module_id = admin_a.get(f"{API}/studio/courses/{course['id']}").json()["course"]["modules"][0]["id"]
        assert learner_b.get(f"{API}/modules/{module_id}").status_code in (403, 404)


def test_the_catalog_is_read_only_but_can_be_duplicated(app, admin_a):
    catalog = admin_a.get(f"{API}/studio/catalog").json()["courses"]
    assert {row["id"] for row in catalog} == {1, 2}
    detail = admin_a.get(f"{API}/studio/courses/1").json()["course"]
    assert detail["read_only"] is True and detail["modules"]
    with Session(app.state.engine) as session:
        session.add(Translation(scope="course", scope_id=1, block_id="", field="title", lang="en", value="Course A",
                                status="reviewed", source_hash="x"))
        session.commit()
    copy = admin_a.post(f"{API}/studio/courses/1/duplicate", headers=HEADERS)
    assert copy.status_code == 200, copy.text
    copy = copy.json()["course"]
    assert copy["organization_id"] == 1 and copy["status"] == "draft" and copy["title"] == "Cours A" and copy["id"] != 1
    assert admin_a.get(f"{API}/studio/courses/{copy['id']}").json()["course"]["read_only"] is False
    with Session(app.state.engine) as session:
        module = session.exec(select(Module).where(Module.course_id == copy["id"])).one()
        question = session.exec(select(QuizQuestion).where(QuizQuestion.module_id == module.id)).one()
        assert question.organization_id == 1 and question.question_text == "Q A"
        assert session.exec(select(Translation).where(Translation.scope == "course", Translation.scope_id == copy["id"])).one().value == "Course A"
        assert session.get(Course, 1).organization_id == 3  # the catalog course itself is untouched
    renamed = admin_a.patch(f"{API}/studio/courses/{copy['id']}", headers=HEADERS, json={"title": "Notre version"})
    assert renamed.status_code == 200 and renamed.json()["course"]["title"] == "Notre version"


def test_drafts_of_the_catalog_stay_hidden_from_admins(app, admin_a, superadmin):
    draft = create_course(superadmin, title="Brouillon du catalogue")
    assert draft["organization_id"] == 3
    assert draft["id"] not in {row["id"] for row in admin_a.get(f"{API}/studio/catalog").json()["courses"]}
    assert admin_a.get(f"{API}/studio/courses/{draft['id']}").status_code == 404
    assert admin_a.post(f"{API}/studio/courses/{draft['id']}/duplicate", headers=HEADERS).status_code == 404


def test_course_quota_and_simulation_switch_apply_to_admins(app, admin_a):
    with Session(app.state.engine) as session:
        organization = session.get(Organization, 1)
        organization.max_courses, organization.simulations_enabled = 1, False
        session.add(organization)
        session.commit()
    assert admin_a.post(f"{API}/studio/courses", headers=HEADERS,
                        json={"title": "Simulation", "kind": "simulation"}).status_code == 403
    create_course(admin_a)
    second = admin_a.post(f"{API}/studio/courses", headers=HEADERS, json={"title": "Deuxième"})
    assert second.status_code == 422 and "limit" in second.json()["detail"]
    assert admin_a.post(f"{API}/studio/courses/1/duplicate", headers=HEADERS).status_code == 422


def test_an_admin_of_the_catalog_organization_cannot_author(app):
    import bcrypt
    with Session(app.state.engine) as session:
        session.add(User(id=50, name="Platform admin", email="platform-admin@example.test", role="admin", organization_id=3,
                         hashed_password=bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()))
        session.commit()
    with login(app, "platform-admin@example.test") as admin:
        assert admin.get(f"{API}/brand").json()["can_author_courses"] is False
        assert admin.get(f"{API}/studio/courses").status_code == 403
        assert admin.post(f"{API}/studio/courses", headers=HEADERS, json={"title": "x"}).status_code == 403
        assert admin.patch(f"{API}/studio/courses/1", headers=HEADERS, json={"title": "x"}).status_code == 403


def test_the_superadmin_only_sees_how_many_courses_organizations_wrote(admin_a, superadmin):
    create_course(admin_a)
    create_course(admin_a, title="Autre")
    dashboard = superadmin.get(f"{API}/superadmin/dashboard").json()
    assert dashboard["courses_count"] == 2 and dashboard["organization_courses_count"] == 2
    org_a = next(row for row in superadmin.get(f"{API}/superadmin/organizations").json()["organizations"] if row["id"] == 1)
    assert org_a["courses_count"] == 2


def test_catalog_centralization_runs_once_and_never_moves_organization_courses(tmp_path):
    url = f"sqlite:///{tmp_path / 'catalog.sqlite'}"
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE organizations (id INTEGER PRIMARY KEY, slug VARCHAR)"))
        conn.execute(text("CREATE TABLE courses (id INTEGER PRIMARY KEY, organization_id INTEGER, title VARCHAR)"))
        conn.execute(text("CREATE TABLE quiz_questions (id INTEGER PRIMARY KEY, organization_id INTEGER)"))
        conn.execute(text("INSERT INTO organizations VALUES (1, 'default'), (2, 'client')"))
        conn.execute(text("INSERT INTO courses VALUES (1, 2, 'Ancien cours')"))
    script = ROOT / "scripts" / "migrate-centralize-catalog.py"

    def run():
        subprocess.run([sys.executable, str(script)], check=True, capture_output=True, env={**os.environ, "DATABASE_URL": url})
    run()  # the historical centralization, once
    with engine.begin() as conn:
        assert conn.execute(text("SELECT organization_id FROM courses WHERE id = 1")).scalar() == 1
        conn.execute(text("INSERT INTO courses VALUES (2, 2, 'Cours du client')"))
    run()  # every later start
    with engine.connect() as conn:
        assert conn.execute(text("SELECT organization_id FROM courses WHERE id = 2")).scalar() == 2
    engine.dispose()


def test_a_new_database_is_marked_before_its_tables_exist(tmp_path):
    url = f"sqlite:///{tmp_path / 'fresh.sqlite'}"
    script = ROOT / "scripts" / "migrate-centralize-catalog.py"
    subprocess.run([sys.executable, str(script)], check=True, capture_output=True, env={**os.environ, "DATABASE_URL": url})
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE organizations (id INTEGER PRIMARY KEY, slug VARCHAR)"))
        conn.execute(text("CREATE TABLE courses (id INTEGER PRIMARY KEY, organization_id INTEGER, title VARCHAR)"))
        conn.execute(text("CREATE TABLE quiz_questions (id INTEGER PRIMARY KEY, organization_id INTEGER)"))
        conn.execute(text("INSERT INTO organizations VALUES (1, 'default'), (2, 'client')"))
        conn.execute(text("INSERT INTO courses VALUES (1, 2, 'Cours du client')"))
    subprocess.run([sys.executable, str(script)], check=True, capture_output=True, env={**os.environ, "DATABASE_URL": url})
    with engine.connect() as conn:
        assert conn.execute(text("SELECT organization_id FROM courses WHERE id = 1")).scalar() == 2
    engine.dispose()
