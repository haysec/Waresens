"""Regression tests for authored native content; no database or Reflex runtime."""

import copy
import json
import unittest
from pathlib import Path

from utils.interactive_content import (
    deserialize_slides,
    interactive_slides_template,
    validate_interactive_content,
)


class InteractiveAuthoringTests(unittest.TestCase):
    def setUp(self):
        self.slides = json.loads(interactive_slides_template())
        example_path = Path(__file__).resolve().parents[1] / "content" / "native_examples.json"
        self.courses = json.loads(example_path.read_text(encoding="utf-8-sig"))["courses"]
        self.phishing = copy.deepcopy(self.courses[0]["modules"][0]["content"])

    def validate(self, content, lang="en"):
        return validate_interactive_content(json.dumps(content), content["type"], lang)

    def test_all_bilingual_examples_validate(self):
        from types import SimpleNamespace
        from api.content import parse_content, grade
        from api.learning_schema import convert_legacy_block

        self.assertEqual(len(self.courses), 5)
        self.assertEqual(sum(len(course["modules"]) for course in self.courses), 15)
        for course in self.courses:
            for item in course["modules"]:
                for lang in ("fr", "en"):
                    with self.subTest(category=course["category"], module=item["title_fr"], lang=lang):
                        if item["content_type"] == "learning_blocks":
                            # content/native_examples.json is still written in the pre-migration
                            # bilingual shape (schema_version 1, blocks with _fr/_en siblings) — see
                            # api/demo.py's module docstring. Convert it the same way seed_demo()
                            # does before parsing it, and feed
                            # the extracted English text through parse_content()'s translations dict
                            # instead of relying on a (now nonexistent) `_en` sibling.
                            new_blocks, block_translations = [], {}
                            for index, old_block in enumerate(item["content"]["blocks"]):
                                converted, english = convert_legacy_block(old_block, index)
                                new_blocks.append(converted)
                                if english:
                                    block_translations[converted["id"]] = english
                            content = {"type": "learning_blocks", "schema_version": 2, "blocks": new_blocks}
                            module = SimpleNamespace(content_type=item["content_type"],
                                                     article_fr=json.dumps(content))
                            translations = {"blocks": block_translations} if lang == "en" else None
                            public, marking, count = parse_content(module, lang, translations)
                        else:
                            module = SimpleNamespace(content_type=item["content_type"],
                                                     article_fr=json.dumps(item["content"]))
                            public, marking, count = parse_content(module, lang)
                        self.assertTrue(public)
                        self.assertGreaterEqual(count, 1)
                        answers = {key: rule["expected"] for key, rule in marking.items()}
                        self.assertTrue(grade(answers, marking, 70)["passed"])
                        if item["content_type"] in {"phishing_sim", "interactive_slides"}:
                            validated = validate_interactive_content(
                                json.dumps(item["content"]), item["content_type"], lang
                            )
                            self.assertEqual(validated.type, item["content_type"])

    def test_template_is_valid_and_roundtrips_without_losing_answers(self):
        content = self.validate(self.slides)
        reread = deserialize_slides(content.model_dump_json())
        self.assertEqual(reread.slides[0].question.correct_index, 1)
        self.assertEqual(reread.slides[0].question.choices_fr, content.slides[0].question.choices_fr)

    def test_empty_slides_and_missing_question_are_rejected(self):
        self.slides["slides"] = []
        with self.assertRaisesRegex(ValueError, "at least one slide"):
            self.validate(self.slides)
        self.slides = json.loads(interactive_slides_template())
        self.slides["slides"][0]["question"] = None
        with self.assertRaisesRegex(ValueError, "at least one question"):
            self.validate(self.slides)

    def test_out_of_range_and_non_integer_answers_are_rejected(self):
        for answer in (-1, 2, True, "1"):
            with self.subTest(answer=answer):
                self.slides["slides"][0]["question"]["correct_index"] = answer
                with self.assertRaises(ValueError):
                    self.validate(self.slides)

    def test_bilingual_choices_must_match_in_count_and_be_nonempty(self):
        self.slides["slides"][0]["question"]["choices_en"].append("An extra choice")
        with self.assertRaisesRegex(ValueError, "matching count"):
            self.validate(self.slides)
        self.slides["slides"][0]["question"]["choices_en"] = [" ", "A choice"]
        with self.assertRaisesRegex(ValueError, "nonempty choices"):
            self.validate(self.slides)

    def test_missing_translation_is_rejected(self):
        self.slides["slides"][0]["body_en"] = " "
        with self.assertRaisesRegex(ValueError, "title and body"):
            self.validate(self.slides)

    def test_malformed_and_mismatched_types_have_localized_errors(self):
        with self.assertRaisesRegex(ValueError, "JSON invalide"):
            validate_interactive_content("{", "interactive_slides")
        with self.assertRaisesRegex(ValueError, "Invalid JSON"):
            validate_interactive_content("{", "interactive_slides", "en")
        with self.assertRaisesRegex(ValueError, "type field"):
            validate_interactive_content(json.dumps(self.slides), "phishing_sim", "en")

    def test_phishing_requires_an_exercise(self):
        self.phishing.update(
            from_is_element=False, subject_is_element=False,
            body_markup_fr="Un email sans exercice.",
            body_markup_en="An email without an exercise.",
        )
        with self.assertRaisesRegex(ValueError, "at least one element"):
            self.validate(self.phishing)

    def test_phishing_rejects_malformed_markers(self):
        self.phishing["body_markup_fr"] = "Un [[lien|suspicious:Incomplet"
        with self.assertRaisesRegex(ValueError, "Incomplete markup"):
            self.validate(self.phishing)

    def test_phishing_languages_must_keep_same_exercise_structure(self):
        self.phishing["body_markup_en"] += " [[Extra|safe:Neutral.]]"
        with self.assertRaisesRegex(ValueError, "matching counts"):
            self.validate(self.phishing)

    def test_slide_limit_matches_api(self):
        from types import SimpleNamespace
        from api.content import parse_content

        self.slides["slides"] *= 100
        self.validate(self.slides)
        module = SimpleNamespace(content_type="interactive_slides", article_fr=json.dumps(self.slides))
        self.assertEqual(parse_content(module)[2], 100)
        self.slides["slides"].append(copy.deepcopy(self.slides["slides"][0]))
        with self.assertRaisesRegex(ValueError, "at most 100"):
            self.validate(self.slides)

    def test_choice_limit_matches_api(self):
        from types import SimpleNamespace
        from api.content import parse_content

        question = self.slides["slides"][0]["question"]
        question["choices_fr"] = [f"Choix {index}" for index in range(20)]
        question["choices_en"] = [f"Choice {index}" for index in range(20)]
        self.validate(self.slides)
        module = SimpleNamespace(content_type="interactive_slides", article_fr=json.dumps(self.slides))
        self.assertEqual(parse_content(module)[1]["slide:0"]["choices"], 20)
        question["choices_fr"].append("Un choix de trop")
        question["choices_en"].append("One choice too many")
        with self.assertRaisesRegex(ValueError, "2 to 20"):
            self.validate(self.slides)

    def test_phishing_requires_at_least_one_suspicious_element(self):
        self.phishing.update(from_is_suspicious=False, subject_is_suspicious=False)
        for locale in ("fr", "en"):
            self.phishing["body_markup_" + locale] = self.phishing["body_markup_" + locale].replace(
                "|suspicious:", "|safe:"
            )
        with self.assertRaisesRegex(ValueError, "at least one suspicious element"):
            self.validate(self.phishing)
        self.phishing["subject_is_suspicious"] = True
        self.validate(self.phishing)


    def test_legacy_deserializer_remains_permissive(self):
        self.assertEqual(deserialize_slides('{"type":"interactive_slides","slides":[]}').slides, [])


if __name__ == "__main__":
    unittest.main()



