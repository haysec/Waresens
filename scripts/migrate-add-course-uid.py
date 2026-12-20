"""Migration: add courses.uid, a stable identifier used by the catalogue export / import to recognise the same
course on another instance (staging → production). Existing rows get a random uid. Idempotent; run at startup
by scripts/entrypoint.sh.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-course-uid.py
"""
import os
import sys
import uuid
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
    with engine.begin() as conn:
        if not any(column["name"] == "uid" for column in inspector.get_columns("courses")):
            conn.execute(text("ALTER TABLE courses ADD COLUMN uid VARCHAR(36)"))
            print("Added courses.uid.")
        missing = [row[0] for row in conn.execute(text("SELECT id FROM courses WHERE uid IS NULL"))]
        for course_id in missing:
            conn.execute(text("UPDATE courses SET uid = :uid WHERE id = :id"), {"uid": str(uuid.uuid4()), "id": course_id})
        if missing:
            print(f"Gave a uid to {len(missing)} course(s).")
        conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_courses_uid ON courses (uid)"))


if __name__ == "__main__":
    main()
