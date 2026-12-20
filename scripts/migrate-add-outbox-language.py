"""Migration: add platform_email_outbox.lang (recipient's interface language, used to render the HTML
email's button, footer and text direction). Idempotent; run at startup by scripts/entrypoint.sh.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-outbox-language.py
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
    if any(column["name"] == "lang" for column in inspector.get_columns("platform_email_outbox")):
        print("platform_email_outbox.lang already present, skipping.")
        return
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE platform_email_outbox ADD COLUMN lang VARCHAR(10)"))
    print("Added platform_email_outbox.lang.")


if __name__ == "__main__":
    main()
