"""Regression: databases migrated by migrate-add-translations.py kept NOT NULL `_fr`/`_en` columns, which made
every new course, module and question fail. The startup check must say so, and the follow-up migration fixes it."""
import os
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest
from sqlmodel import Session

from api.main import create_app
from models import Course, Module, Organization, QuizQuestion

ROOT = Path(__file__).resolve().parents[1]
SECRET = "legacy-i18n-columns-secret-" * 3  # gitleaks:allow -- throwaway JWT signing key of an isolated test database
LEGACY = {"courses": ["title_fr VARCHAR(255) NOT NULL", "title_en VARCHAR(255) NOT NULL", "description_fr TEXT"],
          "modules": ["title_fr VARCHAR(255) NOT NULL", "title_en VARCHAR(255) NOT NULL"],
          "quiz_questions": ["question_text_fr TEXT NOT NULL", "question_text_en TEXT NOT NULL", "choices_fr JSON"]}


def legacy_database(path):
    """A database in the post-translations-migration shape: canonical columns + the old required ones."""
    create_app(f"sqlite:///{path}", SECRET, create_tables=True, secure_cookies=False).state.engine.dispose()
    db = sqlite3.connect(path)
    db.execute("PRAGMA foreign_keys=OFF")
    for table, extra in LEGACY.items():
        sql = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone()[0]
        db.execute(f"DROP TABLE {table}")
        start = sql.index("(") + 1  # columns must come before table constraints
        db.execute(sql[:start] + ", ".join(extra) + ", " + sql[start:])
    db.execute("INSERT INTO organizations (id, name, slug, is_active, created_at) VALUES (1, 'Default', 'default', 1, CURRENT_TIMESTAMP)")
    db.commit()
    db.close()


def test_startup_reports_blocking_legacy_columns_and_the_migration_fixes_inserts(tmp_path):
    path = tmp_path / "migrated.sqlite3"
    legacy_database(path)
    with pytest.raises(RuntimeError, match="migrate-drop-legacy-i18n-columns"):
        create_app(f"sqlite:///{path}", SECRET, secure_cookies=False)

    env = {**os.environ, "DATABASE_URL": f"sqlite:///{path}"}
    for _ in range(2):  # idempotent
        subprocess.run([sys.executable, str(ROOT / "scripts" / "migrate-drop-legacy-i18n-columns.py")], env=env, check=True,
                       capture_output=True, cwd=ROOT)
    assert (tmp_path / "migrated.sqlite3.bak-before-drop-legacy-i18n").exists()
    db = sqlite3.connect(path)
    for table in LEGACY:
        assert not [row for row in db.execute(f"PRAGMA table_info({table})") if row[1].endswith(("_fr", "_en")) and row[1].split("_")[0] in ("title", "question", "description", "choices")]
    db.close()

    application = create_app(f"sqlite:///{path}", SECRET, secure_cookies=False)
    with Session(application.state.engine) as session:
        assert session.get(Organization, 1)
        course = Course(organization_id=1, title="Nouveau cours", category="phishing", level=1)
        session.add(course)
        session.flush()
        module = Module(course_id=course.id, title="Module", content_type="learning_blocks", order_index=0)
        session.add(module)
        session.flush()
        session.add(QuizQuestion(organization_id=1, module_id=module.id, question_text="Q ?", question_type="true_false", correct_answer="true"))
        session.commit()


def test_migration_refuses_a_database_that_was_not_translated(tmp_path):
    path = tmp_path / "untranslated.sqlite3"
    legacy_database(path)
    db = sqlite3.connect(path)
    db.execute("DROP TABLE translations")
    db.commit()
    db.close()
    result = subprocess.run([sys.executable, str(ROOT / "scripts" / "migrate-drop-legacy-i18n-columns.py")],
                            env={**os.environ, "DATABASE_URL": f"sqlite:///{path}"}, capture_output=True, text=True, cwd=ROOT)
    assert result.returncode != 0 and "migrate-add-translations" in (result.stderr + result.stdout)
    assert not (tmp_path / "untranslated.sqlite3.bak-before-drop-legacy-i18n").exists()
