import copy
import json
from pathlib import Path

import bcrypt
import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session, select

from api import simulation
from api.main import create_app
from models import Assignment, Course, Module, Organization, Team, User
from models.translation import Translation

SECRET = "simulation-test-key-" * 4
HEADERS = {"X-Sensi-Request": "1"}
PASSWORD = "Simulation-Test!2026"
PACK = json.loads((Path(__file__).resolve().parents[1] / "content" / "simulations.json").read_text(encoding="utf-8"))
CHAT = PACK["courses"][0]["modules"][0]["content"]


@pytest.fixture
def app(tmp_path, monkeypatch):
    monkeypatch.setenv("SENSI_UPLOAD_DIR", str(tmp_path / "uploads"))
    monkeypatch.setenv("SENSI_SMTP_ENABLED", "false")
    monkeypatch.setenv("SENSI_REMINDERS_ENABLED", "false")
    application = create_app(f"sqlite:///{tmp_path / 'simulation.sqlite'}", SECRET, create_tables=True, secure_cookies=False)
    hashed = bcrypt.hashpw(PASSWORD.encode(), bcrypt.gensalt(rounds=4)).decode()
    with Session(application.state.engine) as session:
        session.add(Organization(id=1, name="Test Org", slug="default"))
        session.flush()
        session.add(Team(id=10, name="Team", organization_id=1))
        session.flush()
        session.add(User(id=3, name="Learner", email="learner@example.test", role="user", team_id=10,
                         hashed_password=hashed, organization_id=1))
        session.add(User(id=9, name="Superadmin", email="super@example.test", role="superadmin",
                         hashed_password=hashed, organization_id=None))
        session.add(Course(id=1, title="Cours", category="phishing", status="published", organization_id=1))
        session.add(Course(id=2, title="Simulation", category="social_engineering", status="published",
                           kind="simulation", organization_id=1))
        session.flush()
        session.add(Module(id=1, course_id=1, title="Article", content_type="article", article_fr="Un contenu utile."))
        session.add(Module(id=2, course_id=2, title="Chat", content_type="simulation", article_fr=json.dumps(CHAT)))
        session.add(Assignment(course_id=1, team_id=10))
        session.add(Assignment(course_id=2, team_id=10, is_mandatory=False))
        session.commit()
    yield application
    application.state.engine.dispose()


def login(app, email):
    client = TestClient(app)
    assert client.post("/api/native/login", headers=HEADERS, json={"email": email, "password": PASSWORD}).status_code == 200
    return client


def act(client, detail, action_id, **override):
    payload = {"version": detail["version"], "revision": detail["progress"]["revision"],
               "node_id": detail["simulation"]["node"]["id"], "action_id": action_id, **override}
    return client.post("/api/native/modules/2/simulation/act", headers=HEADERS, json=payload)


def play(client, *actions):
    detail = client.get("/api/native/modules/2").json()
    for action_id in actions:
        response = act(client, detail, action_id)
        assert response.status_code == 200, response.text
        detail = {**detail, **response.json()}
    return detail


def broken(mutate):
    data = copy.deepcopy(CHAT)
    mutate(data)
    with pytest.raises(ValueError):
        simulation.load(data)


def test_graph_validation_rejects_unsafe_content():
    simulation.load(CHAT)
    broken(lambda d: d["nodes"][1]["actions"][1].update(next_node_id="request"))  # loops back
    broken(lambda d: d["nodes"].append({"id": "orphan", "kind": "end", "outcome": "success"}))  # unreachable
    broken(lambda d: d["nodes"][0]["actions"][0].update(next_node_id="nowhere"))
    broken(lambda d: d["nodes"][0]["actions"][1].update(id="request-comply"))  # duplicate id
    broken(lambda d: d["nodes"][0]["actions"][0].update(kind="hotspot", target="nothing"))
    broken(lambda d: d["nodes"][0]["events"][0].update(actor_id="ghost"))
    broken(lambda d: d["nodes"][0].update(actions=[]))  # a step without action never ends
    with pytest.raises(ValueError):
        simulation.check_playable(simulation.load({**CHAT, "engine": "workstation_simulation"}))


def test_learner_plays_server_graded_branches_and_gets_a_debrief(app):
    with login(app, "learner@example.test") as learner:
        courses = {course["id"]: course for course in learner.get("/api/native/courses").json()["courses"]}
        assert courses[1]["kind"] == "course" and courses[2]["kind"] == "simulation"
        detail = learner.get("/api/native/modules/2").json()
        assert detail["type"] == "simulation" and detail["content"]["engine"] == "chat_simulation"
        node = detail["simulation"]["node"]
        assert node["id"] == "request" and len(node["actions"]) == 3
        # No grading data before a decision: the learner cannot read the right answer from the page.
        raw = json.dumps(detail)
        for secret in ('"points"', '"verdict"', '"next_node_id"', '"critical"', "Les codes sont utilisés"):
            assert secret not in raw
        assert act(learner, detail, "pressure-buy").status_code == 422  # not an action of this step
        assert act(learner, detail, "request-verify", revision=99).status_code == 409

        first = act(learner, detail, "request-verify").json()
        decision = first["simulation"]["decisions"][0]
        assert decision["verdict"] == "good" and "annuaire" in decision["consequence"]["body"]
        assert first["simulation"]["node"]["id"] == "confirmed" and 0 < first["progress"]["completion_pct"] < 100
        detail = {**detail, **first}
        assert act(learner, detail, "request-verify").status_code == 422  # the previous step is over

        done = act(learner, detail, "confirmed-report").json()
        state = done["simulation"]
        assert state["finished"] and state["node"]["outcome"] == "success"
        assert state["result"]["score"] == 100 and state["result"]["passed"] is True
        assert done["progress"]["completion_pct"] == 100
        assert len(state["debrief"]["takeaways"]) == 4 and state["decisions"][0]["best_label"]
        assert act(learner, {**detail, **done}, "confirmed-report").status_code == 409  # finished

        history = learner.get("/api/native/history").json()
        assert history["attempts"][0]["course_kind"] == "simulation" and history["attempts"][0]["passed"]
        assert history["certificates"] == []  # no certificate for a simulation
        assert learner.get("/api/native/courses/2/certificate").status_code == 403
        assert next(c for c in learner.get("/api/native/courses").json()["courses"] if c["id"] == 2)["status"] == "completed"
        badges = learner.get("/api/native/profile").json()["simulation_badges"]
        assert [(badge["course_id"], badge["earned"]) for badge in badges] == [(2, True)] and badges[0]["earned_at"]

        # The resumed state comes back on reload; restarting keeps the completion reached.
        detail = learner.get("/api/native/modules/2").json()
        assert detail["simulation"]["finished"] and detail["simulation"]["result"]["passed"]
        restarted = learner.post("/api/native/modules/2/simulation/restart", headers=HEADERS,
            json={"version": detail["version"], "revision": detail["progress"]["revision"]}).json()
        assert restarted["simulation"]["node"]["id"] == "request" and restarted["simulation"]["decisions"] == []
        assert restarted["progress"]["completion_pct"] == 100

        # Simulations never go through the quiz endpoints.
        quiz = {"version": detail["version"], "revision": restarted["progress"]["revision"], "position": 0, "answers": {}}
        assert learner.patch("/api/native/modules/2/progress", headers=HEADERS, json=quiz).status_code == 422
        assert learner.post("/api/native/modules/2/submit", headers=HEADERS,
                            json={**quiz, "idempotency_key": "abcdefgh123"}).status_code == 422


def test_a_critical_mistake_fails_whatever_the_ending(app):
    with login(app, "learner@example.test") as learner:
        state = play(learner, "request-comply", "pressure-buy")["simulation"]
        assert state["node"]["outcome"] == "failure"
        assert state["result"]["passed"] is False and state["result"]["critical"] is True
        detail = learner.get("/api/native/modules/2").json()
        assert detail["progress"]["completion_pct"] == 90
        # A late but correct path still ends in success, with a score below the pass mark.
        learner.post("/api/native/modules/2/simulation/restart", headers=HEADERS,
                     json={"version": detail["version"], "revision": detail["progress"]["revision"]})
        state = play(learner, "request-comply", "pressure-report")["simulation"]
        assert state["node"]["outcome"] == "success" and state["result"]["passed"] is False
        # Each decision against the best option of its step: (-5 + 20) / (20 + 20).
        assert state["result"]["score"] == 37.5


def test_simulations_are_translated_through_the_translations_table(app):
    with login(app, "super@example.test") as superadmin:
        status = superadmin.get("/api/native/studio/courses/2/translations?lang=en").json()
        fields = {(entry["block_id"], entry["field"]) for entry in status["entries"]}
        assert {("sim", "context_body"), ("request-verify", "label"), ("request-ask", "body"),
                ("tk-verify", "text"), ("cfo", "role")} <= fields
        assert superadmin.patch("/api/native/studio/translations", headers=HEADERS, json={
            "scope": "block", "scope_id": 2, "block_id": "request-verify", "field": "label", "lang": "en",
            "value": "Check their identity through a known channel"}).status_code == 200

        # Editing the French text flips that translation to outdated.
        edited = copy.deepcopy(CHAT)
        edited["nodes"][0]["actions"][1]["label"] = "Vérifier son identité autrement"
        assert superadmin.patch("/api/native/studio/modules/2", headers=HEADERS, json={
            "title": "Chat", "content_type": "simulation", "content": edited}).status_code == 200
        with Session(app.state.engine) as session:
            row = session.exec(select(Translation).where(Translation.block_id == "request-verify")).one()
            assert row.status == "outdated"
        superadmin.patch("/api/native/studio/modules/2", headers=HEADERS, json={
            "title": "Chat", "content_type": "simulation", "content": CHAT})
    with login(app, "learner@example.test") as learner:
        node = learner.get("/api/native/modules/2?lang=en").json()["simulation"]["node"]
        labels = [action["label"] for action in node["actions"]]
        assert "Check their identity through a known channel" in labels
        assert "Lui demander pourquoi il passe par cette messagerie" in labels  # untranslated: French


def test_studio_import_kinds_and_stateless_preview(app):
    with login(app, "super@example.test") as superadmin:
        imported = superadmin.post("/api/native/studio/courses/import", headers=HEADERS, json=PACK)
        assert imported.status_code == 200, imported.text
        courses = imported.json()["courses"]
        assert {course["kind"] for course in courses} == {"simulation"} and len(courses) == len(PACK["courses"])
        # A course never holds a simulation module, and a simulation holds nothing else.
        module = {"title": "M", "content_type": "simulation", "content": CHAT}
        assert superadmin.post("/api/native/studio/courses/1/modules", headers=HEADERS, json=module).status_code == 422
        assert superadmin.post("/api/native/studio/courses/2/modules", headers=HEADERS,
            json={"title": "A", "content_type": "article", "article_fr": "Texte"}).status_code == 422
        created = superadmin.post("/api/native/studio/courses", headers=HEADERS,
                                  json={"title": "Nouvelle simulation", "kind": "simulation"}).json()["course"]
        assert created["kind"] == "simulation" and created["status"] == "draft"

        preview = superadmin.post("/api/native/studio/modules/2/simulation/preview", headers=HEADERS,
                                  json={"path": ["request-verify"]}).json()
        assert preview["state"]["node"]["id"] == "confirmed" and preview["intro"]["context"]["title"]
        assert superadmin.post("/api/native/studio/modules/2/simulation/preview", headers=HEADERS,
                               json={"path": ["pressure-buy"]}).status_code == 422
    with Session(app.state.engine) as session:
        assert session.exec(select(Course).where(Course.kind == "simulation")).all()


def test_a_shorter_path_of_best_choices_scores_100():
    graph = simulation.Graph(simulation.load(CHAT))
    played, end = graph.replay(["request-verify", "confirmed-report"])  # 2 steps, while the longest path has 3
    assert end.outcome == "success" and graph.result(played, end, 70)["score"] == 100


def test_quality_checks_report_every_problem_and_block_publication(app):
    data = copy.deepcopy(CHAT)
    data["nodes"][0]["actions"][1].update(kind="hotspot", target="sender")  # invisible outside the email engine
    data["nodes"][0]["actions"][2]["consequence"]["body"] = ""
    codes = {issue["code"]: issue["level"] for issue in simulation.quality_issues(simulation.load(data))}
    assert codes == {"hotspot_outside_email": "error", "no_consequence": "warning"}
    no_win = copy.deepcopy(CHAT)
    for node in no_win["nodes"]:
        for action in node.get("actions", []):
            action["verdict"], action["points"] = "risky", 0
    assert "no_perfect_path" in {issue["code"] for issue in simulation.quality_errors(simulation.load(no_win))}

    with login(app, "super@example.test") as superadmin:
        checked = superadmin.post("/api/native/studio/simulations/check", headers=HEADERS, json={"content": data}).json()
        assert {issue["code"] for issue in checked["issues"]} == {"hotspot_outside_email", "no_consequence"}
        structure = superadmin.post("/api/native/studio/simulations/check", headers=HEADERS, json={"content": {"engine": "x"}}).json()
        assert structure["issues"] and {issue["code"] for issue in structure["issues"]} == {"structure"}
        # The course is published: saving an unplayable scenario is refused, with the reason.
        refused = superadmin.patch("/api/native/studio/modules/2", headers=HEADERS,
                                   json={"title": "Chat", "content_type": "simulation", "content": data})
        assert refused.status_code == 422 and "request-verify" in refused.json()["detail"]
    # Content saved before these checks stays playable for learners.
    with Session(app.state.engine) as session:
        session.get(Module, 2).article_fr = json.dumps(data)
        session.commit()
    with login(app, "learner@example.test") as learner:
        actions = learner.get("/api/native/modules/2").json()["simulation"]["node"]["actions"]
        assert any(action["kind"] == "hotspot" for action in actions)


def test_generated_scene_actions_outside_email_become_choices():
    from tests.test_generation_jobs import generated_simulation
    answer = generated_simulation()
    action = answer["simulation"]["nodes"][0]["actions"][1]
    action["kind"], action["target"] = "hotspot", "sender"
    course = simulation.from_generated(answer)
    converted = course["modules"][0]["content"]["nodes"][0]["actions"][1]
    assert converted["kind"] == "choice" and "target" not in converted


def test_every_good_reflex_earns_the_full_value_of_its_step():
    data = copy.deepcopy(CHAT)
    data["nodes"][0]["actions"][1]["points"] = 5  # "verify" stays good but is worth less than another option
    data["nodes"][0]["actions"][2].update(verdict="good", points=20)
    graph = simulation.Graph(simulation.load(data))
    played, end = graph.replay(["request-verify", "confirmed-report"])
    assert graph.result(played, end, 70)["score"] == 100
    assert simulation.quality_errors(simulation.load(data)) == []
    data["nodes"][0]["actions"][0].update(verdict="bad", points=5)
    assert {issue["code"] for issue in simulation.quality_errors(simulation.load(data))} == {"points_verdict"}


def test_sms_scenes_allow_clickable_sender_and_links():
    mfa = PACK["courses"][3]["modules"][0]["content"]
    assert mfa["engine"] == "sms_simulation" and simulation.quality_issues(simulation.load(mfa)) == []
    moved = copy.deepcopy(mfa)
    moved["engine"] = "branching_scenario"  # the same clues are invisible outside a scene engine
    assert {issue["code"] for issue in simulation.quality_errors(simulation.load(moved))} == {"hotspot_outside_email"}
    hidden = copy.deepcopy(mfa)
    hidden["nodes"][1]["events"][0]["type"] = "message"  # no sms left in the step: the link is not shown
    assert "hotspot_hidden" in {issue["code"] for issue in simulation.quality_errors(simulation.load(hidden))}


def test_managers_see_first_try_results_and_the_most_frequent_mistakes(app):
    from api.platform_models import TeamManager
    with Session(app.state.engine) as session:
        session.add(User(id=5, name="Manager", email="manager@example.test", role="manager", organization_id=1,
                         hashed_password=session.get(User, 3).hashed_password))
        session.flush()
        session.add(TeamManager(team_id=10, user_id=5))
        session.commit()
    with login(app, "learner@example.test") as learner:
        play(learner, "request-comply", "pressure-buy")  # first try: a critical mistake
        detail = learner.get("/api/native/modules/2").json()
        learner.post("/api/native/modules/2/simulation/restart", headers=HEADERS,
                     json={"version": detail["version"], "revision": detail["progress"]["revision"]})
        play(learner, "request-verify", "confirmed-report")  # second try: passed
    with login(app, "manager@example.test") as manager:
        rows = manager.get("/api/native/manager/dashboard").json()["simulations"]
    assert len(rows) == 1
    row = rows[0]
    assert row["course_id"] == 2 and row["assigned_count"] == 1 and row["learners_count"] == 1
    assert row["first_try_pass_rate"] == 0 and row["pass_rate"] == 100 and row["critical_rate"] == 100
    mistakes = {m["action_id"]: m for m in row["top_mistakes"]}
    assert mistakes["pressure-buy"]["critical"] and mistakes["pressure-buy"]["rate"] == 100
    assert mistakes["pressure-buy"]["label"] == "Acheter les cartes et envoyer les codes"
    assert mistakes["request-comply"]["step"] == "La demande"


def test_an_organisation_can_opt_out_of_simulations(app):
    with login(app, "super@example.test") as superadmin:
        assert superadmin.patch("/api/native/superadmin/organizations/1", headers=HEADERS,
                                json={"simulations_enabled": False}).json()["organization"]["simulations_enabled"] is False
        created = superadmin.post("/api/native/superadmin/organizations", headers=HEADERS,
                                  json={"name": "Sans simulations", "slug": "sans-sim", "simulations_enabled": False}).json()
        assert created["organization"]["simulations_enabled"] is False
    with login(app, "learner@example.test") as learner:
        assert [course["id"] for course in learner.get("/api/native/courses").json()["courses"]] == [1]
        assert learner.get("/api/native/modules/2").status_code == 404
        assert learner.get("/api/native/brand").json()["simulations_enabled"] is False
    with login(app, "super@example.test") as superadmin:
        superadmin.patch("/api/native/superadmin/organizations/1", headers=HEADERS, json={"simulations_enabled": True})
    with login(app, "learner@example.test") as learner:
        assert learner.get("/api/native/modules/2").status_code == 200


def test_sign_in_pages_expose_the_address_bar_and_the_sign_in_button_as_clues():
    page = PACK["courses"][4]["modules"][0]["content"]
    assert page["engine"] == "fake_login" and simulation.quality_issues(simulation.load(page)) == []
    elsewhere = copy.deepcopy(page)
    elsewhere["engine"] = "phishing_email"  # no email in the step: the address bar is not a clue there
    assert "hotspot_hidden" in {issue["code"] for issue in simulation.quality_errors(simulation.load(elsewhere))}


def test_a_draft_is_playable_before_import(app):
    with login(app, "super@example.test") as superadmin:
        played = superadmin.post("/api/native/studio/simulations/preview", headers=HEADERS,
                                 json={"content": CHAT, "path": ["request-verify", "confirmed-report"]}).json()
        assert played["state"]["finished"] and played["state"]["result"]["score"] == 100
        assert superadmin.post("/api/native/studio/simulations/preview", headers=HEADERS,
                               json={"content": {"engine": "x"}}).status_code == 422
