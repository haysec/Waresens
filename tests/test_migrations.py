"""scripts/entrypoint.sh runs every migration at each startup with `set -e`: each one must succeed, twice,
on a brand-new empty database (first deploy) and on a database already at the current schema."""
import os
import subprocess
import sys
from pathlib import Path

import pytest

from api.main import create_app

ROOT = Path(__file__).resolve().parents[1]
MIGRATIONS = sorted((ROOT / "scripts").glob("migrate-*.py"))


def run_all(database_url):
    for script in MIGRATIONS:
        result = subprocess.run([sys.executable, str(script)], env={**os.environ, "DATABASE_URL": database_url},
                                capture_output=True, text=True)
        assert result.returncode == 0, f"{script.name} failed:\n{result.stderr[-1500:]}"


@pytest.mark.parametrize("fresh_schema", [False, True], ids=["empty-database", "current-schema"])
def test_every_migration_is_idempotent(tmp_path, fresh_schema):
    database_url = f"sqlite:///{tmp_path / 'db.sqlite3'}"
    if fresh_schema:
        create_app(database_url, "migration-idempotency-secret-" * 2, create_tables=True, secure_cookies=False).state.engine.dispose()
    run_all(database_url)
    run_all(database_url)
