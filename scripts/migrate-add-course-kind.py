"""Migration: add courses.kind ("course" | "simulation"), which separates the Simulations section from the
courses. Existing rows become "course". Idempotent; run at startup by scripts/entrypoint.sh.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-course-kind.py
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import inspect, text
from sqlmodel import create_engine

DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise SystemExit("Set DATABASE_URL to the database to migrate.")

engine = create_engine(DATABASE_URL)


def main():
    inspector = inspect(engine)
    if "courses" not in inspector.get_table_names():
        print("No courses table found; nothing to migrate.")
        return
    if any(column["name"] == "kind" for column in inspector.get_columns("courses")):
        print("courses.kind already present, skipping.")
        return
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE courses ADD COLUMN kind VARCHAR(20) NOT NULL DEFAULT 'course'"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_courses_kind ON courses (kind)"))
    print("Added courses.kind.")


if __name__ == "__main__":
    main()
