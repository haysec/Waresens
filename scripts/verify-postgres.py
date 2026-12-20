#!/usr/bin/env python3
"""HTTP smoke test for the isolated Docker PostgreSQL fixture on port 18001.

prepare writes demo-only fixture records; check only reads them after a restart.
Credentials are read silently from .demo/docker-test.env. No database connection,
Docker command, SMTP call, or production endpoint is available in this script.
"""
import argparse
import http.cookiejar
import json
import os
import secrets
import sys
from datetime import date, timedelta
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import HTTPCookieProcessor, HTTPRedirectHandler, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:18001"
ENV_FILE = ROOT / ".demo" / "docker-test.env"
STATE_FILE = ROOT / ".demo" / "docker-test-state.json"
API = "/api/native"


class SmokeFailure(Exception):
    pass


def expect(condition, message):
    if not condition:
        raise SmokeFailure(message)


def credentials():
    expect(ENV_FILE.is_file(), "Missing .demo/docker-test.env; ask the Docker test owner to prepare it.")
    values = {}
    for line in ENV_FILE.read_text(encoding="utf-8-sig").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[7:].lstrip()
        key, separator, value = line.partition("=")
        if separator:
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            values[key.strip()] = value
    email, password = values.get("SENSI_ADMIN_EMAIL", ""), values.get("SENSI_ADMIN_PASSWORD", "")
    expect(bool(email and password), "The test environment must define the bootstrap administrator credentials.")
    return email, password


class NoRedirects(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, message, headers, new_url):
        # Never follow an unexpected redirect outside the isolated test origin.
        return None


class Browser:
    def __init__(self):
        self.opener = build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()), NoRedirects())

    def request(self, method, path, payload=None, expected=200):
        expect(path.startswith(API + "/"), "Refusing a request outside the native API.")
        headers = {"Accept": "application/json"}
        body = None
        if method != "GET":
            headers.update({"X-Sensi-Request": "1", "Origin": BASE})
        if payload is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(payload, ensure_ascii=False).encode()
        try:
            with self.opener.open(Request(BASE + path, data=body, headers=headers, method=method), timeout=30) as response:
                status, raw = response.status, response.read()
        except HTTPError as exc:
            # Response bodies may contain private validation input: never print them.
            status, raw = exc.code, exc.read()
        except (URLError, TimeoutError):
            raise SmokeFailure("The isolated API on 127.0.0.1:18001 is unavailable; no automatic retry was made.") from None
        expect(status == expected, f"{method} {path.split('?')[0]}: expected HTTP {expected}, received {status}.")
        if not raw:
            return None
        try:
            return json.loads(raw)
        except (ValueError, UnicodeDecodeError):
            raise SmokeFailure("The isolated API returned a non-JSON response.") from None

    def login(self, email, password, role):
        result = self.request("POST", API + "/login", {"email": email, "password": password})
        expect(result.get("user", {}).get("role") == role, "The authenticated account has an unexpected role.")
        return result["user"]


def save_state(state):
    STATE_FILE.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temporary = STATE_FILE.with_suffix(".json.tmp")
    with temporary.open("w", encoding="utf-8") as output:
        os.chmod(temporary, 0o600)
        json.dump(state, output, ensure_ascii=False, indent=2)
        output.write("\n")
    temporary.replace(STATE_FILE)
    os.chmod(STATE_FILE, 0o600)


def load_state():
    expect(STATE_FILE.is_file(), "No test state exists; run prepare after the Docker instance is ready.")
    state = json.loads(STATE_FILE.read_text(encoding="utf-8"))
    expect(state.get("base_url") == BASE, "The saved state does not belong to this isolated API.")
    expect(state.get("prepared") is True, "The earlier preparation was interrupted; inspect the isolated fixture before retrying.")
    return state


def admin_browser():
    browser = Browser()
    browser.request("GET", API + "/health")
    browser.login(*credentials(), "admin")
    expect(browser.request("GET", API + "/me")["user"]["role"] == "admin", "Bootstrap administrator session did not persist.")
    return browser


def validate_fixture(admin, state):
    courses = admin.request("GET", API + "/admin/courses")["courses"]
    selected = [course for course in courses if course["id"] in state["course_ids"]]
    expect(len(selected) == 5 and all(course["status"] == "published" for course in selected), "Five published fixture courses must persist.")
    expect(sum(course["modules_count"] for course in selected) == state["module_count"], "Imported module counts changed.")
    teams = admin.request("GET", API + "/admin/teams")["teams"]
    expect(any(team["id"] == state["team_id"] for team in teams), "The fixture team did not persist.")
    users = admin.request("GET", API + "/admin/users")["users"]
    expect(any(user["id"] == state["user_id"] and user["team_id"] == state["team_id"] for user in users), "The learner or team membership did not persist.")
    assignments = admin.request("GET", API + "/admin/assignments")["assignments"]
    actual = {row["id"] for row in assignments if row["team_id"] == state["team_id"]}
    expect(set(state["assignment_ids"]).issubset(actual), "Training assignments did not persist.")
    learner = Browser()
    user = learner.login(state["learner_email"], state["learner_password"], "user")
    expect(user["id"] == state["user_id"], "The learner identity changed.")
    available = learner.request("GET", API + "/courses?lang=fr")["courses"]
    expect({course["id"] for course in available} == set(state["course_ids"]), "The learner catalogue differs from the published fixture.")
    expect(all(course["assigned"] and course["is_mandatory"] and course["deadline"] == state["deadline"] for course in available), "Assignment deadlines are missing from the learner catalogue.")
    module_ids = [module["id"] for course in available for module in course["modules"]]
    expect(len(module_ids) == state["module_count"], "Learner module count differs from the imported data.")
    for module_id in module_ids:
        detail = learner.request("GET", API + f"/modules/{module_id}?lang=fr")
        expect(bool(detail.get("content")) and bool(detail.get("version")), "A published module is unreadable.")
    detail = learner.request("GET", API + f"/modules/{state['resume_module_id']}?lang=en")
    expect(detail["version"] == state["resume_version"], "The saved learning content version changed after restart.")
    expect(detail["progress"]["revision"] >= state["resume_revision"], "Native draft progress did not persist.")
    learner.request("GET", API + "/admin/users", expected=403)
    return len(available), len(module_ids)


def prepare():
    if STATE_FILE.exists():
        state = load_state()
        counts = validate_fixture(admin_browser(), state)
        print(f"PASS: existing fixture reused; {counts[0]} courses, {counts[1]} modules; no duplicate records created.")
        return
    admin = admin_browser()
    initial = admin.request("GET", API + "/admin/courses")["courses"]
    expect(initial == [], "A fresh isolated fixture must have no courses; refusing to import into a non-empty unknown instance.")
    print("PASS: bootstrap administrator authenticated; the fresh catalogue is empty.")
    source = json.loads((ROOT / "content" / "native_examples.json").read_text(encoding="utf-8-sig"))
    expect(len(source.get("courses", [])) == 5, "The repository fixture must contain five courses.")
    suffix = secrets.token_hex(5)
    state = {"base_url": BASE, "prepared": False, "learner_email": f"docker-learner-{suffix}@example.test",
             "learner_password": secrets.token_urlsafe(24), "deadline": (date.today() + timedelta(days=14)).isoformat()}
    save_state(state)
    imported = admin.request("POST", API + "/admin/courses/import", source)["courses"]
    state["course_ids"] = [course["id"] for course in imported]
    state["module_count"] = sum(len(course["modules"]) for course in imported)
    expect(len(imported) == 5 and state["module_count"] == 15, "Expected five imported courses and fifteen modules.")
    save_state(state)
    for course in imported:
        published = admin.request("POST", API + f"/admin/courses/{course['id']}/publish")["course"]
        expect(published["status"] == "published", "Publication did not take effect.")
    team = admin.request("POST", API + "/admin/teams", {"name": f"Docker persistence {suffix}"})["team"]
    state["team_id"] = team["id"]
    save_state(state)
    user = admin.request("POST", API + "/admin/users", {"name": "Docker Test Learner", "role": "user", "lang": "fr",
        "email": state["learner_email"], "password": state["learner_password"], "team_id": state["team_id"]})["user"]
    state["user_id"] = user["id"]
    state["assignment_ids"] = []
    save_state(state)
    for course_id in state["course_ids"]:
        assignment = admin.request("POST", API + "/admin/assignments", {"course_id": course_id, "team_id": state["team_id"],
            "is_mandatory": True, "deadline": state["deadline"]})["assignment"]
        state["assignment_ids"].append(assignment["id"])
        save_state(state)
    learner = Browser()
    learner.login(state["learner_email"], state["learner_password"], "user")
    module_id = imported[0]["modules"][0]["id"]
    detail = learner.request("GET", API + f"/modules/{module_id}")
    draft = learner.request("PATCH", API + f"/modules/{module_id}/progress", {"version": detail["version"],
        "revision": detail["progress"]["revision"], "position": 0, "answers": {}})["progress"]
    state.update(resume_module_id=module_id, resume_version=detail["version"], resume_revision=draft["revision"], prepared=True)
    save_state(state)
    counts = validate_fixture(admin, state)
    print(f"PASS: imported and published {counts[0]} courses / {counts[1]} modules; team, learner, assignments and draft saved.")
    print("PASS: learner login, bilingual module reads and administrator access denial checked. State stored privately in .demo/docker-test-state.json.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("prepare", "check"))
    args = parser.parse_args()
    try:
        if args.mode == "prepare":
            prepare()
        else:
            state = load_state()
            counts = validate_fixture(admin_browser(), state)
            print(f"PASS: restart persistence verified over HTTP: {counts[0]} courses / {counts[1]} modules, team, learner, assignments and native draft.")
    except SmokeFailure as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        # Never dump environment values, request bodies, cookies or saved passwords.
        print(f"FAIL: unexpected {type(exc).__name__}; private request/state details suppressed.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
