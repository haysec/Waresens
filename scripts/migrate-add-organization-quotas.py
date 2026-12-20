"""One-off migration: add organizations.max_users and organizations.max_courses (NULL = unlimited).

Run once against every existing database. Safe to re-run.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-organization-quotas.py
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
    if "organizations" not in inspector.get_table_names():
        print("No organizations table found; nothing to migrate.")
        return
    existing = {row["name"] for row in inspector.get_columns("organizations")}
    with engine.begin() as conn:
        for column in ("max_users", "max_courses"):
            if column in existing:
                print(f"organizations.{column} already present, skipping.")
                continue
            # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- column names from a hardcoded tuple
            conn.execute(text(f"ALTER TABLE organizations ADD COLUMN {column} INTEGER"))
            print(f"Added organizations.{column}.")


if __name__ == "__main__":
    main()
