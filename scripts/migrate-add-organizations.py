"""One-off migration: introduce Organizations and back-fill existing data into a default one.

Run once against every existing database (the SQLite demo DB and any production Postgres DB)
before deploying the multi-tenant code. Safe to re-run: every step is idempotent.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-organizations.py
    DATABASE_URL=postgresql://... .venv-native/bin/python scripts/migrate-add-organizations.py
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import inspect, text
from sqlmodel import SQLModel, create_engine

from models.organization import Organization

DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise SystemExit("Set DATABASE_URL to the database to migrate.")

engine = create_engine(DATABASE_URL)

# (table, column default expression) — NOT NULL from the start; every existing row backfills
# to the default Organization in the same statement.
DIRECT_NOT_NULL_TABLES = ["teams", "formation_profiles", "courses", "quiz_questions"]
# Stay nullable forever: users.organization_id (a SUPERADMIN has none) and activity_logs
# (parity with its already-nullable user_id).
NULLABLE_BACKFILLED_TABLES = ["users", "activity_logs"]


def has_column(inspector, table, column):
    return any(row["name"] == column for row in inspector.get_columns(table))


def has_index(inspector, table, index_name):
    return any(row["name"] == index_name for row in inspector.get_indexes(table))


def main():
    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())

    with engine.begin() as conn:
        # 1. organizations table.
        if "organizations" not in existing_tables:
            SQLModel.metadata.create_all(conn, tables=[Organization.__table__])
            inspector = inspect(engine)
            print("Created organizations table.")

        # 2. Default Organization row.
        default_org_id = conn.execute(text("SELECT id FROM organizations WHERE slug = :slug"),
                                       {"slug": "default"}).scalar()
        if default_org_id is None:
            result = conn.execute(text(
                "INSERT INTO organizations (name, slug, is_active, created_at) "
                "VALUES (:name, :slug, :is_active, CURRENT_TIMESTAMP)"),
                {"name": "Default Organization", "slug": "default", "is_active": True})
            default_org_id = result.lastrowid if result.lastrowid else conn.execute(
                text("SELECT id FROM organizations WHERE slug = :slug"), {"slug": "default"}).scalar()
            print(f"Created Default Organization (id={default_org_id}).")
        else:
            print(f"Default Organization already exists (id={default_org_id}).")

        # 3. Direct NOT NULL columns, defaulting existing rows to the default Organization.
        for table in DIRECT_NOT_NULL_TABLES:
            if table not in existing_tables:
                continue
            if not has_column(inspector, table, "organization_id"):
                # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- table names from hardcoded lists, default_org_id is an integer read from the database
                conn.execute(text(
                    f"ALTER TABLE {table} ADD COLUMN organization_id INTEGER NOT NULL DEFAULT {default_org_id}"))
                print(f"Added {table}.organization_id (NOT NULL, backfilled to {default_org_id}).")
            else:
                print(f"{table}.organization_id already present, skipping.")

        # 4. Nullable columns, backfilled only for existing rows.
        for table in NULLABLE_BACKFILLED_TABLES:
            if table not in existing_tables:
                continue
            if not has_column(inspector, table, "organization_id"):
                # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- table names from hardcoded lists, default_org_id is an integer read from the database
                conn.execute(text(f"ALTER TABLE {table} ADD COLUMN organization_id INTEGER"))
                # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- table names from hardcoded lists, default_org_id is an integer read from the database
                conn.execute(text(
                    f"UPDATE {table} SET organization_id = {default_org_id} WHERE organization_id IS NULL"))
                print(f"Added {table}.organization_id (nullable, backfilled).")
            else:
                print(f"{table}.organization_id already present, skipping.")

        # 5. global_config: add column, backfill, unique index.
        if "global_config" in existing_tables:
            if not has_column(inspector, "global_config", "organization_id"):
                conn.execute(text("ALTER TABLE global_config ADD COLUMN organization_id INTEGER"))
                # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- table names from hardcoded lists, default_org_id is an integer read from the database
                conn.execute(text(
                    f"UPDATE global_config SET organization_id = {default_org_id} WHERE organization_id IS NULL"))
                print("Added global_config.organization_id (backfilled).")
            if not has_index(inspector, "global_config", "ix_global_config_organization_id"):
                conn.execute(text(
                    "CREATE UNIQUE INDEX ix_global_config_organization_id ON global_config (organization_id)"))
                print("Created unique index on global_config.organization_id.")

        # 6. email_templates: add column, backfill, swap the unique index from (type) to (organization_id, type).
        if "email_templates" in existing_tables:
            if not has_column(inspector, "email_templates", "organization_id"):
                # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- table names from hardcoded lists, default_org_id is an integer read from the database
                conn.execute(text(
                    f"ALTER TABLE email_templates ADD COLUMN organization_id INTEGER "
                    f"NOT NULL DEFAULT {default_org_id}"))
                print(f"Added email_templates.organization_id (backfilled to {default_org_id}).")
            if has_index(inspector, "email_templates", "ix_email_templates_type"):
                conn.execute(text("DROP INDEX ix_email_templates_type"))
                print("Dropped the old global-unique index on email_templates.type.")
            if not has_index(inspector, "email_templates", "ix_email_templates_organization_id_type"):
                conn.execute(text(
                    "CREATE UNIQUE INDEX ix_email_templates_organization_id_type "
                    "ON email_templates (organization_id, type)"))
                print("Created composite unique index on email_templates(organization_id, type).")

        # 7. platform_integrations: rebuild with a composite (organization_id, provider) primary key.
        if "platform_integrations" in existing_tables and not has_column(inspector, "platform_integrations", "organization_id"):
            conn.execute(text("""
                CREATE TABLE platform_integrations_new (
                    organization_id INTEGER NOT NULL,
                    provider VARCHAR(50) NOT NULL,
                    api_key_encrypted TEXT,
                    model VARCHAR(200),
                    updated_at TIMESTAMP,
                    PRIMARY KEY (organization_id, provider)
                )
            """))
            # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- table names from hardcoded lists, default_org_id is an integer read from the database
            conn.execute(text(
                f"INSERT INTO platform_integrations_new "
                f"(organization_id, provider, api_key_encrypted, model, updated_at) "
                f"SELECT {default_org_id}, provider, api_key_encrypted, model, updated_at FROM platform_integrations"))
            conn.execute(text("DROP TABLE platform_integrations"))
            conn.execute(text("ALTER TABLE platform_integrations_new RENAME TO platform_integrations"))
            print(f"Rebuilt platform_integrations with a composite primary key (backfilled to {default_org_id}).")
        elif "platform_integrations" in existing_tables:
            print("platform_integrations already migrated, skipping.")

    print("\nMigration complete. Verify with:")
    print("  DATABASE_URL=... .venv-native/bin/python scripts/check-schema.py")


if __name__ == "__main__":
    main()
