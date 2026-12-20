"""One-off migration: remove the leftover bilingual columns that block inserts after the i18n migration.

`migrate-add-translations.py` moved course/module/question text to canonical French columns plus the
`translations` table, and left the old `_fr`/`_en` columns in place assuming they were harmless. They are
not: several are NOT NULL without a default (courses.title_fr, modules.title_fr,
quiz_questions.question_text_fr…), so every new course, module or question fails with
"NOT NULL constraint failed" once the app stops writing them.

What this does (idempotent, safe to re-run):
  1. Refuses to run unless `migrate-add-translations.py` has been applied: the `translations` table
     exists and every row has its canonical value (courses.title, modules.title,
     quiz_questions.question_text). Nothing is dropped from a database that still depends on them.
  2. SQLite (cannot relax NOT NULL in place): copies the database file next to itself
     (`<name>.bak-before-drop-legacy-i18n`), then drops the obsolete columns listed below.
  3. PostgreSQL: keeps the columns and only drops their NOT NULL constraint (nothing deleted).

Only these legacy columns are touched — never the bilingual pairs the app still uses
(modules.content_url_fr/en and article_fr/en for legacy content, quiz_questions.explanation_video_url_fr/en).

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-drop-legacy-i18n-columns.py
    DATABASE_URL=postgresql://... .venv-native/bin/python scripts/migrate-drop-legacy-i18n-columns.py
"""
import os
import shutil
import sys
from pathlib import Path

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import make_url

LEGACY = {
    "courses": ["title_fr", "title_en", "description_fr", "description_en"],
    "modules": ["title_fr", "title_en"],
    "quiz_questions": ["question_text_fr", "question_text_en", "choices_fr", "choices_en",
                       "explanation_text_fr", "explanation_text_en"],
}
CANONICAL = {"courses": "title", "modules": "title", "quiz_questions": "question_text"}

DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise SystemExit("Set DATABASE_URL to the database to migrate.")
url = make_url(DATABASE_URL)
engine = create_engine(DATABASE_URL)
inspector = inspect(engine)
tables = set(inspector.get_table_names())

present = {table: [c["name"] for c in inspector.get_columns(table) if c["name"] in LEGACY[table]]
           for table in LEGACY if table in tables}
present = {table: columns for table, columns in present.items() if columns}
if not present:
    print("No legacy bilingual column left; nothing to do.")
    sys.exit(0)

# 1. Only after the translations migration, and only if every row has its canonical value.
if "translations" not in tables:
    raise SystemExit("The translations table is missing: run scripts/migrate-add-translations.py first.")
with engine.connect() as conn:
    for table, column in CANONICAL.items():
        if table not in present:
            continue
        if column not in {c["name"] for c in inspector.get_columns(table)}:
            raise SystemExit(f"{table}.{column} is missing: run scripts/migrate-add-translations.py first.")
        # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- table and column from the hardcoded CANONICAL mapping, never user input
        empty = conn.execute(text(f"SELECT COUNT(*) FROM {table} WHERE {column} IS NULL")).scalar()
        if empty:
            raise SystemExit(f"{empty} row(s) in {table} have no {column}: run scripts/migrate-add-translations.py first.")

if url.get_backend_name() == "sqlite":
    # 2. SQLite: back up, then drop the obsolete columns.
    database = Path(url.database)
    backup = database.with_name(database.name + ".bak-before-drop-legacy-i18n")
    if not backup.exists():
        engine.dispose()
        shutil.copy2(database, backup)
        print(f"Backup written to {backup}")
    with engine.begin() as conn:
        for table, columns in present.items():
            for column in columns:
                # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- DDL identifiers from the hardcoded LEGACY list matched against the schema
                conn.execute(text(f'ALTER TABLE {table} DROP COLUMN "{column}"'))
                print(f"Dropped {table}.{column}")
else:
    # 3. PostgreSQL (and others): keep the data, only remove the NOT NULL constraint.
    with engine.begin() as conn:
        for table, columns in present.items():
            required = {c["name"] for c in inspect(conn).get_columns(table) if not c["nullable"]}
            for column in columns:
                if column in required:
                    # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- DDL identifiers from the hardcoded LEGACY list matched against the schema
                    conn.execute(text(f'ALTER TABLE {table} ALTER COLUMN "{column}" DROP NOT NULL'))
                    print(f"Made {table}.{column} optional")
print("Done.")
