"""Canonical list of the languages Waresens supports — the single source of truth for the backend.

Two lists, deliberately separate:
- UI_LANGUAGES: languages the SaaS interface (and its emails, notifications, certificates) ships in.
  Adding one means shipping its interface translation file; no schema change.
- CONTENT_LANGUAGES: languages course content can be translated into (`Translation` rows). French
  is the canonical source stored on the owning rows; every other code lives in `translations`.

Codes are BCP 47 tags: plain ISO 639-1 codes, plus a region where the script matters ("zh-CN").
"""
from typing import Literal, Optional

SOURCE_LANG = "fr"

UI_LANGUAGES = ("fr", "en", "es", "de", "it", "pt", "nl", "pl", "ro", "ar", "zh-CN", "ja", "ru")

CONTENT_LANGUAGES = frozenset({
    "fr", "en", "es", "de", "it", "pt", "nl", "pl", "ro", "el", "cs", "sv", "da", "fi", "hu",
    "bg", "hr", "sk", "sl", "et", "lv", "lt", "tr", "ar", "zh-CN", "ja", "ko", "ru", "uk", "he",
    "hi", "vi", "th", "id",
})

RTL_LANGUAGES = frozenset({"ar", "he"})

# Codes stored before the canonical list existed, mapped to their canonical form.
LEGACY_ALIASES = {"zh": "zh-CN"}

UiLangCode = Literal[UI_LANGUAGES]
ContentLangCode = Literal[tuple(sorted(CONTENT_LANGUAGES))]


def normalize(code: Optional[str]) -> Optional[str]:
    """Canonical form of a stored or requested code, or None when it is not a supported language."""
    if not code:
        return None
    code = LEGACY_ALIASES.get(code, code)
    return code if code in CONTENT_LANGUAGES else None


def ui_language(user) -> str:
    """Interface language of a user: their choice when the interface ships in it, else French."""
    code = normalize(getattr(user, "ui_lang", None))
    return code if code in UI_LANGUAGES else SOURCE_LANG


class ContentLanguage(str):
    """A content language that behaves as its primary code (so every existing `lang` parameter keeps
    working) and carries the ordered fallback `chain` that translation lookups walk field by field."""
    chain: tuple

    def __new__(cls, chain):
        value = super().__new__(cls, chain[0])
        value.chain = tuple(chain)
        return value


def content_chain(user, org_default: Optional[str] = None, requested: Optional[str] = None) -> ContentLanguage:
    """Languages to try for course content, ending with the French source:
    requested (explicit ?lang=) → course_lang → ui_lang → organization default → fr.
    `course_lang` empty means "same language as the interface"."""
    chain = []
    for code in (requested, getattr(user, "course_lang", None), getattr(user, "ui_lang", None), org_default, SOURCE_LANG):
        code = normalize(code)
        if code and code not in chain:
            chain.append(code)
    return ContentLanguage(chain)


def lookup_chain(lang) -> list[str]:
    """Non-source languages to query for a translation, in priority order."""
    result = []
    for code in getattr(lang, "chain", None) or (lang,):
        if not code or code == SOURCE_LANG:  # French is stored on the rows themselves: stop there
            break
        result.append(code)
    return result
