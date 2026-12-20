"""Migration: add quiz_questions.exam_course_id and exam_module_id (the exam question pool of a course). The exam
tables themselves are created at startup like the other platform tables. Idempotent; run by scripts/entrypoint.sh.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-exam-pool.py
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
    if "quiz_questions" not in inspector.get_table_names():
        print("No quiz_questions table found; nothing to migrate.")
        return
    present = {column["name"] for column in inspector.get_columns("quiz_questions")}
    with engine.begin() as conn:
        if "exam_course_id" not in present:
            conn.execute(text("ALTER TABLE quiz_questions ADD COLUMN exam_course_id INTEGER REFERENCES courses(id)"))
            print("Added quiz_questions.exam_course_id.")
        if "exam_module_id" not in present:
            conn.execute(text("ALTER TABLE quiz_questions ADD COLUMN exam_module_id INTEGER"))
            print("Added quiz_questions.exam_module_id.")
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_quiz_questions_exam_course_id ON quiz_questions (exam_course_id)"))
        conn.execute(text("CREATE INDEX IF NOT EXISTS ix_quiz_questions_exam_module_id ON quiz_questions (exam_module_id)"))


if __name__ == "__main__":
    main()
