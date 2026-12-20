"""Server-side texts sent to people outside the app: emails, notifications, certificates, PDF reports.

One JSON catalog per interface language in api/locales/ (the same 13 codes as api/languages.py and the
frontend's locales). A missing language or key falls back to French. Placeholders use str.format
syntax: "Bonjour {name}". Adding a language is only adding api/locales/<code>.json.
"""
import json
from functools import lru_cache
from pathlib import Path

from api.languages import RTL_LANGUAGES, SOURCE_LANG, normalize

LOCALES = Path(__file__).with_name("locales")


@lru_cache(maxsize=None)
def catalog(lang: str) -> dict:
    path = LOCALES / f"{lang}.json"
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def _lookup(tree: dict, key: str):
    node = tree
    for part in key.split("."):
        if not isinstance(node, dict) or part not in node:
            return None
        node = node[part]
    return node if isinstance(node, str) and node else None


def has_language(lang) -> bool:
    """True when the language ships its own catalog (not just the French fallback)."""
    code = normalize(lang)
    return bool(code) and (code == SOURCE_LANG or bool(catalog(code)))


def message(lang, key: str, **values) -> str:
    """Text for `key` in `lang`, falling back to French; raises KeyError for an unknown key."""
    for code in (normalize(lang), SOURCE_LANG):
        text = _lookup(catalog(code), key) if code else None
        if text is not None:
            return text.format(**values)
    raise KeyError(key)


def direction(lang) -> str:
    return "rtl" if normalize(lang) in RTL_LANGUAGES else "ltr"
