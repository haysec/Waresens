#!/usr/bin/env python3
"""Read-only snapshot/compare of the named local Docker demo, never other projects.

snapshot requires nine published courses before the dynamic workshop rollout.
check preserves those courses, any existing drafts, and their learning history.
Only counts and changed table names are printed. Private data remains in .demo.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / ".demo" / "dynamic-before-deploy.json"
CONTAINER = "sensiapp-demo-app-1"

REMOTE = r"""
import json, os, sqlite3, sys
from pathlib import Path
from types import SimpleNamespace
sys.dont_write_bytecode = True
from api.content import content_version
assert os.environ.get("SENSI_DEMO", "").lower() == "true", "Not an isolated demo"
assert Path(os.environ.get("SENSI_DATA_DIR", "")).resolve() == Path("/data"), "Unexpected demo directory"
path = Path("/data/demo.sqlite3")
assert path.is_file(), "Demo database is missing"
scope = json.loads(sys.argv[1])
assert isinstance(scope, dict)
for key in ("course_ids", "module_ids"):
    if key in scope:
        assert isinstance(scope[key], list) and all(type(value) is int and value > 0 for value in scope[key])
db = sqlite3.connect("file:/data/demo.sqlite3?mode=ro", uri=True, timeout=10)
db.row_factory = sqlite3.Row
db.execute("PRAGMA query_only=ON")
db.execute("BEGIN")
def selected(table, key=None, identifiers=None):
    query = 'SELECT * FROM "' + table + '"'
    values = []
    if key is not None:
        if not identifiers:
            return []
        values = sorted(identifiers)
        query += ' WHERE "' + key + '" IN (' + ','.join('?' for _ in values) + ')'
    rows = [dict(row) for row in db.execute(query, values).fetchall()]
    return sorted(rows, key=lambda row: json.dumps(row, ensure_ascii=False, sort_keys=True))
courses = selected("courses", "id", scope["course_ids"]) if "course_ids" in scope else selected("courses")
course_ids = scope.get("course_ids", [course["id"] for course in courses])
modules = selected("modules", "course_id", course_ids)
module_ids = sorted(set(scope.get("module_ids", [])) | {module["id"] for module in modules})
tables = {"courses": courses, "modules": modules, "assignments": selected("assignments", "course_id", course_ids)}
for table in ("quiz_questions", "progress", "quiz_attempts", "native_progress", "native_attempts", "native_media_bookmarks"):
    tables[table] = selected(table, "module_id", module_ids)
versions = {}
for row in modules:
    questions = []
    for raw in tables["quiz_questions"]:
        if raw["module_id"] == row["id"]:
            question = dict(raw)
            if question.get("choices") is not None:
                question["choices"] = json.loads(question["choices"])
            questions.append(SimpleNamespace(**question))
    record = SimpleNamespace(**row)
    record.__dict__["_native_quiz_questions"] = sorted(questions, key=lambda question: question.id)
    versions[str(row["id"])] = content_version(record)
db.close()
print(json.dumps({"course_ids": sorted(course_ids), "module_ids": module_ids, "tables": tables,
                  "content_versions": versions}, ensure_ascii=False, sort_keys=True))
"""


def docker(*arguments, input_text=None):
    result = subprocess.run(["docker", *arguments], input=input_text, capture_output=True, text=True, timeout=40)
    if result.returncode:
        raise RuntimeError("The read-only Docker command failed; private process output suppressed")
    return result.stdout


def capture(scope=None):
    project = docker("inspect", "--format", '{{index .Config.Labels "com.docker.compose.project"}}', CONTAINER).strip()
    service = docker("inspect", "--format", '{{index .Config.Labels "com.docker.compose.service"}}', CONTAINER).strip()
    if project != "sensiapp-demo" or service != "app":
        raise RuntimeError("Refusing to inspect a container outside the SensiApp demonstration project")
    raw = docker("exec", "-i", CONTAINER, "python", "-", json.dumps(scope or {}), input_text=REMOTE)
    return json.loads(raw)


def summary(data):
    return {table: len(rows) for table, rows in data["tables"].items()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("snapshot", "check"))
    args = parser.parse_args()
    try:
        if args.mode == "snapshot":
            if SNAPSHOT.exists():
                raise RuntimeError("A snapshot already exists; it will not be overwritten")
            data = capture()
            published = sum(course["status"] == "published" for course in data["tables"]["courses"])
            if published != 9 or len(data["module_ids"]) != 19:
                raise RuntimeError("Expected nine published courses and nineteen modules before rollout")
            data["container"] = CONTAINER
            SNAPSHOT.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            with SNAPSHOT.open("x", encoding="utf-8") as output:
                os.chmod(SNAPSHOT, 0o600)
                json.dump(data, output, ensure_ascii=False, sort_keys=True, indent=2)
                output.write("\n")
            print("PASS: private read-only snapshot saved to .demo/dynamic-before-deploy.json")
            print(json.dumps(summary(data), sort_keys=True))
            print("SHA256:", hashlib.sha256(SNAPSHOT.read_bytes()).hexdigest())
        else:
            before = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
            if before.get("container") != CONTAINER:
                raise RuntimeError("Snapshot belongs to a different container")
            current = capture({"course_ids": before["course_ids"], "module_ids": before["module_ids"]})
            changed = [table for table, rows in before["tables"].items() if current["tables"].get(table) != rows]
            if current["content_versions"] != before["content_versions"]:
                changed.append("content_versions")
            if changed:
                raise RuntimeError("Original records changed in: " + ", ".join(changed))
            print("PASS: original courses, modules, content versions, assignments, progress, attempts and video bookmarks are unchanged.")
            print(json.dumps(summary(current), sort_keys=True))
    except Exception as exc:
        if isinstance(exc, RuntimeError):
            print("FAIL:", str(exc), file=sys.stderr)
        else:
            print("FAIL:", type(exc).__name__, "(private details suppressed)", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
