"""One-off migration: introduce the multi-language `translations` table and make French the single
canonical/source language on Course/Module/QuizQuestion and inside `learning_blocks` JSON content.

Run once against every existing database (the SQLite demo DB and any production Postgres DB)
before deploying the i18n-aware code. Safe to re-run: every step is idempotent.

What this does, in order:
  1. Create the `translations` table.
  2. courses/modules (title, description) and quiz_questions (question_text, explanation_text,
     choices): add the new canonical column, backfill it from the old `_fr` column, then for every
     row where the old `_en` column is non-empty and different from the (now-migrated) French value,
     insert a Translation row with status="reviewed" (this is pre-existing human-authored English,
     never "generated") and source_hash computed on the migrated French value.
  3. For `learning_blocks` JSON in Module.article_fr: convert every block from the old `_fr`/`_en`
     shape to the new canonical shape (via api.learning_schema.convert_legacy_block — the same
     converter api/cli.py's catalog seeding uses, so the two paths can never drift apart), extract
     each block's English leaves into Translation rows (scope="block"), and rewrite article_fr to
     the new schema_version=2 JSON. This also generates stable Card ids and rewrites `scenario`
     blocks' flat body/choices/correct_answer/explanation into the new `steps` shape.
  4. Verify: reparse every migrated module with the new schema and abort BEFORE committing that
     module's JSON rewrite if it doesn't parse — a shape bug here would corrupt real course content,
     not just a column.
  5. Legacy content (article/video/pdf/phishing_sim/interactive_slides) is left untouched — it keeps
     its existing `_fr`/`_en` bilingual pair, out of scope for `translations` (see
     api/content.py's and models/course.py's module docstrings).

The old `_fr`/`_en` columns are not dropped here. They are NOT harmless: several are NOT NULL without
a default, so new courses/modules/questions fail until scripts/migrate-drop-legacy-i18n-columns.py is
run right after this script (the app refuses to start on such a database and says so).

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-add-translations.py
    DATABASE_URL=postgresql://... .venv-native/bin/python scripts/migrate-add-translations.py
"""
import hashlib
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import inspect, text
from sqlmodel import Session, SQLModel, create_engine, select

DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise SystemExit("Set DATABASE_URL to the database to migrate.")

engine = create_engine(DATABASE_URL)


def has_column(inspector, table, column):
    return any(row["name"] == column for row in inspector.get_columns(table))


def add_column_if_missing(conn, inspector, table, column, coltype):
    if has_column(inspector, table, column):
        print(f"{table}.{column} already present, skipping.")
        return False
    # nosemgrep: python.sqlalchemy.security.audit.avoid-sqlalchemy-text.avoid-sqlalchemy-text -- table/column names come from a hardcoded call site, never user input
    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {column} {coltype}"))
    print(f"Added {table}.{column}.")
    return True


def step_1_create_table():
    from models import Translation
    inspector = inspect(engine)
    if "translations" in inspector.get_table_names():
        print("translations table already present, skipping.")
        return
    with engine.begin() as conn:
        SQLModel.metadata.create_all(conn, tables=[Translation.__table__])
    print("Created translations table.")


def step_2_flat_fields():
    from models import Translation
    inspector = inspect(engine)
    # Once scripts/migrate-drop-legacy-i18n-columns.py has run, the `_fr`/`_en` source columns are gone and
    # there is nothing left to backfill: skip, so re-running every migration at startup stays safe.
    if not has_column(inspector, "courses", "title_fr"):
        print("Legacy _fr/_en columns already dropped; canonical columns are in place, skipping.")
        return
    with engine.begin() as conn:
        add_column_if_missing(conn, inspector, "courses", "title", "VARCHAR(255)")
        add_column_if_missing(conn, inspector, "courses", "description", "TEXT")
        add_column_if_missing(conn, inspector, "modules", "title", "VARCHAR(255)")
        add_column_if_missing(conn, inspector, "quiz_questions", "question_text", "TEXT")
        add_column_if_missing(conn, inspector, "quiz_questions", "choices", "JSON")  # JSON, as in models/quiz.py (TEXT broke PostgreSQL reads)
        add_column_if_missing(conn, inspector, "quiz_questions", "explanation_text", "TEXT")
        conn.execute(text("UPDATE courses SET title = title_fr WHERE title IS NULL"))
        conn.execute(text("UPDATE courses SET description = description_fr WHERE description IS NULL"))
        conn.execute(text("UPDATE modules SET title = title_fr WHERE title IS NULL"))
        conn.execute(text("UPDATE quiz_questions SET question_text = question_text_fr WHERE question_text IS NULL"))
        conn.execute(text("UPDATE quiz_questions SET choices = choices_fr WHERE choices IS NULL"))
        conn.execute(text("UPDATE quiz_questions SET explanation_text = explanation_text_fr WHERE explanation_text IS NULL"))
    print("Backfilled courses/modules/quiz_questions canonical French columns.")

    def as_choice_list(value):
        if isinstance(value, str):
            value = json.loads(value) if value.strip() else None
        return value or []

    def seed_reviewed(session, scope, scope_id, field, canonical, english):
        canonical = canonical or ""
        if not english or english == canonical:
            return
        exists = session.exec(select(Translation).where(Translation.scope == scope, Translation.scope_id == scope_id,
            Translation.block_id == "", Translation.field == field, Translation.lang == "en")).first()
        if exists:
            return
        session.add(Translation(scope=scope, scope_id=scope_id, block_id="", field=field, lang="en",
            value=english, status="reviewed", source_hash=hashlib.sha256(canonical.encode()).hexdigest()))

    # The Course/Module/QuizQuestion SQLModel classes no longer declare the old `_fr`/`_en` columns
    # (they've been renamed to the canonical names above), so the still-present `_en` columns are
    # read with a raw textual SELECT via session.execute() rather than the ORM.
    with Session(engine) as session:
        rows = session.execute(text("SELECT id, title, description, title_en, description_en FROM courses")).all()
        for row in rows:
            seed_reviewed(session, "course", row.id, "title", row.title, row.title_en)
            seed_reviewed(session, "course", row.id, "description", row.description, row.description_en)
        rows = session.execute(text("SELECT id, title, title_en FROM modules")).all()
        for row in rows:
            seed_reviewed(session, "module", row.id, "title", row.title, row.title_en)
        rows = session.execute(text("SELECT id, question_text, choices, explanation_text, "
                                    "question_text_en, choices_en, explanation_text_en FROM quiz_questions")).all()
        for row in rows:
            seed_reviewed(session, "question", row.id, "question_text", row.question_text, row.question_text_en)
            seed_reviewed(session, "question", row.id, "explanation_text", row.explanation_text, row.explanation_text_en)
            # JSON columns come back as lists on PostgreSQL and as raw text on SQLite: compare and hash the
            # decoded lists, serialized the way api/platform.py does, so the seed never looks "outdated".
            choices, choices_en = as_choice_list(row.choices), as_choice_list(row.choices_en)
            if choices_en and choices_en != choices:
                seed_reviewed(session, "question", row.id, "choices", json.dumps(choices, ensure_ascii=False),
                              json.dumps(choices_en, ensure_ascii=False))
        session.commit()
    print("Seeded reviewed English translations for courses/modules/quiz_questions.")


def step_3_learning_blocks():
    from api.learning_schema import convert_legacy_block, validate_learning_content
    from api.platform import _block_targets
    from models import Module, Translation

    def seed_reviewed_block(session, module_id, block_id, field, canonical, english):
        if not english or english == canonical:
            return
        exists = session.exec(select(Translation).where(Translation.scope == "block", Translation.scope_id == module_id,
            Translation.block_id == block_id, Translation.field == field, Translation.lang == "en")).first()
        if exists:
            return
        session.add(Translation(scope="block", scope_id=module_id, block_id=block_id, field=field, lang="en",
            value=english, status="reviewed", source_hash=hashlib.sha256((canonical or "").encode()).hexdigest()))

    converted_count = 0
    with Session(engine) as session:
        modules = session.exec(select(Module).where(Module.content_type == "learning_blocks")).all()
        for module in modules:
            try:
                raw = json.loads(module.article_fr or "{}")
            except ValueError:
                print(f"WARNING: module {module.id} has invalid JSON, skipping.")
                continue
            if raw.get("schema_version") == 2:
                continue  # already migrated
            new_blocks, block_english = [], {}
            for index, old_block in enumerate(raw.get("blocks", [])):
                new_block, english = convert_legacy_block(old_block, index)
                new_blocks.append(new_block)
                if english:
                    block_english[new_block["id"]] = english
            new_content = {"type": "learning_blocks", "schema_version": 2, "blocks": new_blocks}
            try:
                validate_learning_content(new_content)
            except ValueError as exc:
                raise SystemExit(f"ABORTING before commit: module {module.id} would no longer parse "
                                  f"after conversion ({exc}). No changes have been committed for this module.")
            canonical_by_id = {block["id"]: block for block in new_blocks}
            for block_id, english in block_english.items():
                canonical_by_field = {field: value for _, _, _, field, value
                                      in _block_targets(module.id, canonical_by_id[block_id])}
                for field, value in english.items():
                    seed_reviewed_block(session, module.id, block_id, field, canonical_by_field.get(field, ""), value)
            module.article_fr = json.dumps(new_content, ensure_ascii=False)
            session.add(module)
            converted_count += 1
        session.commit()
    print(f"Converted {converted_count} learning_blocks module(s) to schema_version 2.")


def step_4_verify():
    from api.content import parse_content
    from api.platform import hydrate_questions
    from models import Module
    failures = []
    with Session(engine) as session:
        modules = session.exec(select(Module)).all()
        for module in modules:
            hydrate_questions(session, module)
            try:
                parse_content(module, "fr")
            except (ValueError, TypeError, KeyError, AttributeError) as exc:
                if module.content_type == "learning_blocks":
                    failures.append((module.id, str(exc)))
                else:
                    # Legacy content (article/video/pdf…) is never rewritten here: an empty draft was already
                    # unplayable before, and must not block the deploy (the entrypoint runs this at every start).
                    print(f"WARNING: module {module.id} ({module.content_type}) does not parse: {exc}")
    if failures:
        details = "\n".join(f"  module {module_id}: {message}" for module_id, message in failures)
        raise SystemExit(f"VERIFICATION FAILED — {len(failures)} module(s) no longer parse:\n{details}")
    print(f"Verified {len(modules)} module(s) parse correctly in French.")


def main():
    # A brand-new database has no tables yet (the app creates them at startup): nothing to migrate.
    if "courses" not in inspect(engine).get_table_names():
        print("No courses table found; nothing to migrate.")
        return
    step_1_create_table()
    step_2_flat_fields()
    step_3_learning_blocks()
    step_4_verify()
    print("\nMigration complete. Verify further with:")
    print("  DATABASE_URL=... .venv-native/bin/python scripts/check-schema.py")


if __name__ == "__main__":
    main()
