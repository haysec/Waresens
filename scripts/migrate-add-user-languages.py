"""Migration: split the user's language into ui_lang (interface) and course_lang (course content).

- users.lang is renamed to users.ui_lang and widened to VARCHAR(10) (BCP 47 tags such as "zh-CN");
- users.course_lang VARCHAR(10) NULL is added (NULL = same language as the interface);
- native_media_bookmarks.lang and global_config.default_lang are widened to VARCHAR(10);
- legacy "zh" codes become "zh-CN" (translations, bookmarks, users, organization defaults).

Idempotent: safe to run on every startup (scripts/entrypoint.sh does).

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-user-languages.py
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


def columns(inspector, table):
    return {row["name"]: row for row in inspector.get_columns(table)}


def widen(conn, table, column, info):
    # SQLite does not enforce VARCHAR lengths; PostgreSQL needs an explicit type change.
    length = getattr(info["type"], "length", None) if info else None
    if engine.dialect.name == "postgresql" and length is not None and length < 10:
        # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- DDL identifiers come from hardcoded call sites, never user input
        conn.execute(text(f"ALTER TABLE {table} ALTER COLUMN {column} TYPE VARCHAR(10)"))


def main():
    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    if "users" not in tables:
        print("No users table found; nothing to migrate.")
        return
    with engine.begin() as conn:
        user_columns = columns(inspector, "users")
        if "ui_lang" not in user_columns and "lang" in user_columns:
            conn.execute(text("ALTER TABLE users RENAME COLUMN lang TO ui_lang"))
            print("Renamed users.lang to users.ui_lang.")
        widen(conn, "users", "ui_lang", user_columns.get("ui_lang") or user_columns.get("lang"))
        if "course_lang" not in user_columns:
            conn.execute(text("ALTER TABLE users ADD COLUMN course_lang VARCHAR(10)"))
            print("Added users.course_lang.")
        conn.execute(text("UPDATE users SET ui_lang = 'zh-CN' WHERE ui_lang = 'zh'"))
        if "native_media_bookmarks" in tables:
            widen(conn, "native_media_bookmarks", "lang", columns(inspector, "native_media_bookmarks").get("lang"))
            conn.execute(text("UPDATE native_media_bookmarks SET lang = 'zh-CN' WHERE lang = 'zh'"))
        if "global_config" in tables and "default_lang" in columns(inspector, "global_config"):
            widen(conn, "global_config", "default_lang", columns(inspector, "global_config")["default_lang"])
            conn.execute(text("UPDATE global_config SET default_lang = 'zh-CN' WHERE default_lang = 'zh'"))
        if "translations" in tables:
            # Keep an existing zh-CN row rather than overwrite it with its legacy duplicate.
            conn.execute(text(
                "DELETE FROM translations WHERE lang = 'zh' AND EXISTS (SELECT 1 FROM translations AS t2 "
                "WHERE t2.lang = 'zh-CN' AND t2.scope = translations.scope AND t2.scope_id = translations.scope_id "
                "AND t2.block_id = translations.block_id AND t2.field = translations.field)"))
            conn.execute(text("UPDATE translations SET lang = 'zh-CN' WHERE lang = 'zh'"))
    print("User languages migration complete.")


if __name__ == "__main__":
    main()
