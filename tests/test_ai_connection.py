"""The single OpenAI-compatible AI connection: settings, key handling, live test and provider compatibility."""
import asyncio
import json
import os
import subprocess
import sys
from pathlib import Path

import httpx
import pytest
from sqlalchemy import create_engine, text

import api.integrations as integrations
from tests.test_multitenancy import HEADERS, SECRET, admin_a, app, login, superadmin  # noqa: F401

BASE = "/api/native/integration"
ROOT = Path(__file__).resolve().parents[1]


def mock_endpoint(monkeypatch, handler):
    """Every outgoing AI request goes to `handler` instead of the network."""
    real = httpx.AsyncClient
    monkeypatch.setattr(integrations.httpx, "AsyncClient", lambda **kwargs: real(transport=httpx.MockTransport(handler), **kwargs))


def completion(content="OK"):
    return httpx.Response(200, json={"choices": [{"message": {"role": "assistant", "content": content}}]})


def save(client, **values):
    return client.put(BASE, headers=HEADERS, json={"base_url": "https://ai.example.test/v1", "model": "m1", **values})


def test_nothing_configured_by_default(superadmin):
    assert superadmin.get(BASE).json() == {"integration": {"configured": False, "base_url": None, "model": None, "has_key": False}}


def test_save_normalizes_the_endpoint_and_never_returns_the_key(superadmin):
    response = save(superadmin, base_url=" https://ai.example.test/v1/chat/completions/ ", api_key="sk-secret")
    assert response.status_code == 200, response.text
    assert response.json()["integration"] == {"configured": True, "base_url": "https://ai.example.test/v1", "model": "m1", "has_key": True}
    assert "sk-secret" not in superadmin.get(BASE).text


def test_key_is_kept_for_the_same_endpoint_and_dropped_for_another(superadmin):
    save(superadmin, api_key="sk-secret")
    assert save(superadmin, model="m2").json()["integration"]["has_key"] is True
    moved = save(superadmin, base_url="https://other.example.test/v1").json()["integration"]
    assert moved["has_key"] is False and moved["base_url"] == "https://other.example.test/v1"
    save(superadmin, base_url="https://other.example.test/v1", api_key="sk-other")
    assert save(superadmin, base_url="https://other.example.test/v1", remove_key=True).json()["integration"]["has_key"] is False


def test_a_local_endpoint_needs_no_key(superadmin):
    assert save(superadmin, base_url="http://localhost:11434/v1").json()["integration"]["configured"] is True


@pytest.mark.parametrize("url", ["ftp://ai.example.test/v1", "ai.example.test/v1", "https://user:pw@ai.example.test/v1",
                                 "https://ai.example.test/v1?key=x"])
def test_invalid_endpoints_are_refused(superadmin, url):
    assert save(superadmin, base_url=url).status_code == 422


def test_each_author_has_their_own_connection(superadmin, admin_a, app):
    save(admin_a, api_key="sk-org-a", model="org-model")
    assert admin_a.get(BASE).json()["integration"]["model"] == "org-model"
    assert superadmin.get(BASE).json()["integration"]["configured"] is False  # the platform's stays separate
    save(superadmin, model="platform-model")
    assert admin_a.get(BASE).json()["integration"]["model"] == "org-model"
    with login(app, "learner-a@example.test") as learner:
        assert learner.get(BASE).status_code == 403
        assert learner.post(BASE + "/test", headers=HEADERS, json={"base_url": "https://ai.example.test/v1", "model": "m1"}).status_code == 403


def test_connection_test_calls_the_endpoint_with_the_form_values(superadmin, monkeypatch):
    seen = []

    def handler(request):
        seen.append(request)
        return completion("OK")
    mock_endpoint(monkeypatch, handler)
    response = superadmin.post(BASE + "/test", headers=HEADERS,
                               json={"base_url": "https://ai.example.test/v1/", "api_key": "sk-new", "model": "gpt-test"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["ok"] is True and body["reply"] == "OK" and body["model"] == "gpt-test" and body["latency_ms"] >= 0
    assert str(seen[0].url) == "https://ai.example.test/v1/chat/completions"
    assert seen[0].headers["authorization"] == "Bearer sk-new"
    assert json.loads(seen[0].content)["model"] == "gpt-test"
    assert superadmin.get(BASE).json()["integration"]["configured"] is False  # testing never saves


def test_connection_test_reuses_the_saved_key_only_for_its_endpoint(superadmin, monkeypatch):
    seen = []
    mock_endpoint(monkeypatch, lambda request: seen.append(request) or completion())
    save(superadmin, api_key="sk-saved")
    superadmin.post(BASE + "/test", headers=HEADERS, json={"base_url": "https://ai.example.test/v1", "model": "m1"})
    superadmin.post(BASE + "/test", headers=HEADERS, json={"base_url": "https://elsewhere.example.test/v1", "model": "m1"})
    assert seen[0].headers["authorization"] == "Bearer sk-saved"
    assert "authorization" not in seen[1].headers


@pytest.mark.parametrize("status,phrase", [(401, "rejected the API key"), (404, "check the endpoint URL"),
                                           (429, "rate limit"), (500, "boom")])
def test_connection_test_reports_provider_errors(superadmin, monkeypatch, status, phrase):
    mock_endpoint(monkeypatch, lambda request: httpx.Response(status, json={"error": {"message": "boom"}}))
    response = superadmin.post(BASE + "/test", headers=HEADERS, json={"base_url": "https://ai.example.test/v1", "model": "m1"})
    assert response.status_code == 424 and phrase in response.json()["detail"]


def test_unreachable_endpoint_is_reported(superadmin, monkeypatch):
    def handler(request):
        raise httpx.ConnectError("refused", request=request)
    mock_endpoint(monkeypatch, handler)
    response = superadmin.post(BASE + "/test", headers=HEADERS, json={"base_url": "http://localhost:1/v1", "model": "m1"})
    assert response.status_code == 424 and "Could not reach the AI endpoint (localhost:1)" in response.json()["detail"]


def test_a_non_openai_answer_is_explained(superadmin, monkeypatch):
    mock_endpoint(monkeypatch, lambda request: httpx.Response(200, text="<html>login</html>"))
    response = superadmin.post(BASE + "/test", headers=HEADERS, json={"base_url": "https://ai.example.test", "model": "m1"})
    assert response.status_code == 424 and "OpenAI-compatible" in response.json()["detail"]


def test_structured_call_retries_without_response_format_and_strips_fences(monkeypatch):
    bodies = []

    def handler(request):
        body = json.loads(request.content)
        bodies.append(body)
        if "response_format" in body:
            return httpx.Response(400, json={"error": {"message": "response_format is not supported"}})
        return completion('```json\n{"ok": true}\n```')
    mock_endpoint(monkeypatch, handler)
    conn = integrations.Connection("https://ai.example.test/v1", None, "m1")
    result = asyncio.run(integrations.call_structured(conn, "System", "Prompt", {"type": "object"}, "thing"))
    assert json.loads(result) == {"ok": True}
    assert len(bodies) == 2 and "response_format" not in bodies[1]
    assert '{"type":"object"}' in bodies[0]["messages"][0]["content"]  # schema also in the instructions


def test_content_parts_are_joined(monkeypatch):
    mock_endpoint(monkeypatch, lambda request: httpx.Response(200, json={"choices": [{"message": {"content": [
        {"type": "text", "text": "O"}, {"type": "text", "text": "K"}]}}]}))
    conn = integrations.Connection("https://ai.example.test/v1", "k", "m1")
    assert asyncio.run(integrations.chat_completion(conn, [{"role": "user", "content": "hi"}])) == "OK"


def test_migration_turns_the_openrouter_row_into_the_single_connection(tmp_path):
    url = f"sqlite:///{tmp_path / 'old.sqlite'}"
    engine = create_engine(url)
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE platform_integrations (organization_id INTEGER NOT NULL, provider VARCHAR(50) NOT NULL, "
                          "api_key_encrypted VARCHAR, model VARCHAR(200), updated_at DATETIME, PRIMARY KEY (organization_id, provider))"))
        conn.execute(text("INSERT INTO platform_integrations VALUES (1, 'openrouter', 'enc', 'openai/gpt-5', NULL), "
                          "(1, 'anthropic', NULL, NULL, NULL)"))
    script = ROOT / "scripts" / "migrate-integration-endpoint.py"
    for _ in range(2):  # idempotent
        subprocess.run([sys.executable, str(script)], check=True, capture_output=True, env={**os.environ, "DATABASE_URL": url})
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT organization_id, provider, base_url, api_key_encrypted, model FROM platform_integrations")).all()
    assert [tuple(row) for row in rows] == [(1, "default", "https://openrouter.ai/api/v1", "enc", "openai/gpt-5")]
    engine.dispose()
