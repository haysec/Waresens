"""One-off migration: re-home every course and quiz question under the shared Default Organization.

Course/QuizQuestion authoring moved from per-Organization ADMIN to a single SUPERADMIN-managed
Studio: the catalog is now one shared set of rows, owned by the Organization whose slug is
"default". Any course or question that still belongs to a different Organization (created before
this change, or via the now-removed "seed the default catalog" clone-on-create feature) is
re-parented here.

Runs ONCE per database: Organizations may now author their own private courses, which must never be
moved into the shared catalog. A row in platform_migrations records that the centralization was done;
every later run (the Docker entrypoint runs all migrations at each start) is a no-op.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-centralize-catalog.py
    DATABASE_URL=postgresql://... .venv-native/bin/python scripts/migrate-centralize-catalog.py
"""
import os
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import inspect, text
from sqlmodel import create_engine

DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise SystemExit("Set DATABASE_URL to the database to migrate.")

engine = create_engine(DATABASE_URL)
MIGRATION = "centralize-catalog"


def mark_done(conn):
    conn.execute(text("INSERT INTO platform_migrations (name, applied_at) VALUES (:name, CURRENT_TIMESTAMP)"),
                 {"name": MIGRATION})


def main():
    fresh = not {"organizations", "courses", "quiz_questions"} <= set(inspect(engine).get_table_names())
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE IF NOT EXISTS platform_migrations "
                          "(name VARCHAR(100) PRIMARY KEY, applied_at TIMESTAMP NOT NULL)"))
        if conn.execute(text("SELECT 1 FROM platform_migrations WHERE name = :name"), {"name": MIGRATION}).first():
            print("Catalog already centralized once; organization courses are left untouched.")
            return
        if fresh:
            # A brand-new database (the app creates its tables after this script) starts centralized:
            # mark it now, so the courses its Organizations write later are never re-parented.
            mark_done(conn)
            print("New database: catalog marked as centralized.")
            return
    with engine.begin() as conn:
        default_org_id = conn.execute(text("SELECT id FROM organizations WHERE slug = :slug"),
                                       {"slug": "default"}).scalar()
        if default_org_id is None:
            raise SystemExit("No Organization with slug='default' found. Run "
                             "scripts/migrate-add-organizations.py first.")

        moved_courses = conn.execute(text(
            "UPDATE courses SET organization_id = :default_org_id WHERE organization_id != :default_org_id"),
            {"default_org_id": default_org_id}).rowcount
        moved_questions = conn.execute(text(
            "UPDATE quiz_questions SET organization_id = :default_org_id WHERE organization_id != :default_org_id"),
            {"default_org_id": default_org_id}).rowcount
        mark_done(conn)
        print(f"Re-parented {moved_courses} course(s) and {moved_questions} question(s) to the "
              f"Default Organization (id={default_org_id}).")

        # The French title is `title` once the legacy `_fr` columns are dropped, `title_fr` before.
        columns = {column["name"] for column in inspect(conn).get_columns("courses")}
        title_column = "title" if "title" in columns else "title_fr"
        # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- column name chosen from two literals
        titles = conn.execute(text(
            f"SELECT {title_column} FROM courses WHERE organization_id = :default_org_id"),
            {"default_org_id": default_org_id}).scalars().all()
        duplicates = [title for title, count in Counter(titles).items() if count > 1]
        if duplicates:
            print("\nWarning: the merged catalog now has courses sharing the same French title:")
            for title in duplicates:
                print(f"  - {title!r}")
            print("This is not deduplicated automatically; review and rename or archive as needed "
                 "from the SUPERADMIN Studio.")

    print("\nMigration complete.")


if __name__ == "__main__":
    main()
