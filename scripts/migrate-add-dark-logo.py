"""One-off migration: add global_config.logo_url_dark (a separate logo for dark backgrounds).

Run once against every existing database. Safe to re-run.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-dark-logo.py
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
    if "global_config" not in inspector.get_table_names():
        print("No global_config table found; nothing to migrate.")
        return
    if any(row["name"] == "logo_url_dark" for row in inspector.get_columns("global_config")):
        print("global_config.logo_url_dark already present, skipping.")
        return
    with engine.begin() as conn:
        conn.execute(text("ALTER TABLE global_config ADD COLUMN logo_url_dark VARCHAR(500)"))
    print("Added global_config.logo_url_dark.")


if __name__ == "__main__":
    main()
