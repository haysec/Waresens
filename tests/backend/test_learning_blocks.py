import copy
import json
from types import SimpleNamespace

import pytest

from api.content import content_version, grade, parse_content, validate_answers
from api.learning_schema import public_learning_content, safe_media_url, validate_learning_content


def block(kind="text", **changes):
    value = {"id": "intro", "kind": kind, "title": "Titre",
             "body": "Prenez le temps de vérifier."}
    value.update(changes)
    return value


def content(*blocks):
    return {"type": "learning_blocks", "schema_version": 2, "blocks": list(blocks or [block()])}


def module(kind="learning_blocks", data=None):
    return SimpleNamespace(content_type=kind, article_fr=json.dumps(data or content()), article_en="",
                           title="Module", content_url_fr="/media/a.mp4",
                           content_url_en="/media/b.mp4")


def multiple():
    return block("mcq_multiple", choices=["A", "B", "C"],
                 correct_answer=[0, 2], explanation="A et C.")


def test_public_projection_never_exposes_answer_or_explanation():
    public, marking, positions = public_learning_content(content(multiple()), "en")
    assert positions == 1
    assert "correct_answer" not in json.dumps(public)
    assert "explanation" not in json.dumps(public)
    assert public["blocks"][0]["question"]["choices"] == ["A", "B", "C"]
    assert marking["intro"]["expected"] == [0, 2]


def test_multiple_choice_is_order_independent_but_requires_exact_set():
    _, marking, _ = public_learning_content(content(multiple()))
    assert grade({"intro": [2, 0]}, marking, 70)["score"] == 100
    assert grade({"intro": [0]}, marking, 70)["score"] == 0
    assert grade({"intro": [0, 1, 2]}, marking, 70)["score"] == 0


@pytest.mark.parametrize("answer", [[True], [0, 0], [3], ["0"], 0, False])
def test_invalid_multiple_answers_rejected(answer):
    _, marking, _ = public_learning_content(content(multiple()))
    with pytest.raises(ValueError):
        validate_answers({"intro": answer}, marking, complete=True)


def test_ungraded_module_requires_explicit_confirmation():
    _, marking, _ = public_learning_content(content(block(), block(id="second")))
    for answers in ({}, {"ack:intro": True}, {"ack:intro": True, "ack:second": False}):
        with pytest.raises(ValueError):
            grade(answers, marking, 70)
    result = grade({"ack:intro": True, "ack:second": True}, marking, 70)
    assert result["passed"] is True
    assert result["max_score"] == 0
    assert result["feedback"] == []


def test_question_and_ack_are_both_required():
    _, marking, _ = public_learning_content(content(block(), multiple() | {"id": "quiz"}))
    with pytest.raises(ValueError):
        validate_answers({"quiz": [0, 2]}, marking, complete=True)
    assert grade({"ack:intro": True, "quiz": [0, 2]}, marking, 70)["max_score"] == 1


@pytest.mark.parametrize("url", ["javascript:alert(1)", "data:text/html,test", "//evil.example/x",
                                 "/%2f/evil.example", "/media/../secret", "/media/%252e%252e/secret",
                                 "https://user:pass@example.com/x", "http://example.com/x"])
def test_executable_or_ambiguous_media_urls_rejected(url):
    with pytest.raises(ValueError):
        safe_media_url(url)


def test_media_requires_transcript():
    video = block("video", url="/media/fr.mp4")
    with pytest.raises(ValueError):
        validate_learning_content(content(video))
    video.update(transcript="Texte.")
    assert validate_learning_content(content(video))["blocks"][0]["kind"] == "video"


@pytest.mark.parametrize("mutation", [
    lambda value: value.update(schema_version=True),
    lambda value: value.update(schema_version=1),
    lambda value: value.update(hidden="unexpected"),
    lambda value: value["blocks"].append(copy.deepcopy(value["blocks"][0])),
    lambda value: value["blocks"][0].update(title=" "),
    lambda value: value["blocks"][0].update(id="ack:spoof"),
])
def test_invalid_authoring_document_rejected(mutation):
    value = content()
    mutation(value)
    with pytest.raises(ValueError):
        validate_learning_content(value)


def test_true_false_does_not_accept_integer_or_string_coercion():
    base = block("true_false", correct_answer=True, explanation="Oui.")
    for wrong in (1, "true"):
        with pytest.raises(ValueError):
            validate_learning_content(content(base | {"correct_answer": wrong}))
    _, marking, _ = public_learning_content(content(base))
    with pytest.raises(ValueError):
        validate_answers({"intro": 1}, marking)
    assert grade({"intro": True}, marking, 70)["passed"]


def test_legacy_html_is_text_and_active_content_is_removed():
    legacy = module("article")
    legacy.article_fr = '<h1>Bonjour</h1><script>alert(1)</script><p>Conseil &amp; méthode.</p>'
    public, marking, _ = parse_content(legacy)
    body = public["blocks"][0]["body"]
    assert "Bonjour" in body and "Conseil & méthode." in body
    assert "alert" not in body and "<script" not in body
    assert "ack:legacy-content" in marking


def test_version_tracks_media_both_languages_and_attached_quiz():
    legacy = module("video")
    version = content_version(legacy)
    legacy.content_url_en = "/media/revised.mp4"
    assert version != content_version(legacy)
    legacy.__dict__["_native_quiz_questions"] = [SimpleNamespace(
        id=5, question_type="mcq_multiple", question_text="Qui ?",
        choices=["A", "B"], correct_answer="[0,1]",
        explanation_text="Les deux.", score=2)]
    before = content_version(legacy)
    public, marking, count = parse_content(legacy, "en")
    assert count == 2 and public["blocks"][1]["question"]["id"] == "quiz:5"
    result = grade({"ack:legacy-content": True, "quiz:5": [1, 0]}, marking, 70)
    assert result["raw_score"] == 2 and result["max_score"] == 2
    legacy.__dict__["_native_quiz_questions"][0].correct_answer = "[1]"
    assert before != content_version(legacy)


def test_five_courses_are_valid_in_both_languages_and_cover_all_formats():
    from pathlib import Path
    from api.learning_schema import convert_legacy_block
    root = Path(__file__).resolve().parents[2]
    examples = json.loads((root / "content/native_examples.json").read_text(encoding="utf-8-sig"))
    assert len(examples["courses"]) == 5
    kinds, total = set(), 0
    for course in examples["courses"]:
        assert len(course["modules"]) >= 3
        for item in course["modules"]:
            total += 1
            if item["content_type"] == "learning_blocks":
                # content/native_examples.json is still written in the pre-migration bilingual
                # shape (schema_version 1, blocks with _fr/_en siblings) — convert it the same way
                # seed_demo() does before parsing it.
                new_blocks, block_translations = [], {}
                for index, old_block in enumerate(item["content"]["blocks"]):
                    converted, english = convert_legacy_block(old_block, index)
                    new_blocks.append(converted)
                    if english:
                        block_translations[converted["id"]] = english
                record = module("learning_blocks", {"type": "learning_blocks", "schema_version": 2,
                                                     "blocks": new_blocks})
            else:
                record = module(item["content_type"], item["content"])
                block_translations = None
            for lang in ("fr", "en"):
                translations = {"blocks": block_translations} if (lang == "en" and block_translations) else None
                public, marking, count = parse_content(record, lang, translations)
                assert count >= 1 and marking
                assert grade({key: rule["expected"] for key, rule in marking.items()}, marking, 70)["passed"]
                kinds.update(block["kind"] for block in public.get("blocks", []))
                for block in public.get("blocks", []):
                    if block.get("url", "").startswith("/media/native/"):
                        assert (root / "content" / block["url"].lstrip("/")).is_file()
    assert total == 15
    assert {"text", "video", "pdf", "mcq_single", "mcq_multiple", "true_false", "scenario", "flashcards"} <= kinds

def test_existing_native_versions_remain_unchanged():
    import hashlib
    native = module("interactive_slides")
    original = [native.content_type, native.article_fr, native.title]
    expected = hashlib.sha256(json.dumps(original, ensure_ascii=False).encode()).hexdigest()[:24]
    assert content_version(native) == expected
