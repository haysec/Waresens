"""Interface and course languages: canonical list, fallback chain, profile and migration."""
import os
import sqlite3
import subprocess
import sys
from pathlib import Path

from sqlmodel import Session, select

from api.languages import UI_LANGUAGES, content_chain, lookup_chain, normalize
from models import User
from models.config import GlobalConfig
from models.translation import Translation
from tests.test_multitenancy import HEADERS, PASSWORD, admin_a, app, login, superadmin  # noqa: F401

ROOT = Path(__file__).resolve().parents[1]


class Person:
    def __init__(self, ui_lang="fr", course_lang=None):
        self.ui_lang, self.course_lang = ui_lang, course_lang


def test_initial_interface_languages_and_legacy_codes():
    assert UI_LANGUAGES == ("fr", "en", "es", "de", "it", "pt", "nl", "pl", "ro", "ar", "zh-CN", "ja", "ru")
    assert normalize("zh") == "zh-CN" and normalize("xx") is None


def test_content_chain_follows_course_then_interface_then_organization_then_french():
    assert content_chain(Person("es"), "en").chain == ("es", "en", "fr")
    assert content_chain(Person("es", "de"), "en").chain == ("de", "es", "en", "fr")
    assert content_chain(Person("es"), "en", requested="it").chain == ("it", "es", "en", "fr")
    assert lookup_chain(content_chain(Person("es"), "en", requested="fr")) == []
    assert lookup_chain(content_chain(Person("fr"), "en")) == []  # French interface stops at the source


def test_profile_sets_interface_and_course_languages(app):
    with login(app, "learner-a@example.test") as learner:
        response = learner.patch("/api/native/profile", headers=HEADERS, json={"ui_lang": "es", "course_lang": "de"})
        assert response.status_code == 200, response.text
        me = learner.get("/api/native/me").json()["user"]
        assert (me["ui_lang"], me["course_lang"], me["lang"]) == ("es", "de", "es")
        assert learner.patch("/api/native/profile", headers=HEADERS, json={"course_lang": None}).status_code == 200
        assert learner.get("/api/native/me").json()["user"]["course_lang"] is None
        assert learner.patch("/api/native/profile", headers=HEADERS, json={"ui_lang": "xx"}).status_code == 422
        assert learner.patch("/api/native/profile", headers=HEADERS, json={"lang": "it"}).status_code == 200  # legacy alias
        assert learner.get("/api/native/me").json()["user"]["ui_lang"] == "it"


def test_new_accounts_start_in_the_organization_default_language(admin_a, app):
    with Session(app.state.engine) as session:
        session.add(GlobalConfig(organization_id=1, default_lang="de"))
        session.commit()
    created = admin_a.post("/api/native/admin/users", headers=HEADERS, json={"email": "neu@example.test", "name": "Neu"})
    assert created.status_code == 200, created.text
    assert created.json()["user"]["ui_lang"] == "de" and created.json()["user"]["course_lang"] is None


def test_course_titles_walk_the_fallback_chain(app):
    with Session(app.state.engine) as session:
        session.add(GlobalConfig(organization_id=1, default_lang="en"))
        session.add(Translation(scope="course", scope_id=1, block_id="", field="title", lang="en", value="Course A", source_hash="x"))
        learner = session.get(User, 4)
        learner.ui_lang, learner.team_id = "es", 10
        session.add(learner)
        session.commit()
    with login(app, "learner-a@example.test") as client:
        titles = {c["id"]: c["title"] for c in client.get("/api/native/courses").json()["courses"]}
        assert titles[1] == "Course A"  # no Spanish yet: organization default (English)
        with Session(app.state.engine) as session:
            session.add(Translation(scope="course", scope_id=1, block_id="", field="title", lang="es", value="Curso A", source_hash="x"))
            session.commit()
        titles = {c["id"]: c["title"] for c in client.get("/api/native/courses").json()["courses"]}
        assert titles[1] == "Curso A"
        assert {c["id"]: c["title"] for c in client.get("/api/native/courses?lang=fr").json()["courses"]}[1] == "Cours A"


def test_migration_splits_the_legacy_language_column(tmp_path):
    path = tmp_path / "legacy.sqlite"
    db = sqlite3.connect(path)
    db.executescript("""
        CREATE TABLE users (id INTEGER PRIMARY KEY, email VARCHAR(255), lang VARCHAR(2) NOT NULL DEFAULT 'fr');
        CREATE TABLE translations (id INTEGER PRIMARY KEY, scope VARCHAR(20), scope_id INTEGER, block_id VARCHAR(64),
                                   field VARCHAR(80), lang VARCHAR(8), value TEXT);
        INSERT INTO users (id, email, lang) VALUES (1, 'a@example.test', 'en');
        INSERT INTO translations (scope, scope_id, block_id, field, lang, value) VALUES ('course', 1, '', 'title', 'zh', '课程');
    """)
    db.commit(); db.close()
    env = {**os.environ, "DATABASE_URL": f"sqlite:///{path}"}
    for _ in range(2):  # idempotent
        subprocess.run([sys.executable, str(ROOT / "scripts" / "migrate-add-user-languages.py")], env=env, check=True, capture_output=True)
    db = sqlite3.connect(path)
    assert db.execute("SELECT ui_lang, course_lang FROM users").fetchone() == ("en", None)
    assert db.execute("SELECT lang FROM translations").fetchone() == ("zh-CN",)
