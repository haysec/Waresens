"""One-off migration: the application is renamed from Sensyware to Waresens.

Organizations created before the rename still carry the old default company name "Sensyware",
which appears in the sidebar, emails and certificates. Only that exact default is replaced;
any name an administrator chose is left untouched. Safe to re-run.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-rename-waresens.py
"""
import os

from sqlalchemy import create_engine, inspect, text

DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise SystemExit("Set DATABASE_URL to the database to migrate.")

engine = create_engine(DATABASE_URL)
if "global_config" not in inspect(engine).get_table_names():
    # A brand-new database has no tables yet (the app creates them at startup): nothing to migrate.
    print("No global_config table found; nothing to migrate.")
    raise SystemExit(0)
with engine.begin() as conn:
    renamed = conn.execute(text(
        "UPDATE global_config SET company_name = 'Waresens' WHERE company_name = 'Sensyware'")).rowcount
print(f"Renamed the default company name for {renamed} organization(s).")
