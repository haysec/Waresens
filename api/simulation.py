"""Data-driven simulations: authoring schema, graph validation, replay, scoring and public views.

A simulation is a module (`content_type == "simulation"`) of a course whose `kind` is "simulation". Its
content is a directed acyclic graph of steps: each step shows events (a chat message, an email…) and offers
actions; an action has a consequence and leads to the next node, until an end node (success or failure).

The server is authoritative: the learner only ever receives the current step (events and action labels).
Points, verdicts and branches stay here, and an action is graded when it is played (`replay`). The learner's
path is stored in `native_progress.answers` as `{"path": [action_id, ...]}`; everything else (current node,
score, debrief) is derived from it, so a translation edit never invalidates progress.

French is the source language, stored in the JSON. Every other language lives in the `translations` table
(scope "block", scope_id = module id, block_id = the element's own id, see `translation_targets`). Element
ids are therefore unique across the whole simulation, and "sim" is reserved for the simulation itself.
"""
from __future__ import annotations

import json
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator

ID = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
ENGINES = ("chat_simulation", "phishing_email", "sms_simulation", "fake_login", "url_analysis",
           "incident_scenario", "branching_scenario", "workstation_simulation")
# Engines the learner player can render today; the others are reserved names so content can be
# authored ahead, but such a simulation cannot be published yet.
PLAYABLE_ENGINES = {"chat_simulation", "phishing_email", "sms_simulation", "fake_login", "branching_scenario"}
# Engines whose scene shows clickable clues (hotspots): the event type that carries them.
SCENE_EVENTS = {"phishing_email": "email", "sms_simulation": "sms", "fake_login": "login"}
# Scene targets that are not ids: the sender of an email or SMS, the address bar and the sign-in button of a login page.
SCENE_TARGETS = {"email": {"sender"}, "sms": {"sender"}, "login": {"url", "submit"}}
SIM_ID = "sim"
MAX_NODES = 100


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Actor(Strict):
    id: str = ID
    name: str = Field(min_length=1, max_length=120)
    role: str = Field(default="", max_length=120)
    avatar_seed: int = Field(default=0, ge=0, le=999)


class Attachment(Strict):
    id: str = ID
    name: str = Field(min_length=1, max_length=255)


class Link(Strict):
    """A link shown in an email or message. `url` is only displayed (hover / inspection), never opened."""
    id: str = ID
    label: str = Field(min_length=1, max_length=500)
    url: str = Field(min_length=1, max_length=500)


class Event(Strict):
    id: str = ID
    # "notification": a system banner on the phone (MFA request, delivery notice…); its title is `subject`.
    # "login": a sign-in page in a browser (fake_login): `from_address` is the address bar, `subject` the page title,
    # `body` its text, `links` its links. Whatever the learner types there never leaves their browser.
    type: Literal["message", "email", "sms", "notification", "login", "alert", "narration"] = "message"
    actor_id: Optional[str] = None
    delay_ms: int = Field(default=600, ge=0, le=10000)
    body: str = Field(min_length=1, max_length=12000)
    # Email (and SMS) envelope; the sender address is shown as-is, it is part of the clue.
    subject: str = Field(default="", max_length=500)
    from_address: str = Field(default="", max_length=255)
    attachments: list[Attachment] = Field(default_factory=list, max_length=10)
    links: list[Link] = Field(default_factory=list, max_length=10)


class Consequence(Strict):
    body: str = Field(default="", max_length=12000)
    events: list[Event] = Field(default_factory=list, max_length=10)


class Action(Strict):
    id: str = ID
    label: str = Field(min_length=1, max_length=500)
    # "hotspot": played by clicking an element of the scene (`target` = a link or attachment id of the
    # step, or "sender"); "choice": a button.
    kind: Literal["choice", "hotspot"] = "choice"
    target: Optional[str] = Field(default=None, max_length=64)
    points: int = Field(default=0, ge=-100, le=100)
    verdict: Literal["good", "risky", "bad"]
    critical: bool = False  # a critical mistake fails the simulation whatever the score
    consequence: Consequence = Field(default_factory=Consequence)
    next_node_id: str = ID


class Node(Strict):
    id: str = ID
    kind: Literal["step", "end"] = "step"
    title: str = Field(default="", max_length=255)
    events: list[Event] = Field(default_factory=list, max_length=30)
    actions: list[Action] = Field(default_factory=list, max_length=12)
    outcome: Optional[Literal["success", "failure"]] = None  # end nodes only
    body: str = Field(default="", max_length=12000)  # end nodes: closing message

    @model_validator(mode="after")
    def check(self):
        if self.kind == "step" and (not self.actions or self.outcome):
            raise ValueError(f"Step {self.id} needs at least one action and no outcome")
        if self.kind == "end" and (self.actions or not self.outcome):
            raise ValueError(f"End node {self.id} needs an outcome and no action")
        return self


class Takeaway(Strict):
    id: str = ID
    text: str = Field(min_length=1, max_length=2000)


class Context(Strict):
    title: str = Field(min_length=1, max_length=255)
    body: str = Field(min_length=1, max_length=12000)


class Debrief(Strict):
    title: str = Field(default="", max_length=255)
    body: str = Field(default="", max_length=12000)
    takeaways: list[Takeaway] = Field(default_factory=list, max_length=10)


class Simulation(Strict):
    type: Literal["simulation"] = "simulation"
    schema_version: Literal[1] = 1
    engine: Literal[ENGINES]  # type: ignore[valid-type]
    context: Context
    actors: list[Actor] = Field(default_factory=list, max_length=20)
    start_node_id: str = ID
    nodes: list[Node] = Field(min_length=2, max_length=MAX_NODES)
    debrief: Debrief = Field(default_factory=Debrief)

    @model_validator(mode="after")
    def check_graph(self):
        ids = [SIM_ID]
        for actor in self.actors:
            ids.append(actor.id)
        for takeaway in self.debrief.takeaways:
            ids.append(takeaway.id)
        actors = {actor.id for actor in self.actors}
        nodes = {node.id: node for node in self.nodes}
        for node in self.nodes:
            ids.append(node.id)
            for event in all_events(node):
                ids.append(event.id)
                ids.extend(item.id for item in event.attachments + event.links)
                if event.actor_id is not None and event.actor_id not in actors:
                    raise ValueError(f"Event {event.id} refers to an unknown actor")
            for action in node.actions:
                ids.append(action.id)
                if action.next_node_id not in nodes:
                    raise ValueError(f"Action {action.id} leads to an unknown node")
                if action.kind == "hotspot":
                    targets = {"sender", "url", "submit"} | {item.id for event in node.events for item in event.attachments + event.links}
                    if action.target not in targets:
                        raise ValueError(f"Hotspot action {action.id} must target a link, an attachment or the sender of its step")
                elif action.target is not None:
                    raise ValueError(f"Only hotspot actions have a target ({action.id})")
        duplicates = sorted({value for value in ids if ids.count(value) > 1})
        if duplicates:
            raise ValueError("Every element of a simulation needs a unique id: " + ", ".join(duplicates[:5]))
        if self.start_node_id not in nodes or nodes[self.start_node_id].kind != "step":
            raise ValueError("The simulation must start on a step")
        # Depth-first walk from the start: no cycle (every path ends), and every node reachable.
        state, reached = {}, set()

        def visit(node_id):
            if state.get(node_id) == "open":
                raise ValueError(f"The simulation loops back to {node_id}; branches must always move forward")
            if state.get(node_id) == "done":
                return
            state[node_id] = "open"
            reached.add(node_id)
            for action in nodes[node_id].actions:
                visit(action.next_node_id)
            state[node_id] = "done"

        visit(self.start_node_id)
        unreachable = [node_id for node_id in nodes if node_id not in reached]
        if unreachable:
            raise ValueError("Unreachable nodes: " + ", ".join(unreachable[:5]))
        return self


def all_events(node):
    """A node's events and its actions' consequence events (all translatable, all with unique ids)."""
    return list(node.events) + [event for action in node.actions for event in action.consequence.events]


def load(raw) -> Simulation:
    data = json.loads(raw) if isinstance(raw, str) else raw
    return Simulation.model_validate(data)


def quality_issues(simulation):
    """Authoring checks beyond the structure: what makes a simulation unfair or unplayable ("error", refused at
    publication, import and AI generation) or doubtful ("warning", shown in the studio). Each issue names the
    element concerned, so the author fixes everything in one pass."""
    issues = []

    def add(level, code, element, message):
        issues.append({"level": level, "code": code, "element": element, "message": message})

    graph, scene = Graph(simulation), SCENE_EVENTS.get(simulation.engine)
    for node in simulation.nodes:
        if node.kind == "end":
            continue
        visible = set(SCENE_TARGETS.get(scene, ())) if any(e.type == scene for e in node.events) else set()
        visible |= {item.id for e in node.events if e.type == scene for item in e.attachments + e.links}
        for action in node.actions:
            if action.kind == "hotspot" and not scene:
                add("error", "hotspot_outside_email", action.id, "Clickable-scene actions (hotspot) only exist in the email, SMS "
                    "and sign-in page engines: make it a choice.")
            elif action.kind == "hotspot" and action.target not in visible:
                add("error", "hotspot_hidden", action.id, "This hotspot targets an element that is not shown in the scene of its step.")
            if action.verdict == "good" and action.points <= 0 or action.verdict == "bad" and action.points > 0:
                add("error", "points_verdict", action.id, f"Verdict {action.verdict} with {action.points} points.")
            if action.critical and action.verdict != "bad":
                add("warning", "critical_not_bad", action.id, "A critical mistake should have the verdict bad.")
            if action.critical and graph.nodes[action.next_node_id].kind == "end" and graph.nodes[action.next_node_id].outcome == "success":
                add("warning", "critical_success_end", action.id, "A critical mistake leads to a success ending.")
            if not action.consequence.body.strip():
                add("warning", "no_consequence", action.id, "No consequence text: the learner will not know why.")
        if not any(action.verdict == "good" for action in node.actions):
            add("warning", "no_good_action", node.id, "No good option in this step.")
        good = [action.points for action in node.actions if action.verdict == "good"]
        for action in node.actions:
            if action.verdict != "good" and good and action.points > min(good):
                add("warning", "outscores_good", action.id, f"A {action.verdict} option earns more points than a good one.")
        for event in node.events + [e for a in node.actions for e in a.consequence.events]:
            if (event.links and event.type != scene) or (event.attachments and (event.type != "email" or scene != "email")):
                add("warning", "links_outside_email", event.id, "Links are only clickable in the scene of the email and SMS "
                    "engines, attachments only in emails.")
    # At least one way through made only of good choices that ends in success.
    perfect = {}

    def reachable(node_id):
        if node_id not in perfect:
            node = graph.nodes[node_id]
            perfect[node_id] = node.outcome == "success" if node.kind == "end" else any(
                action.verdict == "good" and not action.critical and reachable(action.next_node_id) for action in node.actions)
        return perfect[node_id]

    if not reachable(simulation.start_node_id):
        add("error", "no_perfect_path", simulation.start_node_id, "No path made only of good choices reaches a success ending.")
    if not any(node.kind == "end" and node.outcome == "failure" for node in simulation.nodes):
        add("warning", "no_failure_end", SIM_ID, "No failure ending: mistakes have no visible consequence.")
    return issues


def quality_errors(simulation):
    return [issue for issue in quality_issues(simulation) if issue["level"] == "error"]


def check_playable(simulation):
    if simulation.engine not in PLAYABLE_ENGINES:
        raise ValueError(f"The {simulation.engine} engine is not available yet")


class Graph:
    """Lookup tables and path measures of a validated simulation."""

    def __init__(self, simulation: Simulation):
        self.simulation = simulation
        self.nodes = {node.id: node for node in simulation.nodes}
        self.actions = {action.id: (node, action) for node in simulation.nodes for action in node.actions}
        self._best, self._shortest, self._longest = {}, {}, {}

    def best(self, node_id):
        """Highest number of points that can still be earned from this node."""
        if node_id not in self._best:
            node = self.nodes[node_id]
            self._best[node_id] = 0 if node.kind == "end" else max(
                action.points + self.best(action.next_node_id) for action in node.actions)
        return self._best[node_id]

    def shortest(self, node_id):
        """Fewest decisions left before an end node."""
        if node_id not in self._shortest:
            node = self.nodes[node_id]
            self._shortest[node_id] = 0 if node.kind == "end" else 1 + min(
                self.shortest(action.next_node_id) for action in node.actions)
        return self._shortest[node_id]

    def longest(self, node_id=None):
        """Most decisions on any path (used as the module's number of positions)."""
        node_id = node_id or self.simulation.start_node_id
        if node_id not in self._longest:
            node = self.nodes[node_id]
            self._longest[node_id] = 0 if node.kind == "end" else 1 + max(
                self.longest(action.next_node_id) for action in node.actions)
        return self._longest[node_id]

    def replay(self, path):
        """Walk a stored path (action ids) from the start. Returns the played (node, action) pairs and the
        current node. Raises ValueError when the path does not fit the graph (content edited since)."""
        if not isinstance(path, list) or len(path) > MAX_NODES:
            raise ValueError("Invalid simulation path")
        current, played = self.nodes[self.simulation.start_node_id], []
        for action_id in path:
            match = self.actions.get(action_id) if isinstance(action_id, str) else None
            if current.kind == "end" or match is None or match[0].id != current.id:
                raise ValueError("This path does not match the simulation")
            played.append(match)
            current = self.nodes[match[1].next_node_id]
        return played, current

    def result(self, played, end, threshold):
        """Each decision is weighed against the best option of its own step, and every good reflex earns that full
        value: any path made only of good choices scores 100%, whatever its length or the points the author gave
        to equally good options. Only risky and bad choices lose points."""
        best = {node.id: max(0, max(action.points for action in node.actions)) for node, _ in played}
        raw = sum(best[node.id] if action.verdict == "good" else action.points for node, action in played)
        maximum = sum(best[node.id] for node, _ in played)
        critical = any(action.critical for _, action in played)
        score = max(0.0, min(100.0, round(raw / maximum * 100, 2))) if maximum > 0 else (0.0 if critical else 100.0)
        passed = end.outcome == "success" and not critical and score >= threshold
        return {"score": score, "raw_score": raw, "max_score": maximum, "passed": passed, "threshold": threshold,
                "outcome": end.outcome, "critical": critical, "end_node_id": end.id, "feedback": []}

    def completion(self, played, current, result=None):
        """Progress shown to the learner: decisions taken against the shortest way to the end, capped at 90%
        until the simulation is passed (same rule as the courses: 100% means passed)."""
        if result is not None:
            return 100 if result["passed"] else 90
        done = len(played)
        return min(90, max(5, round(done / max(done + self.shortest(current.id), 1) * 90))) if done else 0


class Text:
    """French source text, replaced field by field by the translation of `lang` when there is one."""

    def __init__(self, translations=None):
        self.translations = translations or {}

    def __call__(self, element_id, field, value):
        return self.translations.get(element_id, {}).get(field, value) if value else value


def public_event(event, text):
    data = {"id": event.id, "type": event.type, "actor_id": event.actor_id, "delay_ms": event.delay_ms,
            "body": text(event.id, "body", event.body)}
    if event.subject:
        data["subject"] = text(event.id, "subject", event.subject)
    if event.from_address:
        data["from_address"] = event.from_address
    if event.attachments:
        data["attachments"] = [{"id": item.id, "name": text(item.id, "name", item.name)} for item in event.attachments]
    if event.links:
        data["links"] = [{"id": item.id, "label": text(item.id, "label", item.label), "url": item.url} for item in event.links]
    return data


def public_intro(simulation, translations=None):
    """What the learner sees before the first step: engine, briefing and the cast."""
    text = Text(translations)
    return {"type": "simulation", "engine": simulation.engine,
            "context": {"title": text(SIM_ID, "context_title", simulation.context.title),
                        "body": text(SIM_ID, "context_body", simulation.context.body)},
            "actors": [{"id": actor.id, "name": text(actor.id, "name", actor.name),
                        "role": text(actor.id, "role", actor.role), "avatar_seed": actor.avatar_seed}
                       for actor in simulation.actors]}


def public_node(node, text):
    """The current step without any grading data: no points, verdicts or next nodes."""
    if node.kind == "end":
        return {"id": node.id, "kind": "end", "outcome": node.outcome, "title": text(node.id, "title", node.title),
                "body": text(node.id, "body", node.body)}
    return {"id": node.id, "kind": "step", "title": text(node.id, "title", node.title),
            "events": [public_event(event, text) for event in node.events],
            "actions": [{"id": action.id, "label": text(action.id, "label", action.label), "kind": action.kind,
                         **({"target": action.target} if action.target else {})} for action in node.actions]}


def public_decision(node, action, text):
    """One played decision, revealed once taken: the step's events (already seen, so a chat can show the
    whole conversation again), the action, its verdict and its consequence."""
    return {"node_id": node.id, "node_title": text(node.id, "title", node.title),
            "events": [public_event(event, text) for event in node.events], "action_id": action.id,
            "label": text(action.id, "label", action.label), "verdict": action.verdict, "critical": action.critical,
            "consequence": {"body": text(action.id, "consequence_body", action.consequence.body),
                            "events": [public_event(event, text) for event in action.consequence.events]}}


def public_state(graph, path, translations=None, result=None):
    """Learner view of a run: decisions so far, current node and, when finished, the debrief."""
    text = Text(translations)
    played, current = graph.replay(path)
    decisions = [public_decision(node, action, text) for node, action in played]
    state = {"decisions": decisions, "node": public_node(current, text), "finished": current.kind == "end",
             "remaining": graph.shortest(current.id)}
    if current.kind == "end":
        debrief = graph.simulation.debrief
        # The best option of every step the learner went through, so the debrief can show what to do.
        for item, (node, _) in zip(decisions, played):
            best = max(node.actions, key=lambda action: (action.verdict == "good", action.points))
            item["best_label"] = text(best.id, "label", best.label)
        state["debrief"] = {"title": text(SIM_ID, "debrief_title", debrief.title),
                            "body": text(SIM_ID, "debrief_body", debrief.body),
                            "takeaways": [text(item.id, "text", item.text) for item in debrief.takeaways]}
        if result is not None:
            state["result"] = result
    return state


def translation_targets(module_id, simulation):
    """Every translatable French text as (scope, scope_id, block_id, field, value), for the translation
    dashboard, AI generation and outdated detection (api/platform.py)."""
    targets = []

    def add(element_id, field, value):
        if value:
            targets.append(("block", module_id, element_id, field, value))

    add(SIM_ID, "context_title", simulation.context.title)
    add(SIM_ID, "context_body", simulation.context.body)
    add(SIM_ID, "debrief_title", simulation.debrief.title)
    add(SIM_ID, "debrief_body", simulation.debrief.body)
    for item in simulation.debrief.takeaways:
        add(item.id, "text", item.text)
    for actor in simulation.actors:
        add(actor.id, "name", actor.name)
        add(actor.id, "role", actor.role)
    for node in simulation.nodes:
        add(node.id, "title", node.title)
        add(node.id, "body", node.body)
        for action in node.actions:
            add(action.id, "label", action.label)
            add(action.id, "consequence_body", action.consequence.body)
        for event in all_events(node):
            add(event.id, "body", event.body)
            add(event.id, "subject", event.subject)
            for item in event.attachments:
                add(item.id, "name", item.name)
            for item in event.links:
                add(item.id, "label", item.label)
    return targets


# AI generation (api/integrations.py). Providers' strict structured output wants every property required and no
# defaults, so the model answers in this flat shape ("" / "none" for absent values) and `from_generated` turns it
# into authoring content, then the regular validation (graph, ids, hotspots) decides whether it is usable.
GENERATED_ENGINES = ("chat_simulation", "phishing_email", "sms_simulation", "fake_login", "branching_scenario")
CATEGORIES = ("phishing", "passwords", "social_engineering", "rgpd", "ransomware", "malware", "network", "ai_security", "other")


def _object(properties):
    return {"type": "object", "properties": properties, "required": list(properties), "additionalProperties": False}


def _text():
    return {"type": "string"}


def _list(item):
    return {"type": "array", "items": item}


def generation_schema():
    event = _object({"id": _text(), "type": {"type": "string", "enum": ["message", "email", "sms", "notification", "login", "alert", "narration"]},
                     "actor_id": _text(), "body": _text(), "subject": _text(), "from_address": _text(),
                     "links": _list(_object({"id": _text(), "label": _text(), "url": _text()})),
                     "attachments": _list(_object({"id": _text(), "name": _text()}))})
    action = _object({"id": _text(), "label": _text(), "kind": {"type": "string", "enum": ["choice", "hotspot"]}, "target": _text(),
                      "points": {"type": "integer"}, "verdict": {"type": "string", "enum": ["good", "risky", "bad"]},
                      "critical": {"type": "boolean"}, "consequence": _object({"body": _text(), "events": _list(event)}),
                      "next_node_id": _text()})
    node = _object({"id": _text(), "kind": {"type": "string", "enum": ["step", "end"]}, "title": _text(), "body": _text(),
                    "outcome": {"type": "string", "enum": ["success", "failure", "none"]}, "events": _list(event), "actions": _list(action)})
    return _object({
        "title": _text(), "description": _text(), "category": {"type": "string", "enum": list(CATEGORIES)},
        "level": {"type": "integer", "enum": [1, 2, 3]}, "module_title": _text(),
        "simulation": _object({
            "engine": {"type": "string", "enum": list(GENERATED_ENGINES)},
            "context": _object({"title": _text(), "body": _text()}),
            "actors": _list(_object({"id": _text(), "name": _text(), "role": _text()})),
            "start_node_id": _text(), "nodes": _list(node),
            "debrief": _object({"title": _text(), "body": _text(), "takeaways": _list(_object({"id": _text(), "text": _text()}))}),
        }),
    })


def _event(raw):
    event = {"id": raw["id"], "type": raw["type"], "body": raw["body"]}
    if raw.get("actor_id"):
        event["actor_id"] = raw["actor_id"]
    for key in ("subject", "from_address"):
        if raw.get(key):
            event[key] = raw[key]
    for key in ("links", "attachments"):
        if raw.get(key):
            event[key] = raw[key]
    return event


def from_generated(data):
    """A generated answer as an importable simulation course (still a draft): validated like hand-written
    content, so a broken graph raises ValueError with the reason."""
    raw = data["simulation"]
    if raw["engine"] not in GENERATED_ENGINES:
        raise ValueError("Unsupported engine")
    nodes = []
    for node in raw["nodes"]:
        if node["kind"] == "end":
            nodes.append({"id": node["id"], "kind": "end", "title": node["title"], "body": node["body"],
                          "outcome": node["outcome"] if node["outcome"] in ("success", "failure") else "failure"})
            continue
        actions = []
        for action in node["actions"]:
            item = {"id": action["id"], "label": action["label"], "kind": action["kind"], "points": max(-100, min(100, action["points"])),
                    "verdict": action["verdict"], "critical": action["critical"], "next_node_id": action["next_node_id"],
                    "consequence": {"body": action["consequence"]["body"], "events": [_event(e) for e in action["consequence"]["events"]]}}
            if action["kind"] == "hotspot" and raw["engine"] in SCENE_EVENTS:
                item["target"] = action["target"]
            else:  # scene elements only exist in the email and SMS engines: anywhere else it is a plain choice
                item["kind"] = "choice"
            actions.append(item)
        nodes.append({"id": node["id"], "kind": "step", "title": node["title"], "events": [_event(e) for e in node["events"]], "actions": actions})
    content = {"type": "simulation", "schema_version": 1, "engine": raw["engine"], "context": raw["context"],
               "actors": [{"id": actor["id"], "name": actor["name"], "role": actor["role"], "avatar_seed": index * 3 + 1}
                          for index, actor in enumerate(raw["actors"])],
               "start_node_id": raw["start_node_id"], "nodes": nodes, "debrief": raw["debrief"]}
    errors = quality_errors(load(content))  # load raises ValueError (pydantic ValidationError) with the first problems found
    if errors:
        raise ValueError("; ".join(f"{issue['element']}: {issue['message']}" for issue in errors))
    return {"title": data["title"], "description": data["description"], "category": data["category"] if data["category"] in CATEGORIES else "other",
            "level": data["level"] if data["level"] in (1, 2, 3) else 1, "kind": "simulation",
            "modules": [{"title": data["module_title"] or data["title"], "content_type": "simulation", "content": content}]}
