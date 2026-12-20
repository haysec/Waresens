"""One-off migration: add platform_email_outbox.html (a ready-made HTML version, used by awareness capsules).

Run once against every existing database. Safe to re-run.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-outbox-html.py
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
    if "platform_email_outbox" not in inspector.get_table_names():
        print("No platform_email_outbox table found; nothing to migrate.")
        return
    if any(row["name"] == "html" for row in inspector.get_columns("platform_email_outbox")):
        print("platform_email_outbox.html already present, skipping.")
        return
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE platform_email_outbox ADD COLUMN html TEXT"))
    print("Added platform_email_outbox.html.")


if __name__ == "__main__":
    main()
