"""Validate native content and expose only public fields.

`learning_blocks` content is single-source-of-truth French plus a separate `Translation` table for
every other language (see api/learning_schema.py's module docstring and models/translation.py).
The other content types below (`article`/`video`/`pdf`/`phishing_sim`/`interactive_slides`) are
older, pre-native-block formats kept exactly as their existing bilingual `_fr`/`_en` pair — they
are out of scope for the translations table; `localized()` still serves them unchanged.
"""
import hashlib
import json
from typing import Literal

from utils.interactive_content import (
    deserialize_phishing, deserialize_slides, parse_body_markup,
)

SUPPORTED_TYPES = {"phishing_sim", "interactive_slides", "learning_blocks", "article", "video", "pdf", "simulation"}

# Languages course content can be displayed in; the canonical list lives in api/languages.py.
# "fr" is the source language (api/learning_schema.py's SOURCE_LANG); every other code can have
# `Translation` rows, and extending the list never requires a schema or React change.
from api.languages import CONTENT_LANGUAGES as SUPPORTED_LANGUAGES, ContentLangCode as LangCode  # noqa: E402


def localized(fr, en, lang):
    return (en or fr or "") if lang == "en" else (fr or en or "")


def module_title(module, lang, translations=None):
    """The module's own title, translated.

    `translations` is the nested dict threaded through `parse_content()`:
    `{"module": {field: value}, "blocks": {block_id: {...}}, "questions": {question_id: {...}}}`
    (built by a DB-querying loader in api/platform.py). Pass None/{} to always get the French title.
    """
    if lang == "fr" or not translations:
        return module.title
    return translations.get("module", {}).get("title", module.title)


def _parse_original_content(module, lang="fr"):
    """Return public content, private marking key, and number of positions."""
    if module.content_type not in SUPPORTED_TYPES:
        raise ValueError("Unsupported native module type")
    if not module.article_fr or len(module.article_fr) > 1_000_000:
        raise ValueError("Missing or oversized native content")
    raw = json.loads(module.article_fr)
    if not isinstance(raw, dict) or raw.get("type") != module.content_type:
        raise ValueError("Content type does not match the module")
    marking = {}
    if module.content_type == "interactive_slides":
        for slide in raw.get("slides", []):
            question = slide.get("question") if isinstance(slide, dict) else None
            if question and type(question.get("correct_index")) is not int:
                raise ValueError("Answer index must be an integer")
        content = deserialize_slides(module.article_fr)
        if not content.slides or len(content.slides) > 100:
            raise ValueError("A module requires between 1 and 100 slides")
        slides = []
        for index, slide in enumerate(content.slides):
            question = None
            if slide.question:
                q = slide.question
                if (len(q.choices_fr) < 2 or len(q.choices_fr) > 20
                        or (q.choices_en and len(q.choices_fr) != len(q.choices_en))
                        or not 0 <= q.correct_index < len(q.choices_fr)
                        or not all(isinstance(v, str) and v.strip() for v in q.choices_fr + q.choices_en)):
                    raise ValueError("Invalid bilingual choices or answer index")
                qid = f"slide:{index}"
                question = {"id": qid, "text": localized(q.text_fr, q.text_en, lang),
                            "choices": (q.choices_en or q.choices_fr) if lang == "en" else q.choices_fr}
                marking[qid] = {"expected": q.correct_index,
                                "choices": len(q.choices_fr),
                                "explanation": localized(q.explanation_fr, q.explanation_en, lang)}
            slides.append({"id": f"slide:{index}",
                           "title": localized(slide.title_fr, slide.title_en, lang),
                           "body": localized(slide.body_fr, slide.body_en, lang),
                           "question": question})
        if not marking:
            raise ValueError("Interactive slides require at least one question")
        return {"slides": slides}, marking, len(slides)

    content = deserialize_phishing(module.article_fr)
    fields = {}
    for zone in ("from", "subject"):
        text_fr = getattr(content, f"email_{zone}_fr")
        text_en = getattr(content, f"email_{zone}_en")
        interactive = getattr(content, f"{zone}_is_element")
        fields[zone] = {"id": zone, "text": localized(text_fr, text_en, lang),
                        "interactive": interactive}
        if interactive:
            marking[zone] = {"expected": getattr(content, f"{zone}_is_suspicious"),
                             "explanation": localized(getattr(content, f"{zone}_explanation_fr"),
                                                      getattr(content, f"{zone}_explanation_en"), lang)}
    fr_segments = parse_body_markup(content.body_markup_fr)
    en_segments = parse_body_markup(content.body_markup_en or content.body_markup_fr)
    fr_interactive = [s for s in fr_segments if s["is_interactive"]]
    en_interactive = [s for s in en_segments if s["is_interactive"]]
    if ([s["is_suspicious"] for s in fr_interactive]
            != [s["is_suspicious"] for s in en_interactive]):
        raise ValueError("Bilingual phishing interactions do not match")
    segments = en_segments if lang == "en" else fr_segments
    public_segments = []
    interaction_index = 0
    for index, segment in enumerate(segments):
        sid = f"body:{interaction_index}" if segment["is_interactive"] else f"text:{index}"
        if not segment["is_interactive"] and ("[[" in segment["text"] or "]]" in segment["text"]):
            raise ValueError("Malformed phishing body markup")
        public_segments.append({"id": sid, "text": segment["text"],
                                "interactive": segment["is_interactive"],
                                "is_break": segment["is_break"]})
        if segment["is_interactive"]:
            marking[sid] = {"expected": segment["is_suspicious"],
                            "explanation": segment["explanation"]}
            interaction_index += 1
    if not marking:
        raise ValueError("Phishing content requires at least one interaction")
    if not any(item["expected"] for item in marking.values()):
        raise ValueError("Phishing content requires at least one suspicious element")
    return {**fields, "segments": public_segments}, marking, 1



def content_version(module, questions=None):
    """A hash used only to invalidate learner progress when the content actually changes.

    Deliberately kept lang-INDEPENDENT (hashes only the canonical/French + structural fields,
    never a `translations` row) — see api/learning_schema.py's module docstring and the plan's
    "content_version() : ne PAS le rendre dépendant de la langue" section. NativeProgress/
    NativeAttempt have no `lang` column, so a lang-aware version would wipe learner progress every
    time a request's `?lang=` toggles. Editing a translation alone never changes this hash; editing
    the French source does, exactly as before.
    """
    data = [getattr(module, key, None) for key in (
        "content_type", "article_fr", "article_en", "title",
        "content_url_fr", "content_url_en")]
    questions = questions if questions is not None else module.__dict__.get("_native_quiz_questions", [])
    if module.content_type in {"phishing_sim", "interactive_slides"} and not questions:
        data = [module.content_type, module.article_fr, module.title]
        return hashlib.sha256(json.dumps(data, ensure_ascii=False).encode()).hexdigest()[:24]
    data.append([[getattr(question, key, None) for key in (
        "id", "question_text", "question_type",
        "choices", "correct_answer", "explanation_text", "score")] for question in questions])
    return hashlib.sha256(json.dumps(data, ensure_ascii=False).encode()).hexdigest()[:24]


def _plain_article(value):
    from html.parser import HTMLParser

    class Reader(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.parts, self.hidden = [], 0

        def handle_starttag(self, tag, attrs):
            if tag in {"script", "style", "iframe", "object"}:
                self.hidden += 1
            elif not self.hidden and tag in {"p", "br", "li", "div", "h1", "h2", "h3", "h4"}:
                self.parts.append("\n")

        def handle_endtag(self, tag):
            if tag in {"script", "style", "iframe", "object"}:
                self.hidden = max(0, self.hidden - 1)
            elif not self.hidden and tag in {"p", "li", "div", "h1", "h2", "h3", "h4"}:
                self.parts.append("\n")

        def handle_data(self, data):
            if not self.hidden:
                self.parts.append(data)

    reader = Reader()
    reader.feed(value or "")
    return "".join(reader.parts).strip()


def _legacy_content(module, lang, translations=None):
    from api.learning_schema import safe_media_url
    kind = {"article": "text", "video": "video", "pdf": "pdf"}[module.content_type]
    body = _plain_article(localized(module.article_fr, module.article_en, lang))
    block = {"id": "legacy-content", "kind": kind, "title": module_title(module, lang, translations),
             "body": body, "ack_id": "ack:legacy-content"}
    if kind in {"video", "pdf"}:
        block["url"] = safe_media_url(localized(module.content_url_fr, module.content_url_en, lang))
        if kind == "video":
            block["transcript"] = body
    elif not body:
        raise ValueError("The article is empty")
    return {"schema_version": 1, "blocks": [block]}, {
        "ack:legacy-content": {"kind": "ack", "expected": True, "explanation": ""}
    }, 1


def append_legacy_quiz(public, marking, questions, lang="fr", translations=None):
    """Append private DB quiz rows to block-based legacy content."""
    if not questions:
        return public, marking, len(public.get("blocks", [])) or 1
    if "blocks" not in public:
        raise ValueError("Attached quizzes require block-based content")
    by_question = (translations or {}).get("questions", {}) if lang != "fr" else {}
    blocks, rules = list(public["blocks"]), dict(marking)
    for question in questions:
        kind = question.question_type
        if kind not in {"mcq_single", "mcq_multiple", "true_false", "scenario"}:
            raise ValueError("Unsupported legacy quiz type")
        qid = f"quiz:{question.id}"
        qfields = by_question.get(question.id, {})
        raw = question.correct_answer
        if kind == "true_false":
            if str(raw).lower() not in {"true", "false"}:
                raise ValueError("Invalid legacy true/false answer")
            expected = str(raw).lower() == "true"
            choices = []
        else:
            expected = json.loads(raw)
            from api.learning_schema import translated_choices
            source = translated_choices(qfields.get("choices"), list(question.choices or []))
            choices = [str(item.get("text", item.get("label", ""))) if isinstance(item, dict) else str(item)
                       for item in (source or [])]
            if not 2 <= len(choices) <= 20 or any(not item.strip() for item in choices):
                raise ValueError("Invalid legacy choices")
        rule = {"kind": kind, "expected": expected, "choices": len(choices),
                "explanation": qfields.get("explanation_text", question.explanation_text or ""),
                "weight": question.score}
        validate_answers({qid: expected}, {qid: rule}, complete=True)
        prompt = qfields.get("question_text", question.question_text)
        block = {"id": qid, "kind": kind, "title": "Question", "body": prompt,
                 "question": {"id": qid, "type": kind, "text": prompt}}
        if choices:
            block["question"]["choices"] = choices
        blocks.append(block)
        rules[qid] = rule
    return {**public, "blocks": blocks}, rules, len(blocks)


def parse_content(module, lang="fr", translations=None):
    """`translations` (optional): the dict loaded by api/platform.py's per-module translation
    loader for this module and `lang` — `{"module": {...}, "blocks": {block_id: {...}},
    "questions": {question_id: {...}}}`. Omit it (or pass lang="fr") to always render canonical
    French; this function never queries the DB itself (see this module's docstring)."""
    if module.content_type == "simulation":
        # The briefing only: the current step depends on the learner's path (see api/simulation.py).
        from api import simulation
        if not module.article_fr or len(module.article_fr) > 1_000_000:
            raise ValueError("Missing or oversized native content")
        content = simulation.load(module.article_fr)
        simulation.check_playable(content)
        return simulation.public_intro(content, (translations or {}).get("blocks") if lang != "fr" else None), {}, \
            simulation.Graph(content).longest()
    if module.content_type == "learning_blocks":
        from api.learning_schema import public_learning_content
        public, marking, count = public_learning_content(
            module.article_fr, lang, (translations or {}).get("blocks"))
    elif module.content_type in {"article", "video", "pdf"}:
        public, marking, count = _legacy_content(module, lang, translations)
    else:
        return _parse_original_content(module, lang)
    attached = module.__dict__.get("_native_quiz_questions", [])
    return append_legacy_quiz(public, marking, attached, lang, translations) if attached else (public, marking, count)


def validate_answers(answers, marking, complete=False):
    if not isinstance(answers, dict) or set(answers) - set(marking):
        raise ValueError("Unknown answer identifier")
    if complete and set(answers) != set(marking):
        raise ValueError("Every question and content block requires an answer")
    for qid, answer in answers.items():
        rule = marking[qid]
        expected = rule["expected"]
        if rule.get("kind") == "ack":
            if type(answer) is not bool or (complete and answer is not True):
                raise ValueError("Confirm each informational block before completing")
        elif isinstance(expected, list):
            if (not isinstance(answer, list) or (complete and not answer)
                    or any(type(value) is not int or not 0 <= value < rule["choices"] for value in answer)
                    or len(set(answer)) != len(answer)):
                raise ValueError("Multiple choices require unique valid integer indices")
        elif type(expected) is bool:
            if type(answer) is not bool:
                raise ValueError("This answer must be a boolean")
        elif type(answer) is not int or not 0 <= answer < rule["choices"]:
            raise ValueError("Answer index out of range")


def grade(answers, marking, threshold):
    validate_answers(answers, marking, complete=True)
    feedback, maximum, raw = [], 0, 0
    for qid, rule in marking.items():
        if rule.get("kind") == "ack":
            continue
        expected, actual = rule["expected"], answers[qid]
        correct = sorted(actual) == sorted(expected) if isinstance(expected, list) else actual == expected
        weight = rule.get("weight", 1)
        maximum += weight
        raw += weight if correct else 0
        feedback.append({"id": qid, "correct": correct, "expected": expected,
                         "explanation": rule["explanation"]})
    score = round(raw / maximum * 100, 2) if maximum else 100.0
    return {"score": score, "raw_score": raw, "max_score": maximum,
            "passed": score >= threshold, "threshold": threshold, "feedback": feedback}


