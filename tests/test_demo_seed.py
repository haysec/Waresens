"""Optional learning packs enrich isolated demos without overwriting existing records."""
import json
from datetime import date
from pathlib import Path

import pytest
from sqlmodel import Session, select

import api.demo as demo
from api.main import create_app
from api.platform_models import Notification
from models import Assignment, Course, Module, Progress, User
from models.translation import Translation

REPOSITORY = Path(__file__).resolve().parents[1]


@pytest.fixture
def demo_environment(tmp_path, monkeypatch):
    content = tmp_path / "content"
    content.mkdir()
    primary = (REPOSITORY / "content" / "native_examples.json").read_text(encoding="utf-8-sig")
    (content / "native_examples.json").write_text(primary, encoding="utf-8")
    password_pack = {"schema_version": 2, "courses": [{
        "title_fr": f"Gestionnaire de mots de passe : parcours {number}",
        "title_en": f"Password manager: path {number}",
        "description_fr": "Exemple complémentaire", "category": "passwords",
        "modules": [{"title_fr": f"Gestionnaire : leçon {number}",
                     "title_en": f"Password manager: lesson {number}",
                     "content_type": "article", "article_fr": "Contenu complémentaire de test.",
                     "article_en": "Supplementary test content."}]
    } for number in range(1, 5)]}
    (content / "password_management.json").write_text(json.dumps(password_pack), encoding="utf-8")
    monkeypatch.setattr(demo, "ROOT", tmp_path)
    monkeypatch.setenv("SENSI_REMINDERS_ENABLED", "false")
    monkeypatch.setenv("SENSI_SMTP_ENABLED", "false")
    application = create_app(f"sqlite:///{tmp_path / 'demo.sqlite3'}", "isolated-demo-test-secret-" * 3,
                             create_tables=True, secure_cookies=False)
    yield application.state.engine, content, json.loads(primary), password_pack
    application.state.engine.dispose()


def test_default_demo_adds_optional_pack_and_preserves_existing_edits(demo_environment):
    engine, _, primary, pack = demo_environment
    primary_titles = {course["title_fr"] for course in primary["courses"]}
    extra_titles = {course["title_fr"] for course in pack["courses"]}
    assert len(primary_titles) == 5 and len(extra_titles) == 4
    demo.seed_demo(engine)
    with Session(engine) as session:
        courses = session.exec(select(Course)).all()
        modules = session.exec(select(Module)).all()
        assignments = session.exec(select(Assignment)).all()
        original_course_ids = {course.id for course in courses}
        original_module_ids = {module.id for module in modules}
        original_assignment_ids = {assignment.id for assignment in assignments}
        assert len(courses) == 9 and len(modules) == 19 and len(assignments) == 9
        assert all(course.status == "published" for course in courses)
        extra_ids = {course.id for course in courses if course.title in extra_titles}
        primary_ids = {course.id for course in courses if course.title in primary_titles}
        assert len(extra_ids) == 4 and len(primary_ids) == 5
        for assignment in assignments:
            if assignment.course_id in extra_ids:
                assert assignment.is_mandatory is False and assignment.deadline is None
            else:
                assert assignment.is_mandatory is True and assignment.deadline is not None
        main_course = next(course for course in courses if course.id in primary_ids)
        extra_course = next(course for course in courses if course.id in extra_ids)
        main_course.description = "Description personnalisée par l’administrateur"
        extra_course.description = "Complément personnalisé"
        extra_course.status = "archived"
        extra_module = next(module for module in modules if module.course_id == extra_course.id)
        extra_module.article_fr = "Contenu remplacé par l’administrateur, à conserver."
        main_assignment = next(item for item in assignments if item.course_id == main_course.id)
        main_assignment.is_mandatory = False
        main_assignment.deadline = date(2028, 2, 3)
        extra_assignment = next(item for item in assignments if item.course_id == extra_course.id)
        extra_assignment.is_mandatory = True
        extra_assignment.deadline = date(2028, 4, 5)
        learner = session.exec(select(User).where(User.email == demo.DEMO_EMAIL)).one()
        session.add(Progress(user_id=learner.id, module_id=extra_module.id, completion_pct=65))
        hashes = {user.id: user.hashed_password for user in session.exec(select(User)).all()}
        notification_count = len(session.exec(select(Notification)).all())
        main_id, extra_id, extra_module_id = main_course.id, extra_course.id, extra_module.id
        session.add_all([main_course, extra_course, extra_module, main_assignment, extra_assignment])
        session.commit()
    demo.seed_demo(engine)
    demo.seed_demo(engine)
    with Session(engine) as session:
        assert {row.id for row in session.exec(select(Course)).all()} == original_course_ids
        assert {row.id for row in session.exec(select(Module)).all()} == original_module_ids
        assert {row.id for row in session.exec(select(Assignment)).all()} == original_assignment_ids
        assert session.get(Course, main_id).description == "Description personnalisée par l’administrateur"
        assert session.get(Course, extra_id).description == "Complément personnalisé"
        assert session.get(Course, extra_id).status == "archived"
        assert session.get(Module, extra_module_id).article_fr == "Contenu remplacé par l’administrateur, à conserver."
        assert session.exec(select(Progress).where(Progress.module_id == extra_module_id)).one().completion_pct == 65
        updated_main = session.exec(select(Assignment).where(Assignment.course_id == main_id)).one()
        updated_extra = session.exec(select(Assignment).where(Assignment.course_id == extra_id)).one()
        assert updated_main.is_mandatory is False and updated_main.deadline == date(2028, 2, 3)
        assert updated_extra.is_mandatory is True and updated_extra.deadline == date(2028, 4, 5)
        assert {user.id: user.hashed_password for user in session.exec(select(User)).all()} == hashes
        assert len(session.exec(select(Notification)).all()) == notification_count


def test_explicit_example_file_does_not_implicitly_add_optional_packs(demo_environment):
    engine, content, primary, _ = demo_environment
    (content / "dynamic_interactions.json").write_text(
        (REPOSITORY / "content" / "dynamic_interactions.json").read_text(encoding="utf-8-sig"), encoding="utf-8")
    demo.seed_demo(engine, examples_path=content / "native_examples.json")
    with Session(engine) as session:
        courses = session.exec(select(Course)).all()
        assert {course.title for course in courses} == {course["title_fr"] for course in primary["courses"]}
        assert len(courses) == 5 and len(session.exec(select(Module)).all()) == 15
        assert len(session.exec(select(Assignment)).all()) == 5


def test_missing_optional_pack_keeps_original_demo_available(demo_environment):
    engine, content, _, _ = demo_environment
    # Only remove the fixture file beneath pytest's temporary directory.
    (content / "password_management.json").unlink()
    demo.seed_demo(engine)
    with Session(engine) as session:
        assert len(session.exec(select(Course)).all()) == 5
        assert len(session.exec(select(Module)).all()) == 15


def test_real_dynamic_pack_adds_tenth_course_without_changing_existing_history(demo_environment):
    from api.content import content_version, grade, parse_content
    from api.learning_schema import convert_legacy_block
    from api.models import NativeAttempt, NativeProgress
    from models import QuizAttempt

    engine, content, _, _ = demo_environment
    (content / "password_management.json").write_text(
        (REPOSITORY / "content" / "password_management.json").read_text(encoding="utf-8-sig"), encoding="utf-8")
    demo.seed_demo(engine)
    with Session(engine) as session:
        courses = session.exec(select(Course)).all()
        modules = session.exec(select(Module)).all()
        assert len(courses) == 9 and len(modules) == 19
        original_course_ids = {course.id for course in courses}
        original_module_ids = {module.id for module in modules}
        course, module = courses[0], modules[0]
        course.status = "archived"
        course.description = "Personnalisation à conserver avant le nouvel atelier."
        # The module's English title is no longer a sibling column — it's a Translation row.
        # Simulate an admin's manual correction to it and verify reseeding never touches it
        # (seed_demo() skips modules that already exist by title, so it never revisits translations).
        title_en_translation = session.exec(select(Translation).where(
            Translation.scope == "module", Translation.scope_id == module.id,
            Translation.field == "title", Translation.lang == "en")).one()
        title_en_translation.value += " - reviewed by the administrator"
        learner = session.exec(select(User).where(User.email == demo.DEMO_EMAIL)).one()
        version = content_version(module)
        session.add_all([course, module, title_en_translation,
            Progress(user_id=learner.id, module_id=module.id, completion_pct=55),
            NativeProgress(user_id=learner.id, module_id=module.id, content_version=version,
                completion_pct=55, position=0, revision=4, answers={}),
            NativeAttempt(user_id=learner.id, module_id=module.id, content_version=version,
                idempotency_key="preserved-demo-attempt", request_hash="prior-request",
                response={"result": {"passed": False, "score": 25, "max_score": 4}}),
            QuizAttempt(user_id=learner.id, module_id=module.id, score=25, raw_score=1, max_score=4, passed=False)])
        session.commit()

    def old_records(session):
        return {model.__tablename__: [row.model_dump(mode="json") for row in session.exec(query).all()]
                for model, query in [
                    (Course, select(Course).where(Course.id.in_(original_course_ids)).order_by(Course.id)),
                    (Module, select(Module).where(Module.id.in_(original_module_ids)).order_by(Module.id)),
                    (Assignment, select(Assignment).where(Assignment.course_id.in_(original_course_ids)).order_by(Assignment.id)),
                    (Translation, select(Translation).where(Translation.scope == "module",
                        Translation.scope_id.in_(original_module_ids)).order_by(Translation.id)),
                    *[(model, select(model).where(model.module_id.in_(original_module_ids)).order_by(model.id))
                      for model in (Progress, NativeProgress, NativeAttempt, QuizAttempt)]]}

    with Session(engine) as session:
        before = old_records(session)
    dynamic_path = REPOSITORY / "content" / "dynamic_interactions.json"
    pack = json.loads(dynamic_path.read_text(encoding="utf-8-sig"))
    assert len(pack["courses"]) == 1 and len(pack["courses"][0]["modules"]) == 1
    (content / "dynamic_interactions.json").write_text(dynamic_path.read_text(encoding="utf-8-sig"), encoding="utf-8")
    demo.seed_demo(engine)
    with Session(engine) as session:
        assert old_records(session) == before
        assert len(session.exec(select(Course)).all()) == 10
        assert len(session.exec(select(Module)).all()) == 20
        added = session.exec(select(Course).where(Course.title == pack["courses"][0]["title_fr"])).one()
        assert added.status == "published" and added.id not in original_course_ids
        assignment = session.exec(select(Assignment).where(Assignment.course_id == added.id)).one()
        assert assignment.is_mandatory is False and assignment.deadline is None
        module = session.exec(select(Module).where(Module.course_id == added.id)).one()
        # dynamic_interactions.json is still written in the pre-migration bilingual shape (see
        # api/demo.py's module docstring comment); seed_demo() converts each block on the fly via
        # convert_legacy_block(), the same converter used everywhere else, so the stored content
        # should match that conversion exactly rather than the raw pre-migration fixture.
        raw_blocks = pack["courses"][0]["modules"][0]["content"]["blocks"]
        expected_blocks = [convert_legacy_block(block, i)[0] for i, block in enumerate(raw_blocks)]
        assert json.loads(module.article_fr) == {
            "type": "learning_blocks", "schema_version": 2, "blocks": expected_blocks}
        for lang in ("fr", "en"):
            public, marking, count = parse_content(module, lang)
            assert count == 7
            assert {"accordion", "tabs", "carousel", "flashcards"} <= {block["kind"] for block in public["blocks"]}
            assert '"correct_answer":' not in json.dumps(public) and '"explanation":' not in json.dumps(public)
            answers = {key: rule["expected"] for key, rule in marking.items()}
            assert grade(answers, marking, 70)["passed"] is True
            assert grade(answers, marking, 70)["max_score"] == 2
        added_ids = (added.id, module.id, assignment.id)
        notifications_after_add = len(session.exec(select(Notification)).all())
    demo.seed_demo(engine)
    with Session(engine) as session:
        assert old_records(session) == before
        assert len(session.exec(select(Course)).all()) == 10
        assert len(session.exec(select(Module)).all()) == 20
        assert len(session.exec(select(Assignment)).all()) == 10
        added = session.exec(select(Course).where(Course.title == pack["courses"][0]["title_fr"])).one()
        assert session.exec(select(Module).where(Module.course_id == added.id)).one().id == added_ids[1]
        assert session.exec(select(Assignment).where(Assignment.course_id == added.id)).one().id == added_ids[2]
        assert added.id == added_ids[0]
        assert len(session.exec(select(Notification)).all()) == notifications_after_add


def test_demo_organization_is_the_platform_catalog_owner(demo_environment):
    # The admin dashboard and course list resolve the catalog through the "default" organization.
    from api.platform import platform_organization_id
    from models import Organization
    engine, *_ = demo_environment
    demo.seed_demo(engine)
    with Session(engine) as session:
        org_id = platform_organization_id(session)
        assert session.exec(select(Course).where(Course.organization_id == org_id)).first() is not None


def test_older_demo_database_with_a_demo_slug_is_adopted(demo_environment):
    from api.platform import platform_organization_id
    from models import Organization
    engine, *_ = demo_environment
    demo.seed_demo(engine)
    with Session(engine) as session:
        org = session.exec(select(Organization)).one()
        org_id = org.id
        org.slug = "demo"
        session.add(org)
        session.commit()
    demo.seed_demo(engine)
    with Session(engine) as session:
        assert len(session.exec(select(Organization)).all()) == 1
        assert platform_organization_id(session) == org_id
