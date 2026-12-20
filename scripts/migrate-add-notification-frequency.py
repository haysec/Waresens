"""One-off migration: add users.email_notification_frequency (default "all").

Run once against every existing database. Safe to re-run.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-notification-frequency.py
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
    if "users" not in inspector.get_table_names():
        print("No users table found; nothing to migrate.")
        return
    if any(row["name"] == "email_notification_frequency" for row in inspector.get_columns("users")):
        print("users.email_notification_frequency already present, skipping.")
        return
    with engine.begin() as conn:
        conn.execute(text(
            "ALTER TABLE users ADD COLUMN email_notification_frequency VARCHAR(20) NOT NULL DEFAULT 'all'"))
    print("Added users.email_notification_frequency.")


if __name__ == "__main__":
    main()
