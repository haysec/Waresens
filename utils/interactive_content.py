"""Schemas for interactive module content types.

Storage: full bilingual JSON in Module.article_fr, Module.article_en = "__interactive__".

Body markup syntax for phishing_sim:
  [[display text|suspicious:explanation]] — clickable, correct answer = suspicious
  [[display text|safe:explanation]]       — clickable, correct answer = safe

Example:
  Cliquez sur [[ce lien|suspicious:Ce lien redirige vers un faux site.]] pour vérifier.
  Appelez le [[0800 000 999|safe:Numéro officiel, pas suspect en lui-même.]] si besoin.
"""

import re
import json
from typing import List, Optional
from pydantic import BaseModel

INTERACTIVE_TYPES = {"phishing_sim", "interactive_slides"}

_ELEM_RE = re.compile(r'\[\[([^\|]+)\|(suspicious|safe):([^\]]+)\]\]')


# ── Phishing simulation ───────────────────────────────────────────────────────

class PhishingSimContent(BaseModel):
    type: str = "phishing_sim"

    # From field
    email_from_fr: str = ""
    email_from_en: str = ""
    from_is_element: bool = False
    from_is_suspicious: bool = True
    from_explanation_fr: str = ""
    from_explanation_en: str = ""

    # Subject field
    email_subject_fr: str = ""
    email_subject_en: str = ""
    subject_is_element: bool = False
    subject_is_suspicious: bool = True
    subject_explanation_fr: str = ""
    subject_explanation_en: str = ""

    # Body — markup syntax with [[text|suspicious/safe:explanation]] markers
    body_markup_fr: str = ""
    body_markup_en: str = ""


def parse_body_markup(markup: str) -> list:
    """Parse markup into list of segment dicts.

    Returns dicts with keys:
        text, is_interactive, is_suspicious, explanation, is_break
    """
    result = []
    lines = markup.split('\n')
    for line_idx, line in enumerate(lines):
        if line_idx > 0:
            result.append({"text": "", "is_interactive": False,
                           "is_suspicious": False, "explanation": "", "is_break": True})
        last = 0
        for m in _ELEM_RE.finditer(line):
            if m.start() > last:
                result.append({"text": line[last:m.start()], "is_interactive": False,
                               "is_suspicious": False, "explanation": "", "is_break": False})
            result.append({
                "text": m.group(1),
                "is_interactive": True,
                "is_suspicious": m.group(2) == "suspicious",
                "explanation": m.group(3),
                "is_break": False,
            })
            last = m.end()
        if last < len(line):
            result.append({"text": line[last:], "is_interactive": False,
                           "is_suspicious": False, "explanation": "", "is_break": False})
    return result


# ── Interactive slides ────────────────────────────────────────────────────────

class SlideQuestion(BaseModel):
    text_fr: str = ""
    text_en: str = ""
    choices_fr: List[str] = []
    choices_en: List[str] = []
    correct_index: int = 0
    explanation_fr: str = ""
    explanation_en: str = ""


class Slide(BaseModel):
    title_fr: str = ""
    title_en: str = ""
    body_fr: str = ""
    body_en: str = ""
    question: Optional[SlideQuestion] = None


class InteractiveSlidesContent(BaseModel):
    type: str = "interactive_slides"
    slides: List[Slide] = []


# ── Helpers ───────────────────────────────────────────────────────────────────

def serialize(content: BaseModel) -> str:
    return content.model_dump_json()


def deserialize_phishing(raw_json: str) -> PhishingSimContent:
    return PhishingSimContent.model_validate_json(raw_json)


def deserialize_slides(raw_json: str) -> InteractiveSlidesContent:
    return InteractiveSlidesContent.model_validate_json(raw_json)


def get_type(raw_json: str) -> str:
    try:
        return json.loads(raw_json).get("type", "")
    except Exception:
        return ""


def validate_interactive_content(
    raw_json: str, expected_type: str, lang: str = "fr",
) -> BaseModel:
    """Validate newly authored content without changing legacy deserializers.

    The bilingual variants must expose the same exercise structure so progress
    remains meaningful after switching language. Errors are safe to show in the
    admin form; raw learner answers or payloads are never included.
    """
    def fail(fr: str, en: str):
        raise ValueError(en if lang == "en" else fr)

    if expected_type not in INTERACTIVE_TYPES:
        fail("Type de contenu interactif inconnu.", "Unknown interactive content type.")
    try:
        data = json.loads(raw_json)
    except (json.JSONDecodeError, TypeError):
        fail("JSON invalide : vérifiez les guillemets, virgules et accolades.",
             "Invalid JSON: check quotes, commas and braces.")
    if not isinstance(data, dict) or data.get("type") != expected_type:
        fail("Le champ type doit correspondre au type de module sélectionné.",
             "The type field must match the selected module type.")
    model = PhishingSimContent if expected_type == "phishing_sim" else InteractiveSlidesContent
    try:
        content = model.model_validate(data, strict=True)
    except ValueError:
        fail("Structure invalide : vérifiez les champs, listes et types de valeurs.",
             "Invalid structure: check fields, lists and value types.")

    if expected_type == "phishing_sim":
        for field in ("email_from", "email_subject", "body_markup"):
            if any(not getattr(content, field + "_" + locale).strip() for locale in ("fr", "en")):
                fail("L'expéditeur, l'objet et le corps sont obligatoires en FR et EN.",
                     "Sender, subject and body are required in FR and EN.")
        for field in ("from", "subject"):
            if getattr(content, field + "_is_element") and any(
                not getattr(content, field + "_explanation_" + locale).strip()
                for locale in ("fr", "en")
            ):
                fail("Chaque champ cliquable doit avoir une explication FR et EN.",
                     "Each clickable field needs a French and English explanation.")
        structures = []
        for locale in ("fr", "en"):
            markup = getattr(content, "body_markup_" + locale)
            remainder = _ELEM_RE.sub("", markup)
            if "[[" in remainder or "]]" in remainder:
                fail("Markup incomplet : utilisez [[texte|suspicious:explication]] ou [[texte|safe:explication]].",
                     "Incomplete markup: use [[text|suspicious:explanation]] or [[text|safe:explanation]].")
            elements = [s for s in parse_body_markup(markup) if s["is_interactive"]]
            if any(not s["text"].strip() or not s["explanation"].strip() for s in elements):
                fail("Chaque élément du corps doit avoir un texte et une explication.",
                     "Each body element needs text and an explanation.")
            structures.append([s["is_suspicious"] for s in elements])
        if structures[0] != structures[1]:
            fail("Les éléments du corps doivent avoir le même nombre, ordre et classification en FR et EN.",
                 "Body elements must have matching counts, order and classifications in FR and EN.")
        if not structures[0] and not content.from_is_element and not content.subject_is_element:
            fail("Ajoutez au moins un élément à analyser dans la simulation.",
                 "Add at least one element to analyze in the simulation.")
        if not (
            any(structures[0])
            or (content.from_is_element and content.from_is_suspicious)
            or (content.subject_is_element and content.subject_is_suspicious)
        ):
            fail("Ajoutez au moins un élément suspect dans cet email piégé.",
                 "Add at least one suspicious element to this phishing email.")
        return content

    if not content.slides:
        fail("Ajoutez au moins une diapositive.", "Add at least one slide.")
    if len(content.slides) > 100:
        fail("Un module peut contenir au maximum 100 diapositives.",
             "A module can contain at most 100 slides.")
    has_question = False
    for index, slide in enumerate(content.slides, start=1):
        if any(not getattr(slide, field + "_" + locale).strip()
               for field in ("title", "body") for locale in ("fr", "en")):
            fail(f"Diapositive {index} : titre et texte obligatoires en FR et EN.",
                 f"Slide {index}: title and body are required in FR and EN.")
        question = slide.question
        if question is None:
            continue
        has_question = True
        if any(not getattr(question, field + "_" + locale).strip()
               for field in ("text", "explanation") for locale in ("fr", "en")):
            fail(f"Diapositive {index} : question et explication obligatoires en FR et EN.",
                 f"Slide {index}: question and explanation are required in FR and EN.")
        if (len(question.choices_fr) < 2 or len(question.choices_fr) > 20
                or len(question.choices_fr) != len(question.choices_en)
                or any(not choice.strip() for choice in question.choices_fr + question.choices_en)):
            fail(f"Diapositive {index} : de 2 à 20 choix non vides, en même nombre et ordre en FR et EN.",
                 f"Slide {index}: provide 2 to 20 nonempty choices with matching count and order in FR and EN.")
        if not 0 <= question.correct_index < len(question.choices_fr):
            fail(f"Diapositive {index} : correct_index doit désigner un choix existant, à partir de 0.",
                 f"Slide {index}: correct_index must reference an existing choice, starting at 0.")
    if not has_question:
        fail("Ajoutez au moins une question pour valider ce module interactif.",
             "Add at least one question to validate this interactive module.")
    return content


def interactive_slides_template() -> str:
    """Return an editable, valid bilingual starter for the admin JSON editor."""
    return InteractiveSlidesContent(
        slides=[
            Slide(
                title_fr="Une demande inhabituelle",
                title_en="An unusual request",
                body_fr="Un message urgent demande une action sensible. Prenez le temps de vérifier l'identité de l'expéditeur par un canal connu.",
                body_en="An urgent message requests a sensitive action. Take time to verify the sender's identity through a known channel.",
                question=SlideQuestion(
                    text_fr="Comment vérifier la demande ?",
                    text_en="How should you verify the request?",
                    choices_fr=["Répondre dans la même conversation", "Utiliser les coordonnées de l'annuaire interne"],
                    choices_en=["Reply in the same conversation", "Use contact details from the internal directory"],
                    correct_index=1,
                    explanation_fr="Un canal indépendant réduit le risque de parler à l'attaquant. Suivez les validations prévues par votre organisation.",
                    explanation_en="An independent channel reduces the risk of talking to the attacker. Follow your organization's approval process.",
                ),
            )
        ]
    ).model_dump_json(indent=2)


