"""One-off migration: make quiz_questions.choices a real JSON column on PostgreSQL.

`migrate-add-translations.py` used to create the canonical `choices` column as TEXT. The model declares it
JSON: on SQLite the declared type does not matter (values are decoded either way), but on PostgreSQL a TEXT
column comes back as a plain string ('["A","B"]'), which breaks every question-bank question's answers.

What this does (idempotent, safe to re-run):
  - PostgreSQL: if quiz_questions.choices is TEXT/VARCHAR, convert it in place to JSON (empty strings
    become NULL). Values are kept.
  - SQLite and others: nothing to do.

Usage:
    DATABASE_URL=postgresql://... .venv-native/bin/python scripts/migrate-fix-question-choices-json.py
"""
import os

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.engine import make_url

DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise SystemExit("Set DATABASE_URL to the database to migrate.")
if make_url(DATABASE_URL).get_backend_name() != "postgresql":
    print("Not PostgreSQL: column types are not enforced, nothing to do.")
    raise SystemExit(0)
engine = create_engine(DATABASE_URL)
inspector = inspect(engine)
if "quiz_questions" not in inspector.get_table_names():
    print("No quiz_questions table; nothing to do.")
    raise SystemExit(0)
column = next((c for c in inspector.get_columns("quiz_questions") if c["name"] == "choices"), None)
if column is None:
    print("quiz_questions.choices is missing: run scripts/migrate-add-translations.py first.")
    raise SystemExit(0)
kind = str(column["type"]).upper()
if kind.startswith(("JSON", "JSONB")):
    print("quiz_questions.choices is already JSON; nothing to do.")
    raise SystemExit(0)
with engine.begin() as conn:
    conn.execute(text("ALTER TABLE quiz_questions ALTER COLUMN choices TYPE JSON USING NULLIF(choices, '')::json"))
print(f"Converted quiz_questions.choices from {kind} to JSON.")
