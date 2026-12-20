"""Versioned authoring schema and public projection for native learning blocks.

French is the canonical/source language: every text field on `LearningBlock`/`Panel`/`Card` holds
ONE (French) value. Any other language is never a sibling column/field here — it lives in the
`Translation` table (see models/translation.py) and is merged in by `public_learning_content()`'s
`translations` parameter, with a fallback to the French value whenever a translation is missing.
Adding a 31st language never changes this schema.
"""
from __future__ import annotations

import json
import re
from typing import Literal
from urllib.parse import unquote, urlsplit
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, model_serializer, model_validator

SOURCE_LANG = "fr"
QUESTION_KINDS = {"mcq_single", "mcq_multiple", "true_false", "scenario"}
GRADED_CHOICE_KINDS = {"mcq_single", "mcq_multiple", "true_false"}  # scenario grades via `steps`, not these fields
PANEL_KINDS = {"accordion", "tabs", "carousel"}
KINDS = QUESTION_KINDS | PANEL_KINDS | {"text", "video", "pdf", "flashcards"}


def safe_media_url(value: str) -> str:
    """Allow same-origin absolute paths or HTTPS, never executable URLs."""
    if not value or value != value.strip() or any(ord(c) < 32 for c in value):
        raise ValueError("A media URL is required")
    decoded = value
    for _ in range(3):
        decoded = unquote(decoded)
    if "\\" in decoded or any(part == ".." for part in decoded.split("/")):
        raise ValueError("Invalid media path")
    parts = urlsplit(value)
    if value.startswith("/") and not decoded.startswith("//"):
        if parts.scheme or parts.netloc:
            raise ValueError("Invalid same-origin media path")
        return value
    if parts.scheme != "https" or not parts.hostname or parts.username or parts.password:
        raise ValueError("Media must use a same-origin path or HTTPS")
    return value


class Card(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    front: str = Field(min_length=1, max_length=2000)
    back: str = Field(min_length=1, max_length=8000)

    @model_validator(mode="after")
    def nonempty(self):
        if not self.front.strip() or not self.back.strip():
            raise ValueError("Flashcard text is required")
        return self


class Panel(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    title: str = Field(min_length=1, max_length=255)
    body: str = Field(min_length=1, max_length=12000)

    @model_validator(mode="after")
    def nonempty(self):
        if not self.title.strip() or not self.body.strip():
            raise ValueError("Panel titles and bodies are required")
        return self


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    label: str = Field(min_length=1, max_length=4000)
    is_correct: bool = False
    consequence_body: str = Field(default="", max_length=12000)
    # Forward-compatibility only: a future multi-step scenario can chain decisions to another
    # step in the same block. Grading and the learner-facing runtime ignore this for now and
    # only ever play `steps[0]` — see ScenarioQuestion in frontend/src/Lesson.tsx.
    next_step_id: str | None = None


class Step(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    situation_body: str = Field(min_length=1, max_length=40000)
    decisions: list[Decision] = Field(min_length=2, max_length=20)
    debrief_body: str = Field(default="", max_length=12000)

    @model_validator(mode="after")
    def check(self):
        if len({decision.id for decision in self.decisions}) != len(self.decisions):
            raise ValueError("Every decision within a step must have a unique stable ID")
        if sum(decision.is_correct for decision in self.decisions) != 1:
            raise ValueError("A step requires exactly one correct decision")
        return self


class LearningBlock(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    kind: Literal["text", "video", "pdf", "mcq_single", "mcq_multiple", "true_false", "scenario", "flashcards", "accordion", "tabs", "carousel"]
    title: str = Field(min_length=1, max_length=255)
    body: str = Field(default="", max_length=40000)
    url: str = Field(default="", max_length=2000)
    transcript: str = Field(default="", max_length=40000)
    choices: list[str] = Field(default_factory=list, max_length=20)
    correct_answer: StrictInt | StrictBool | list[StrictInt] | None = None
    explanation: str = Field(default="", max_length=12000)
    cards: list[Card] = Field(default_factory=list, max_length=30)
    items: list[Panel] = Field(default_factory=list, max_length=20)
    # Only populated for kind == "scenario" — see Step/Decision above.
    steps: list[Step] = Field(default_factory=list, max_length=20)

    @model_serializer(mode="wrap")
    def serialize_optional_items(self, handler):
        values = handler(self)
        # Older authoring documents retain their previous serialized shape: don't emit empty
        # containers that don't apply to this block's kind.
        if self.kind not in PANEL_KINDS and not self.items:
            values.pop("items", None)
        if self.kind != "scenario" and not self.steps:
            values.pop("steps", None)
        return values

    @model_validator(mode="after")
    def check_kind(self):
        if not self.title.strip():
            raise ValueError("A block title is required")
        if self.kind in ({"text", "pdf"} | GRADED_CHOICE_KINDS) and not self.body.strip():
            raise ValueError("A block body is required")
        if self.kind in {"video", "pdf"}:
            safe_media_url(self.url)
        if self.kind == "video" and not self.transcript.strip():
            raise ValueError("Videos require a transcript")
        if self.kind == "flashcards" and not self.cards:
            raise ValueError("Provide at least one flashcard")
        if self.kind in PANEL_KINDS:
            minimum = 1 if self.kind == "accordion" else 2
            if len(self.items) < minimum:
                raise ValueError(f"Provide at least {minimum} panels for {self.kind}")
        if len({panel.id for panel in self.items}) != len(self.items):
            raise ValueError("Every panel within a block must have a unique stable ID")
        if self.kind == "scenario":
            if not self.steps:
                raise ValueError("Provide at least one step for a scenario")
            if len({step.id for step in self.steps}) != len(self.steps):
                raise ValueError("Every step within a scenario must have a unique stable ID")
            valid_steps = {step.id for step in self.steps}
            for step in self.steps:
                for decision in step.decisions:
                    if decision.next_step_id is not None and decision.next_step_id not in valid_steps:
                        raise ValueError("A decision's next step must refer to a step in the same scenario")
            if self.correct_answer is not None or self.choices or self.body.strip() or self.explanation.strip():
                raise ValueError("A scenario stores its content in steps, not body/choices/correct_answer/explanation")
        elif self.kind in QUESTION_KINDS:
            if not self.explanation.strip():
                raise ValueError("Questions require feedback")
            if self.kind == "true_false":
                if type(self.correct_answer) is not bool or self.choices:
                    raise ValueError("True/false requires a boolean answer and no choices")
            else:
                if not 2 <= len(self.choices) <= 20 or any(not choice.strip() or len(choice) > 4000 for choice in self.choices):
                    raise ValueError("Provide 2 to 20 nonempty choices")
                if self.kind == "mcq_multiple":
                    answer = self.correct_answer
                    if (not isinstance(answer, list) or not answer
                            or len(set(answer)) != len(answer)
                            or any(type(index) is not int or not 0 <= index < len(self.choices) for index in answer)):
                        raise ValueError("Multiple choice requires unique valid answer indices")
                elif type(self.correct_answer) is not int or not 0 <= self.correct_answer < len(self.choices):
                    raise ValueError("Single choice requires a valid integer answer index")
        elif self.correct_answer is not None:
            raise ValueError("Informational blocks cannot contain a marking answer")
        return self


class LearningContent(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    type: Literal["learning_blocks"]
    schema_version: Literal[2]
    blocks: list[LearningBlock] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def unique_ids(self):
        if len({block.id for block in self.blocks}) != len(self.blocks):
            raise ValueError("Every block must have a unique stable ID")
        return self


def validate_learning_content(raw: str | dict) -> dict:
    if isinstance(raw, str):
        if len(raw) > 1_000_000:
            raise ValueError("Learning content exceeds the size limit")
        raw = json.loads(raw)
    if not isinstance(raw, dict) or type(raw.get("schema_version")) is not int:
        raise ValueError("An integer schema_version is required")
    if len(json.dumps(raw, ensure_ascii=False)) > 1_000_000:
        raise ValueError("Learning content exceeds the size limit")
    return LearningContent.model_validate(raw).model_dump()


def translated_choices(value: str | None, canonical: list[str]) -> list[str]:
    """Decode a stored "choices" translation, falling back to the canonical French list unless it is
    a JSON list of non-empty strings of exactly the same length (answer indices must stay aligned).
    A malformed translation must never make a module unrenderable in that language."""
    if value is None:
        return canonical
    try:
        decoded = json.loads(value)
    except ValueError:
        return canonical
    if (not isinstance(decoded, list) or len(decoded) != len(canonical)
            or not all(isinstance(item, str) and item.strip() for item in decoded)):
        return canonical
    return decoded


def public_learning_content(raw: str | dict, lang: str = SOURCE_LANG, translations: dict[str, dict[str, str]] | None = None):
    """Return safe public blocks, a private key, and the position count.

    `translations` maps block_id -> field -> already-resolved value for `lang` (see
    api/content.py's translation loader); course/module-level callers pass block_id="". Any field
    missing from `translations` (including when `lang == SOURCE_LANG`, which never has rows)
    falls back to the canonical French value — a translation is never required to render.
    """
    translations = translations or {}
    content = validate_learning_content(raw)
    blocks, marking = [], {}
    for item in content["blocks"]:
        fields = translations.get(item["id"], {}) if lang != SOURCE_LANG else {}

        def loc(key, _fields=fields, _item=item):
            return _fields.get(key, _item[key])

        block = {"id": item["id"], "kind": item["kind"], "title": loc("title"), "body": loc("body")}
        if item["kind"] in {"video", "pdf"}:
            block["url"] = item["url"]  # a media asset, never translated — see models/course.py's note
            if item["kind"] == "video":
                block["transcript"] = loc("transcript")
        if item["kind"] == "flashcards":
            block["cards"] = [{"front": fields.get(f"cards.{card['id']}.front", card["front"]),
                               "back": fields.get(f"cards.{card['id']}.back", card["back"])} for card in item["cards"]]
        if item["kind"] in PANEL_KINDS:
            block["items"] = [{"id": panel["id"], "title": fields.get(f"items.{panel['id']}.title", panel["title"]),
                               "body": fields.get(f"items.{panel['id']}.body", panel["body"])} for panel in item["items"]]
        if item["kind"] == "scenario":
            step = item["steps"][0]
            text = fields.get("situation_body", step["situation_body"])
            choices = translated_choices(fields.get("choices"), [decision["label"] for decision in step["decisions"]])
            block["question"] = {"id": item["id"], "type": "scenario", "text": text, "choices": choices}
            correct_index = next(index for index, decision in enumerate(step["decisions"]) if decision["is_correct"])
            explanation = fields.get("debrief_body", step["debrief_body"])
            marking[item["id"]] = {"kind": "scenario", "expected": correct_index,
                                   "explanation": explanation, "choices": len(step["decisions"])}
        elif item["kind"] in QUESTION_KINDS:
            block["question"] = {"id": item["id"], "type": item["kind"], "text": loc("body")}
            if item["kind"] != "true_false":
                block["question"]["choices"] = translated_choices(fields.get("choices"), item["choices"])
            marking[item["id"]] = {
                "kind": item["kind"], "expected": item["correct_answer"],
                "explanation": loc("explanation"), "choices": len(item["choices"]),
            }
        if item["kind"] not in QUESTION_KINDS:
            block["ack_id"] = "ack:" + item["id"]
            marking[block["ack_id"]] = {"kind": "ack", "expected": True, "explanation": ""}
        blocks.append(block)
    return {"schema_version": 1, "blocks": blocks}, marking, len(blocks)


def convert_legacy_block(old: dict, index: int = 0) -> tuple[dict, dict[str, str]]:
    """Convert one pre-i18n-migration block dict (schema_version 1: every text field had a `_fr`
    and a matching `_en` sibling, no `Card.id`, scenario stored flat body/choices/correct_answer/
    explanation) into (new_canonical_block, english_by_field) — `english_by_field` uses exactly the
    field-naming scheme models/translation.py's Translation.field documents (`"title"`,
    `"cards.<id>.front"`, `"situation_body"`, ...), so its output can be written straight into
    Translation rows with status="reviewed" (this is pre-existing human-authored English, never
    "generated"). Shared by scripts/migrate-add-translations.py (live DB rows) and api/cli.py's
    bundled-catalog seeding, so the two conversions can never drift apart.
    """
    block_id = old["id"]
    new = {"id": block_id, "kind": old["kind"], "title": old.get("title_fr", old.get("title", ""))}
    english: dict[str, str] = {}
    if old.get("title_en") and old["title_en"] != new["title"]:
        english["title"] = old["title_en"]

    if old["kind"] == "scenario":
        choices_fr, choices_en = old.get("choices_fr", []), old.get("choices_en", [])
        correct = old.get("correct_answer")
        decisions = [{"id": f"{block_id}-d{i}", "label": label, "is_correct": i == correct, "consequence_body": ""}
                     for i, label in enumerate(choices_fr)]
        new["steps"] = [{"id": f"{block_id}-step-0", "situation_body": old.get("body_fr", ""),
                         "decisions": decisions, "debrief_body": old.get("explanation_fr", "")}]
        if old.get("body_en"):
            english["situation_body"] = old["body_en"]
        if old.get("explanation_en"):
            english["debrief_body"] = old["explanation_en"]
        if choices_en and len(choices_en) == len(choices_fr):
            english["choices"] = json.dumps(choices_en, ensure_ascii=False)
        return new, english

    if "body_fr" in old or "body_en" in old:
        new["body"] = old.get("body_fr", "")
        if old.get("body_en") and old["body_en"] != new["body"]:
            english["body"] = old["body_en"]
    if "url_fr" in old:
        # A media asset, not translatable text — the current block schema holds one URL per block,
        # so a distinct per-language file (old url_fr/url_en pair) can't be preserved; url_fr wins,
        # matching Module.content_url_fr/en's "French is the canonical asset" precedent.
        new["url"] = old["url_fr"]
    elif "url" in old:
        new["url"] = old["url"]
    if "transcript_fr" in old or "transcript_en" in old:
        new["transcript"] = old.get("transcript_fr", "")
        if old.get("transcript_en") and old["transcript_en"] != new["transcript"]:
            english["transcript"] = old["transcript_en"]
    if "choices_fr" in old:
        new["choices"] = old["choices_fr"]
        if old.get("choices_en") and old["choices_en"] != old["choices_fr"]:
            english["choices"] = json.dumps(old["choices_en"], ensure_ascii=False)
    if "correct_answer" in old:
        new["correct_answer"] = old["correct_answer"]
    if "explanation_fr" in old or "explanation_en" in old:
        new["explanation"] = old.get("explanation_fr", "")
        if old.get("explanation_en") and old["explanation_en"] != new["explanation"]:
            english["explanation"] = old["explanation_en"]
    if "cards" in old:
        cards = []
        for i, card in enumerate(old["cards"]):
            card_id = card.get("id") or f"{block_id}-card-{i}"
            front, back = card.get("front_fr", ""), card.get("back_fr", "")
            cards.append({"id": card_id, "front": front, "back": back})
            if card.get("front_en") and card["front_en"] != front:
                english[f"cards.{card_id}.front"] = card["front_en"]
            if card.get("back_en") and card["back_en"] != back:
                english[f"cards.{card_id}.back"] = card["back_en"]
        new["cards"] = cards
    if "items" in old:
        items = []
        for item in old["items"]:
            item_id = item["id"]
            title, body = item.get("title_fr", ""), item.get("body_fr", "")
            items.append({"id": item_id, "title": title, "body": body})
            if item.get("title_en") and item["title_en"] != title:
                english[f"items.{item_id}.title"] = item["title_en"]
            if item.get("body_en") and item["body_en"] != body:
                english[f"items.{item_id}.body"] = item["body_en"]
        new["items"] = items
    return new, english
