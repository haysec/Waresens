"""Organization → teams (level, managers, collaborators) → level-based course attribution."""
import os
import sqlite3
import subprocess
import sys
from pathlib import Path

import bcrypt
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from api.main import create_app
from api.platform_models import TeamManager
from models import Course, Module, Organization, Team, User

HEADERS = {"X-Sensi-Request": "1"}
PASSWORD = "Team-Levels-Test!2026"
BASE = "/api/native"
ESSENTIAL, REINFORCED, ADVANCED = 11, 12, 13  # course ids, one per level
ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("SENSI_UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("SENSI_REMINDERS_ENABLED", "false")
    application = create_app(f"sqlite:///{tmp_path / 'levels.sqlite'}", "team-levels-test-secret-" * 3,
                             create_tables=True, secure_cookies=False)
    hashed = bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()
    with Session(application.state.engine) as session:
        session.add(Organization(id=1, name="Default", slug="default"))
        session.flush()
        session.add(Team(id=1, name="Commercial", level=1, organization_id=1))
        session.add(Team(id=2, name="Finance", level=2, organization_id=1))
        session.flush()
        for uid, role, team_id in [(1, "admin", None), (2, "manager", None), (3, "user", 1), (4, "user", 2),
                                   (5, "user", None), (6, "manager", None)]:
            session.add(User(id=uid, name=f"User {uid}", email=f"u{uid}@example.test", role=role, team_id=team_id,
                             hashed_password=hashed, organization_id=1))
        session.flush()
        # Sophie (2) supervises both teams without belonging to either.
        session.add(TeamManager(team_id=1, user_id=2))
        session.add(TeamManager(team_id=2, user_id=2))
        for course_id, level in [(ESSENTIAL, 1), (REINFORCED, 2), (ADVANCED, 3)]:
            session.add(Course(id=course_id, title=f"Cours {level}", category="phishing", level=level,
                               status="published", organization_id=1))
            session.flush()
            session.add(Module(id=course_id, course_id=course_id, title=f"Module {level}", content_type="article",
                               article_fr="Un contenu utile.", article_en="Useful content."))
        session.commit()
    yield application
    application.state.engine.dispose()


def login(app, uid):
    client = TestClient(app)
    assert client.post(f"{BASE}/login", headers=HEADERS,
                       json={"email": f"u{uid}@example.test", "password": PASSWORD}).status_code == 200
    return client


def attributed(app, uid):
    with login(app, uid) as client:
        courses = client.get(f"{BASE}/courses").json()["courses"]
    ids = [course["id"] for course in courses if course["assigned"]]
    assert len(ids) == len(set(ids)), "a course must never be attributed twice"
    return set(ids)


def set_level(app, team_id, level):
    with login(app, 1) as admin:
        team = next(t for t in admin.get(f"{BASE}/admin/teams").json()["teams"] if t["id"] == team_id)
        response = admin.patch(f"{BASE}/admin/teams/{team_id}", headers=HEADERS,
                               json={"name": team["name"], "level": level, "manager_ids": team["manager_ids"]})
        assert response.status_code == 200, response.text


def test_levels_are_cumulative(app):
    assert attributed(app, 3) == {ESSENTIAL}
    assert attributed(app, 4) == {ESSENTIAL, REINFORCED}
    set_level(app, 2, 3)
    assert attributed(app, 4) == {ESSENTIAL, REINFORCED, ADVANCED}


def test_a_user_without_team_or_supervision_receives_nothing(app):
    assert attributed(app, 5) == set()
    with login(app, 5) as client:
        assert client.get(f"{BASE}/modules/{ESSENTIAL}").status_code == 404


def test_managers_are_not_collaborators_and_inherit_the_highest_supervised_level(app):
    with login(app, 1) as admin:
        teams = {t["id"]: t for t in admin.get(f"{BASE}/admin/teams").json()["teams"]}
    assert teams[1]["members_count"] == 1 and teams[2]["members_count"] == 1
    assert teams[1]["manager_ids"] == [2] and teams[2]["manager_ids"] == [2]
    # Commercial (Essential) + Finance (Reinforced) → Sophie is effectively Reinforced.
    assert attributed(app, 2) == {ESSENTIAL, REINFORCED}
    set_level(app, 2, 3)
    assert attributed(app, 2) == {ESSENTIAL, REINFORCED, ADVANCED}


def test_second_team_with_only_a_manager_counts_zero_collaborators_but_trains_the_manager(app):
    """The reported bug: a manager added to a second team with another level."""
    with login(app, 1) as admin:
        created = admin.post(f"{BASE}/admin/teams", headers=HEADERS,
                             json={"name": "IT", "level": 3, "manager_ids": [6]})
        assert created.status_code == 200, created.text
        assert created.json()["team"]["members_count"] == 0
        # The manager is also a member of Commercial: membership and supervision are separate.
        assert admin.patch(f"{BASE}/admin/users/6", headers=HEADERS, json={"team_id": 1}).status_code == 200
        teams = {t["id"]: t for t in admin.get(f"{BASE}/admin/teams").json()["teams"]}
    assert teams[created.json()["team"]["id"]]["members_count"] == 0
    assert teams[1]["members_count"] == 2  # learner 3 + manager 6, who does not supervise Commercial
    assert attributed(app, 6) == {ESSENTIAL, REINFORCED, ADVANCED}


def test_manual_assignment_follows_the_collaborators_team_not_the_manager(app):
    set_level(app, 2, 3)  # Sophie now supervises an Advanced team: her effective level is Advanced
    with login(app, 2) as sophie:
        options = sophie.get(f"{BASE}/manager/members/3/courses").json()
        assert options["team"]["level"] == 1
        assert [course["id"] for course in options["courses"]] == [ESSENTIAL]
        refused = sophie.post(f"{BASE}/manager/members/3/courses", headers=HEADERS, json={"course_id": ADVANCED})
        assert refused.status_code == 422
        accepted = sophie.post(f"{BASE}/manager/members/3/courses", headers=HEADERS,
                               json={"course_id": ESSENTIAL, "deadline": "2030-01-15"})
        assert accepted.status_code == 200, accepted.text
        assert sophie.get(f"{BASE}/manager/members/2/courses").status_code == 404  # herself: not a collaborator
    with login(app, 3) as learner:
        course = next(c for c in learner.get(f"{BASE}/courses").json()["courses"] if c["id"] == ESSENTIAL)
        assert course["deadline"] == "2030-01-15"
    assert attributed(app, 3) == {ESSENTIAL}
    with login(app, 6) as stranger:
        assert stranger.get(f"{BASE}/manager/members/3/courses").status_code == 404


def test_exceptions_add_or_remove_a_course_without_changing_the_level(app):
    with login(app, 1) as admin:
        include = admin.post(f"{BASE}/admin/exceptions", headers=HEADERS,
                             json={"team_id": 1, "course_id": ADVANCED, "mode": "include"})
        assert include.status_code == 200, include.text
        assert admin.post(f"{BASE}/admin/exceptions", headers=HEADERS,
                          json={"user_id": 4, "course_id": REINFORCED, "mode": "exclude"}).status_code == 200
        assert admin.post(f"{BASE}/admin/exceptions", headers=HEADERS,
                          json={"team_id": 1, "user_id": 4, "course_id": ESSENTIAL, "mode": "include"}).status_code == 422
        teams = {t["id"]: t for t in admin.get(f"{BASE}/admin/teams").json()["teams"]}
        assert teams[1]["level"] == 1 and teams[1]["courses_count"] == 2
    assert attributed(app, 3) == {ESSENTIAL, ADVANCED}
    assert attributed(app, 4) == {ESSENTIAL}
    # Sophie supervises Commercial, so she receives its inclusion too; the user exclusion is personal.
    assert attributed(app, 2) == {ESSENTIAL, REINFORCED, ADVANCED}
    with login(app, 1) as admin:
        admin.delete(f"{BASE}/admin/exceptions/{include.json()['exception']['id']}", headers=HEADERS)
    assert attributed(app, 3) == {ESSENTIAL}


def test_manager_dashboard_separates_personal_training_from_supervised_teams(app):
    with login(app, 2) as sophie:
        data = sophie.get(f"{BASE}/manager/dashboard").json()
        assert data["effective_level"] == 2
        assert {course["id"] for course in data["my_courses"]} == {ESSENTIAL, REINFORCED}
        assert {team["id"]: team["level"] for team in data["teams"]} == {1: 1, 2: 2}
        assert data["members_count"] == 2
        finance = sophie.get(f"{BASE}/manager/dashboard", params={"team_id": 2}).json()
        assert [team["id"] for team in finance["teams"]] == [2] and finance["members_count"] == 1
        members = sophie.get(f"{BASE}/manager/members", params={"team_id": 1}).json()["members"]
        assert [member["id"] for member in members] == [3]
    with login(app, 6) as other:
        assert other.get(f"{BASE}/manager/dashboard", params={"team_id": 1}).status_code == 404


def test_team_level_is_required_and_bounded_and_profiles_are_gone(app):
    with login(app, 1) as admin:
        assert admin.post(f"{BASE}/admin/teams", headers=HEADERS, json={"name": "No level"}).status_code == 422
        assert admin.post(f"{BASE}/admin/teams", headers=HEADERS, json={"name": "Bad", "level": 4}).status_code == 422
        assert admin.get(f"{BASE}/admin/profiles").status_code == 404


def test_migration_converts_profiles_and_legacy_managers_idempotently(tmp_path):
    path = tmp_path / "legacy.sqlite"
    application = create_app(f"sqlite:///{path}", "legacy-migration-secret-" * 3, create_tables=True, secure_cookies=False)
    application.state.engine.dispose()
    db = sqlite3.connect(path)
    db.executescript("""
        DROP TABLE platform_course_exceptions;
        ALTER TABLE teams DROP COLUMN level;
        INSERT INTO organizations (id, name, slug, is_active, created_at) VALUES (1, 'Default', 'default', 1, CURRENT_TIMESTAMP);
        INSERT INTO users (id, organization_id, email, name, hashed_password, role, ui_lang, appearance, is_active,
                           created_at, email_notification_frequency)
            VALUES (1, 1, 'm@example.test', 'M', 'x', 'manager', 'fr', 'light', 1, CURRENT_TIMESTAMP, 'all');
        INSERT INTO formation_profiles (id, organization_id, name, level) VALUES (1, 1, 'RH', 2);
        INSERT INTO courses (id, organization_id, title, category, status, level, created_at)
            VALUES (1, 1, 'Avancé', 'other', 'published', 3, CURRENT_TIMESTAMP),
                   (2, 1, 'Essentiel', 'other', 'published', 1, CURRENT_TIMESTAMP);
        INSERT INTO platform_profile_courses (profile_id, course_id) VALUES (1, 1), (1, 2);
        INSERT INTO teams (id, organization_id, name, manager_id, formation_profile_id) VALUES
            (1, 1, 'Avec profil', 1, 1), (2, 1, 'Sans profil', NULL, NULL);
        INSERT INTO platform_team_managers (team_id, user_id) VALUES (2, 99);
    """)
    db.commit()
    env = {**os.environ, "DATABASE_URL": f"sqlite:///{path}"}
    for _ in range(2):
        subprocess.run([sys.executable, str(ROOT / "scripts" / "migrate-team-levels.py")], env=env, check=True,
                       capture_output=True, cwd=ROOT)
    assert dict(db.execute("SELECT id, level FROM teams")) == {1: 2, 2: 3}
    # The profile listed an Advanced course above the team's Reinforced level: kept as an inclusion, once.
    assert db.execute("SELECT team_id, course_id FROM assignments").fetchall() == [(1, 1)]
    assert db.execute("SELECT team_id, user_id FROM platform_team_managers").fetchall() == [(1, 1)]
    db.close()
