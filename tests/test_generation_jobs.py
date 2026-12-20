"""AI course generation runs as a polled background job so no request outlives proxy timeouts."""
import asyncio
import json
import time

from fastapi import HTTPException
from sqlmodel import Session

import api.integrations as integrations
from api.main import create_app
from api.platform_models import GenerationJob
from tests.test_multitenancy import HEADERS, SECRET, app, superadmin  # noqa: F401

COURSE = {"title": "Repérer le phishing", "description": "Cours court", "category": "phishing", "level": 1,
          "modules": [{"title": "Les signaux", "content_type": "learning_blocks",
                       "content": {"type": "learning_blocks", "schema_version": 2,
                                   "blocks": [{"id": "b1", "kind": "text", "title": "Intro", "body": "Bonjour"}]}}]}
BASE = "/api/native/integration"
DRAFT = BASE + "/course-draft"


def configure(client):
    response = client.put(BASE, headers=HEADERS,
                          json={"base_url": "https://ai.example.test/v1", "api_key": "sk-test", "model": "test/model"})
    assert response.status_code == 200, response.text


def wait_for(client, job_id):
    for _ in range(100):
        job = client.get(f"{BASE}/jobs/{job_id}").json()["job"]
        if job["status"] != "running":
            return job
        time.sleep(0.05)
    raise AssertionError("job never finished")


def test_course_draft_returns_a_job_then_the_course(superadmin, monkeypatch):
    async def fake(conn, prompt):
        await asyncio.sleep(0.1)  # still running when the POST has already answered
        return json.dumps(COURSE)
    monkeypatch.setattr(integrations, "generate_course_json", fake)
    configure(superadmin)
    started = superadmin.post(DRAFT, headers=HEADERS, json={"prompt": "Un cours sur le phishing"})
    assert started.status_code == 202, started.text
    assert started.json()["job"]["status"] == "running"
    job = wait_for(superadmin, started.json()["job"]["id"])
    assert job["status"] == "succeeded"
    assert job["result"]["course"]["title"] == "Repérer le phishing"
    assert job["result"]["generated_by"] == "test/model"


def test_provider_failure_is_reported_on_the_job(superadmin, monkeypatch):
    async def fake(conn, prompt):
        raise HTTPException(424, "The AI endpoint rejected the API key.")
    monkeypatch.setattr(integrations, "generate_course_json", fake)
    configure(superadmin)
    job_id = superadmin.post(DRAFT, headers=HEADERS, json={"prompt": "Un cours sur le phishing"}).json()["job"]["id"]
    job = wait_for(superadmin, job_id)
    assert job == {"id": job_id, "kind": "course_draft", "status": "failed",
                   "error": "The AI endpoint rejected the API key.", "error_status": 424}


def test_invalid_generated_course_fails_the_job_with_422(superadmin, monkeypatch):
    async def fake(conn, prompt):
        return json.dumps({"title": "Incomplet"})
    monkeypatch.setattr(integrations, "generate_course_json", fake)
    configure(superadmin)
    job_id = superadmin.post(DRAFT, headers=HEADERS, json={"prompt": "Un cours sur le phishing"}).json()["job"]["id"]
    assert wait_for(superadmin, job_id)["error_status"] == 422


def test_unknown_job_is_404(superadmin):
    assert superadmin.get(BASE + "/jobs/nope").status_code == 404


def test_jobs_left_running_by_a_restart_are_marked_failed(app):
    with Session(app.state.engine) as session:
        session.add(GenerationJob(id="stale", kind="course_draft", provider="default"))
        session.commit()
    restarted = create_app(str(app.state.engine.url), SECRET, create_tables=True, secure_cookies=False)
    with Session(restarted.state.engine) as session:
        job = session.get(GenerationJob, "stale")
        assert job.status == "failed" and job.error_status == 503
    restarted.state.engine.dispose()


def test_translation_runs_as_a_job_and_stores_generated_rows(superadmin, app, monkeypatch):
    from models import Course
    from models.translation import Translation
    from sqlmodel import select

    async def fake(conn, items, lang):
        return {item["path"]: "EN " + item["text"] for item in items}
    monkeypatch.setattr(integrations, "translate", fake)
    configure(superadmin)
    with Session(app.state.engine) as session:
        course_id = session.exec(select(Course.id)).first()
    started = superadmin.post(BASE + "/translations/generate", headers=HEADERS,
                              json={"scope": "course", "scope_id": course_id, "lang": "en"})
    assert started.status_code == 202, started.text
    job = wait_for(superadmin, started.json()["job"]["id"])
    assert job["kind"] == "translation" and job["status"] == "succeeded" and job["result"]["translated"] > 0
    with Session(app.state.engine) as session:
        rows = session.exec(select(Translation).where(Translation.scope == "course", Translation.scope_id == course_id,
                                                      Translation.lang == "en")).all()
        assert rows and all(row.status == "generated" and row.value.startswith("EN ") for row in rows)


def test_all_languages_job_keeps_successful_languages_when_one_fails(superadmin, app, monkeypatch):
    from models import Course
    from models.translation import Translation
    from sqlmodel import select

    async def fake(conn, items, lang):
        if lang == "de":
            raise HTTPException(424, "The AI endpoint's rate limit was reached. Try again shortly.")
        return {item["path"]: lang.upper() + " " + item["text"] for item in items}
    monkeypatch.setattr(integrations, "translate", fake)
    configure(superadmin)
    with Session(app.state.engine) as session:
        course_id = session.exec(select(Course.id)).first()
    started = superadmin.post(BASE + "/translations/generate-all", headers=HEADERS,
                              json={"scope_id": course_id, "langs": ["en", "de", "fr", "en"]})
    assert started.status_code == 202, started.text
    job = wait_for(superadmin, started.json()["job"]["id"])
    assert job["status"] == "succeeded" and job["kind"] == "translation_batch"
    assert job["result"]["done"] == ["en"] and set(job["result"]["failed"]) == {"de"}
    with Session(app.state.engine) as session:
        langs = {row.lang for row in session.exec(select(Translation).where(Translation.scope_id == course_id)).all()}
        assert "en" in langs and "de" not in langs


def test_translation_batches_respect_the_size_budget():
    batches = integrations.translation_batches([("block", 1, f"b{i}", "body", "x" * 5000) for i in range(5)])
    assert [len(batch) for batch in batches] == [2, 2, 1]


def test_generation_only_translates_missing_or_outdated_fields(superadmin, app, monkeypatch):
    import hashlib
    from models import Course
    from models.translation import Translation
    from sqlmodel import select

    sent = []

    async def fake(conn, items, lang):
        sent.extend(item["path"] for item in items)
        return {item["path"]: "EN " + item["text"] for item in items}
    monkeypatch.setattr(integrations, "translate", fake)
    configure(superadmin)
    with Session(app.state.engine) as session:
        course = session.exec(select(Course)).first()
        session.add(Translation(scope="course", scope_id=course.id, block_id="", field="title", lang="en", value="Human title",
                                status="reviewed", source_hash=hashlib.sha256(course.title.encode()).hexdigest()))
        session.commit()
        course_id = course.id
    started = superadmin.post(BASE + "/translations/generate", headers=HEADERS,
                              json={"scope": "course", "scope_id": course_id, "lang": "en"}).json()
    wait_for(superadmin, started["job"]["id"])
    assert sent and all(not path.startswith(f"course:{course_id}::title") for path in sent)
    with Session(app.state.engine) as session:
        title = session.exec(select(Translation).where(Translation.scope == "course", Translation.scope_id == course_id,
                                                       Translation.field == "title", Translation.lang == "en")).one()
        assert (title.value, title.status) == ("Human title", "reviewed")
    again = superadmin.post(BASE + "/translations/generate", headers=HEADERS,
                            json={"scope": "course", "scope_id": course_id, "lang": "en"})
    assert again.json() == {"job": None, "up_to_date": True}


def generated_simulation():
    """content/simulations.json's chat simulation, written in the flat shape the model must answer in."""
    from tests.test_simulations import CHAT

    def event(raw):
        return {"id": raw["id"], "type": raw.get("type", "message"), "actor_id": raw.get("actor_id") or "", "body": raw["body"],
                "subject": raw.get("subject", ""), "from_address": raw.get("from_address", ""),
                "links": raw.get("links", []), "attachments": raw.get("attachments", [])}

    nodes = [{"id": node["id"], "kind": node.get("kind", "step"), "title": node.get("title", ""), "body": node.get("body", ""),
              "outcome": node.get("outcome") or "none", "events": [event(e) for e in node.get("events", [])],
              "actions": [{"id": a["id"], "label": a["label"], "kind": a.get("kind", "choice"), "target": a.get("target") or "",
                           "points": a.get("points", 0), "verdict": a["verdict"], "critical": a.get("critical", False),
                           "consequence": {"body": a["consequence"].get("body", ""), "events": [event(e) for e in a["consequence"].get("events", [])]},
                           "next_node_id": a["next_node_id"]} for a in node.get("actions", [])]} for node in CHAT["nodes"]]
    return {"title": "Fraude au président", "description": "Une demande urgente", "category": "social_engineering", "level": 1,
            "module_title": "Message du directeur financier",
            "simulation": {"engine": "chat_simulation", "context": CHAT["context"],
                           "actors": [{"id": a["id"], "name": a["name"], "role": a["role"]} for a in CHAT["actors"]],
                           "start_node_id": CHAT["start_node_id"], "nodes": nodes, "debrief": CHAT["debrief"]}}


def test_simulation_draft_sends_a_broken_graph_back_once_then_returns_an_importable_course(superadmin, monkeypatch):
    calls = []
    good = generated_simulation()
    broken = json.loads(json.dumps(good))
    broken["simulation"]["nodes"][1]["actions"][1]["next_node_id"] = "request"  # loops back

    async def fake(conn, system, prompt, schema, name):
        calls.append(prompt)
        assert name == "simulation" and "graph" in system and schema["required"][-1] == "simulation"
        return json.dumps(broken if len(calls) == 1 else good)
    monkeypatch.setattr(integrations, "call_structured", fake)
    configure(superadmin)
    started = superadmin.post(BASE + "/simulation-draft", headers=HEADERS,
                              json={"prompt": "Une fraude au président par messagerie", "engine": "chat_simulation"})
    assert started.status_code == 202, started.text
    job = wait_for(superadmin, started.json()["job"]["id"])
    assert job["status"] == "succeeded", job
    assert len(calls) == 2 and "loops back" in calls[1] and calls[0].startswith("Engine: chat_simulation")
    course = job["result"]["course"]
    assert course["kind"] == "simulation" and course["modules"][0]["content"]["engine"] == "chat_simulation"
    imported = superadmin.post("/api/native/studio/courses/import", headers=HEADERS, json={"courses": [course]})
    assert imported.status_code == 200, imported.text
    assert imported.json()["courses"][0]["status"] == "draft"


def test_simulation_draft_gives_up_after_two_invalid_answers(superadmin, monkeypatch):
    async def fake(*args):
        return json.dumps({"title": "Incomplet"})
    monkeypatch.setattr(integrations, "call_structured", fake)
    configure(superadmin)
    job_id = superadmin.post(BASE + "/simulation-draft", headers=HEADERS,
                             json={"prompt": "Une fraude au président par messagerie"}).json()["job"]["id"]
    job = wait_for(superadmin, job_id)
    assert job["status"] == "failed" and job["error_status"] == 422
