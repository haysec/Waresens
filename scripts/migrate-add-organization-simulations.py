"""Migration: add organizations.simulations_enabled (whether an organisation's members receive the simulations).
Existing organisations keep receiving them. Idempotent; run at startup by scripts/entrypoint.sh.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-organization-simulations.py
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
    if any(column["name"] == "simulations_enabled" for column in inspector.get_columns("organizations")):
        print("organizations.simulations_enabled already present, skipping.")
        return
    default = "TRUE" if engine.dialect.name == "postgresql" else "1"
    with engine.begin() as conn:
        # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- DDL with no input: the default is one of two literals chosen by dialect
        conn.execute(text(f"ALTER TABLE organizations ADD COLUMN simulations_enabled BOOLEAN NOT NULL DEFAULT {default}"))
    print("Added organizations.simulations_enabled.")


if __name__ == "__main__":
    main()
