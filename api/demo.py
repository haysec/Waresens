"""Explicit, isolated demo launcher. Never connects to the configured production DB."""
import argparse
import os
from datetime import date, timedelta
import json
import secrets
from pathlib import Path

import bcrypt
import uvicorn
from sqlmodel import Session, select

from models import Course, Module, Organization, User, Team, Assignment
from api.learning_schema import convert_legacy_block
from api.platform_models import TeamManager
from api.platform import _block_targets, queue_notice, seed_reviewed_translation
from models.config import GlobalConfig
from api.main import ROOT, create_app

DEMO_EMAIL = "demo@sensiapp.local"
DEMO_PASSWORD = "SensiDemo!2026"


def seed_demo(engine, examples_path=None):
    """Seed examples only in a caller-supplied isolated SQLite demo database."""
    if engine.url.get_backend_name() != "sqlite":
        raise ValueError("The demo seeder accepts SQLite databases only")
    path = examples_path or ROOT / "content" / "native_examples.json"
    examples = json.loads(Path(path).read_text(encoding="utf-8-sig"))
    courses = [(course, False) for course in examples["courses"]]
    # Keep explicit fixtures independent of optional bundled demonstration packs.
    if examples_path is None:
        for filename in ("password_management.json", "dynamic_interactions.json"):
            optional_pack = ROOT / "content" / filename
            if optional_pack.is_file():
                extra = json.loads(optional_pack.read_text(encoding="utf-8-sig"))
                courses.extend((course, True) for course in extra["courses"])
    with Session(engine) as session:
        # A database migrated from before Organizations existed already has these accounts
        # under whatever org the migration backfilled; reuse it instead of creating a duplicate.
        existing_demo_user = session.exec(select(User).where(User.email == DEMO_EMAIL)).first()
        organization = (session.get(Organization, existing_demo_user.organization_id)
                         if existing_demo_user and existing_demo_user.organization_id else None)
        # The demo's single organization is also the platform org that owns the course catalog, which
        # the API looks up by the "default" slug. Older demo databases used "demo"; adopt it in place.
        if not organization:
            organization = session.exec(select(Organization).where(Organization.slug.in_(["default", "demo"]))
                                        .order_by(Organization.slug)).first()
        if not organization:
            organization = Organization(name="Waresens Demo", slug="default")
            session.add(organization)
            session.flush()
        if organization.slug != "default" and not session.exec(
                select(Organization).where(Organization.slug == "default")).first():
            organization.slug = "default"
            session.add(organization)
            session.flush()
        accounts = [
            (DEMO_EMAIL, "Camille Martin", "user"),
            ("admin@sensiapp.local", "Alex Morgan", "admin"),
            ("manager@sensiapp.local", "Nora Laurent", "manager"),
            ("samir@sensiapp.local", "Samir Benali", "user"),
            ("lea@sensiapp.local", "Lea Dubois", "user"),
        ]
        users = {}
        for email, name, role in accounts:
            row = session.exec(select(User).where(User.email == email)).first()
            if not row:
                row = User(email=email, name=name, role=role, ui_lang="fr", organization_id=organization.id,
                    hashed_password=bcrypt.hashpw(DEMO_PASSWORD.encode(), bcrypt.gensalt()).decode())
                session.add(row)
                session.flush()
            users[email] = row
        team = session.exec(select(Team).where(Team.name == "Equipe demonstration")).first()
        if not team:
            team = Team(name="Equipe demonstration", level=3, organization_id=organization.id)
            session.add(team)
            session.flush()
        if not session.get(TeamManager, (team.id, users["manager@sensiapp.local"].id)):
            session.add(TeamManager(team_id=team.id, user_id=users["manager@sensiapp.local"].id))
        for email in (DEMO_EMAIL, "samir@sensiapp.local", "lea@sensiapp.local"):
            users[email].team_id = team.id
            session.add(users[email])
        if not session.exec(select(GlobalConfig).where(GlobalConfig.organization_id == organization.id)).first():
            session.add(GlobalConfig(organization_id=organization.id, company_name="Waresens", min_pass_score=70))
        for course_index, (course_data, optional) in enumerate(courses):
            # content/native_examples.json and its optional packs are still written in the
            # pre-migration bilingual shape (title_fr/title_en, blocks with _fr/_en siblings): they are
            # converted on the fly by api/learning_schema.py's convert_legacy_block().
            course = session.exec(select(Course).where(Course.title == course_data["title_fr"])).first()
            if not course:
                course_fields = {key: value for key, value in course_data.items()
                                 if key in Course.model_fields and key not in ("id", "title", "description")}
                course_fields.update(title=course_data["title_fr"], description=course_data.get("description_fr"),
                    status="published", level=course_fields.get("level", 1))
                course = Course(**course_fields, organization_id=organization.id)
                session.add(course)
                session.flush()
                seed_reviewed_translation(session, "course", course.id, "title", course.title, course_data.get("title_en"))
                seed_reviewed_translation(session, "course", course.id, "description",
                    course.description or "", course_data.get("description_en"))
            for index, module_data in enumerate(course_data["modules"]):
                existing = session.exec(select(Module).where(Module.course_id == course.id,
                    Module.title == module_data["title_fr"])).first()
                if existing:
                    continue
                fields = {key: value for key, value in module_data.items()
                         if key in Module.model_fields and key not in ("id", "course_id", "order_index", "title")}
                fields["title"] = module_data["title_fr"]
                block_english = {}
                if "content" in module_data:
                    content = module_data["content"]
                    if content.get("type") == "learning_blocks":
                        new_blocks = []
                        for i, old_block in enumerate(content.get("blocks", [])):
                            converted, english = convert_legacy_block(old_block, i)
                            new_blocks.append(converted)
                            if english:
                                block_english[converted["id"]] = (converted, english)
                        fields["article_fr"] = json.dumps({"type": "learning_blocks", "schema_version": 2,
                            "blocks": new_blocks}, ensure_ascii=False)
                    else:
                        fields["article_fr"] = json.dumps(content, ensure_ascii=False)
                    fields["article_en"] = "__interactive__"
                module = Module(**fields, course_id=course.id, order_index=index)
                session.add(module)
                session.flush()
                seed_reviewed_translation(session, "module", module.id, "title", module.title, module_data.get("title_en"))
                for block_id, (converted, english) in block_english.items():
                    canonical_by_field = {field: value for _, _, _, field, value in _block_targets(module.id, converted)}
                    for field, value in english.items():
                        seed_reviewed_translation(session, "block", module.id, field,
                            canonical_by_field.get(field, ""), value, block_id=block_id)
            assignment = session.exec(select(Assignment).where(Assignment.course_id == course.id,
                                                              Assignment.team_id == team.id)).first()
            if not assignment:
                assignment = Assignment(course_id=course.id, team_id=team.id, is_mandatory=not optional,
                                        deadline=None if optional else date.today() + timedelta(days=14 + course_index * 7))
                session.add(assignment)
                session.flush()
                for email in (DEMO_EMAIL, "samir@sensiapp.local", "lea@sensiapp.local"):
                    queue_notice(session, users[email], f"demo-assignment:{assignment.id}", "Nouvelle formation",
                                 course.title, f"/learn/#/courses/{course.id}")
        # Simulations (content/simulations.json, Studio import format), offered to the demo team as optional.
        simulations_pack = ROOT / "content" / "simulations.json"
        # The catalogue belongs to the "default" organization (older demo databases keep a separate one).
        catalogue = session.exec(select(Organization).where(Organization.slug == "default")).first() or organization
        if examples_path is None and simulations_pack.is_file():
            for course_data in json.loads(simulations_pack.read_text(encoding="utf-8"))["courses"]:
                course = session.exec(select(Course).where(Course.title == course_data["title"])).first()
                if course:
                    continue
                course = Course(title=course_data["title"], description=course_data.get("description"),
                    category=course_data.get("category", "other"), level=course_data.get("level", 1),
                    kind="simulation", status="published", organization_id=catalogue.id)
                session.add(course)
                session.flush()
                for index, module_data in enumerate(course_data["modules"]):
                    session.add(Module(course_id=course.id, title=module_data["title"], content_type="simulation",
                        article_fr=json.dumps(module_data["content"], ensure_ascii=False), article_en="__interactive__",
                        order_index=index))
                session.add(Assignment(course_id=course.id, team_id=team.id, is_mandatory=False))
        session.commit()



def run_migrations(database_url):
    """An existing demo database (e.g. a Docker volume kept across upgrades) gets the same idempotent
    migrations as production (scripts/entrypoint.sh), so the schema check passes after an upgrade."""
    import subprocess
    import sys
    for script in sorted((ROOT / "scripts").glob("migrate-*.py")):
        subprocess.run([sys.executable, str(script)], env={**os.environ, "DATABASE_URL": database_url},
                       check=True, capture_output=True)


def main():
    parser = argparse.ArgumentParser(description="Run Waresens with an isolated local SQLite demo")
    parser.add_argument("--port", type=int, default=8001)
    parser.add_argument("--seed-only", action="store_true")
    args = parser.parse_args()
    directory = Path(os.environ.get("SENSI_DATA_DIR", ROOT / ".demo"))
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    key_path = directory / "session.key"
    if not key_path.exists():
        key_path.write_text(secrets.token_urlsafe(48), encoding="utf-8")
        key_path.chmod(0o600)
    secret = key_path.read_text(encoding="utf-8").strip()
    database_path = directory / "sensiapp.sqlite3"
    database_url = "sqlite:///" + database_path.as_posix()
    if database_path.exists():
        run_migrations(database_url)
    application = create_app(database_url, secret, create_tables=True, secure_cookies=False)
    seed_demo(application.state.engine)
    print("Isolated demo ready. Login details are documented in api/README.md.")
    if not args.seed_only:
        print(f"Open http://127.0.0.1:{args.port}/learn/")
        uvicorn.run(application, host="127.0.0.1", port=args.port)


if __name__ == "__main__":
    main()
