"""One-off migration: replace formation profiles with fixed team levels and separate managers from members.

Run once against every existing database before deploying the team-level code. Safe to re-run: every
step is idempotent, and team levels are only backfilled when the column is first created, so a re-run
never overwrites levels an administrator has since changed.

  1. Create platform_course_exceptions (per-team / per-user inclusions and exclusions).
  2. Add teams.level (1 Essential, 2 Reinforced, 3 Advanced). A team with a formation profile takes the
     profile's level; a team without one currently sees every course, so it becomes Advanced to keep
     that access.
  3. Profiles that listed explicit courses restricted access to that list. The level rule now applies
     instead; a listed course above the team's level is kept as a team inclusion (an Assignment row,
     no deadline) so nobody loses a course they had.
  4. Team.manager_id (legacy single manager) is copied into platform_team_managers, the only source of
     supervision from now on; supervision rows left behind by deleted users are removed.

Nothing is deleted: formation_profiles, platform_profile_courses, teams.manager_id and
teams.formation_profile_id stay in place, unread, for rollback. Progress, attempts, assignments and
certificates are untouched.

Usage:
    DATABASE_URL=sqlite:////path/to/sensiapp.sqlite3 .venv-native/bin/python scripts/migrate-team-levels.py
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import inspect, text
from sqlmodel import SQLModel, create_engine

DATABASE_URL = os.environ.get("DATABASE_URL")
if not DATABASE_URL:
    raise SystemExit("Set DATABASE_URL to the database to migrate.")

engine = create_engine(DATABASE_URL)
LEVEL_NAMES = {1: "Essentiel", 2: "Renforcé", 3: "Avancé"}


def main():
    import models  # noqa: F401 — registers users/teams/courses so the new table's foreign keys resolve
    from api.platform_models import CourseException

    inspector = inspect(engine)
    tables = set(inspector.get_table_names())
    # A brand-new database has no tables yet (the app creates them at startup): nothing to migrate.
    if "teams" not in tables:
        print("No teams table found; nothing to migrate.")
        return
    with engine.begin() as conn:
        if "platform_course_exceptions" not in tables:
            SQLModel.metadata.create_all(conn, tables=[CourseException.__table__])
            print("Created platform_course_exceptions.")
        else:
            print("platform_course_exceptions already present, skipping.")

        if not any(column["name"] == "level" for column in inspector.get_columns("teams")):
            conn.execute(text("ALTER TABLE teams ADD COLUMN level INTEGER NOT NULL DEFAULT 1"))
            conn.execute(text("""UPDATE teams SET level = COALESCE(
                (SELECT p.level FROM formation_profiles p WHERE p.id = teams.formation_profile_id), 3)"""))
            print("Added teams.level (profile level, or Avancé for teams without a profile).")
        else:
            print("teams.level already present, levels left as they are.")

        if "platform_profile_courses" in tables:
            added = conn.execute(text("""
                INSERT INTO assignments (course_id, team_id, is_mandatory, deadline, assigned_at)
                SELECT pc.course_id, t.id, TRUE, NULL, CURRENT_TIMESTAMP
                FROM teams t
                JOIN platform_profile_courses pc ON pc.profile_id = t.formation_profile_id
                JOIN courses c ON c.id = pc.course_id
                WHERE c.level > t.level
                  AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.team_id = t.id AND a.course_id = pc.course_id)
            """)).rowcount
            print(f"Kept {added} profile-listed course(s) above their team's level as team inclusions.")

        copied = conn.execute(text("""
            INSERT INTO platform_team_managers (team_id, user_id)
            SELECT t.id, t.manager_id FROM teams t
            WHERE t.manager_id IS NOT NULL AND NOT EXISTS (
                SELECT 1 FROM platform_team_managers m WHERE m.team_id = t.id AND m.user_id = t.manager_id)
        """)).rowcount
        print(f"Copied {copied} legacy team manager(s) into platform_team_managers.")

        # Deleting a user used to leave their supervision rows behind (fixed in api/superadmin.py).
        orphans = conn.execute(text("""
            DELETE FROM platform_team_managers
            WHERE user_id NOT IN (SELECT id FROM users) OR team_id NOT IN (SELECT id FROM teams)
        """)).rowcount
        print(f"Removed {orphans} supervision row(s) pointing to a deleted user or team.")

    with engine.connect() as conn:
        print("\nTeams after migration (collaborators exclude the team's own managers):")
        rows = conn.execute(text("""
            SELECT t.id, t.name, t.level,
                (SELECT COUNT(*) FROM users u WHERE u.team_id = t.id AND u.is_active
                    AND u.role IN ('user', 'manager')
                    AND u.id NOT IN (SELECT m.user_id FROM platform_team_managers m WHERE m.team_id = t.id)),
                (SELECT COUNT(*) FROM platform_team_managers m WHERE m.team_id = t.id)
            FROM teams t ORDER BY t.id""")).all()
        for team_id, name, level, collaborators, managers in rows:
            print(f"  #{team_id} {name}: {LEVEL_NAMES.get(level, level)}, "
                  f"{collaborators} collaborator(s), {managers} manager(s)")


if __name__ == "__main__":
    main()
