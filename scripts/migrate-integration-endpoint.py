"""One-off migration: a single AI connection with its own endpoint.

Adds platform_integrations.base_url, then turns the saved OpenRouter integration into the single
"default" connection (endpoint https://openrouter.ai/api/v1, same key and model). Rows of providers
that were never implemented (openai, anthropic) are removed. Safe to re-run.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-integration-endpoint.py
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
OPENROUTER_URL = "https://openrouter.ai/api/v1"


def main():
    inspector = inspect(engine)
    if "platform_integrations" not in inspector.get_table_names():
        print("No platform_integrations table found; nothing to migrate.")
        return
    with engine.begin() as conn:
        if not any(column["name"] == "base_url" for column in inspector.get_columns("platform_integrations")):
            conn.execute(text("ALTER TABLE platform_integrations ADD COLUMN base_url VARCHAR(500)"))
            print("Added platform_integrations.base_url.")
        moved = conn.execute(text(
            "UPDATE platform_integrations SET provider = 'default', base_url = :url "
            "WHERE provider = 'openrouter' AND organization_id NOT IN "
            "(SELECT organization_id FROM (SELECT organization_id FROM platform_integrations WHERE provider = 'default') AS existing)"),
            {"url": OPENROUTER_URL}).rowcount
        removed = conn.execute(text("DELETE FROM platform_integrations WHERE provider <> 'default'")).rowcount
    print(f"Converted {moved} OpenRouter integration(s) to the single AI connection; removed {removed} other row(s).")


if __name__ == "__main__":
    main()
