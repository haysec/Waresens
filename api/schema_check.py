"""Read-only compatibility check for a legacy Waresens database."""
from sqlalchemy import JSON, inspect
from sqlmodel import SQLModel

def assert_compatible_schema(engine):
    inspector = inspect(engine)
    existing = set(inspector.get_table_names())
    missing = []
    for table in SQLModel.metadata.sorted_tables:
        if table.name not in existing:
            continue
        columns = {column["name"] for column in inspector.get_columns(table.name)}
        absent = [column.name for column in table.columns if column.name not in columns]
        if absent:
            missing.append(table.name + ": " + ", ".join(absent))
    if missing:
        raise RuntimeError("Existing database schema needs an explicit migration; missing columns: " + "; ".join(missing))
    # The reverse problem: a leftover column the models no longer write, but which the database still
    # requires (NOT NULL, no default). Every insert into that table would fail at runtime.
    blocking = []
    for table in SQLModel.metadata.sorted_tables:
        if table.name not in existing:
            continue
        known = {column.name for column in table.columns}
        for column in inspector.get_columns(table.name):
            if column["name"] not in known and not column["nullable"] and column.get("default") is None \
                    and not column.get("autoincrement") is True:
                blocking.append(table.name + "." + column["name"])
    # PostgreSQL enforces column types: a JSON model column stored as TEXT reads back as a plain string.
    if engine.dialect.name == "postgresql":
        for table in SQLModel.metadata.sorted_tables:
            if table.name not in existing:
                continue
            types = {column["name"]: str(column["type"]).upper() for column in inspector.get_columns(table.name)}
            for column in table.columns:
                if isinstance(column.type, JSON) and types.get(column.name, "JSON").startswith(("TEXT", "VARCHAR")):
                    blocking.append(table.name + "." + column.name + " (TEXT instead of JSON)")
    if blocking:
        raise RuntimeError("Existing database schema needs an explicit migration; these columns would break reads or inserts: " + ", ".join(blocking)
                           + ". Run scripts/migrate-drop-legacy-i18n-columns.py and scripts/migrate-fix-question-choices-json.py (see their docstrings).")

