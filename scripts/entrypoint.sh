#!/bin/sh
# Runs every scripts/migrate-*.py once before starting the server, so a new deploy never crash-loops
# on a schema check failure. Each migration is idempotent (checks for its column/table before
# altering), so re-running them all on every startup is safe. Skipped entirely when DATABASE_URL is
# unset (SENSI_DEMO=true mode uses its own isolated SQLite file and never reaches this point).
set -e
if [ -n "$DATABASE_URL" ]; then
    for migration in /app/scripts/migrate-*.py; do
        [ -e "$migration" ] || continue
        echo "entrypoint: running $migration"
        python "$migration"
    done
fi
exec "$@"
