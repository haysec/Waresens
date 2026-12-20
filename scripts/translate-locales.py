"""Fill missing interface and server-side translations from the French reference files with OpenRouter.

French is the source of truth: frontend/src/locales/fr/*.json (interface) and api/locales/fr.json (emails,
notifications, certificates). For each target language, only keys that are missing or empty, or whose French
text changed since the last complete run (snapshot), are sent, in batches; every answer must keep the same
placeholders ({{count}}, {name}) or it is rejected. Other translations are never overwritten, so human
corrections survive re-runs. Review the diff before merging.

Usage:
    OPENROUTER_API_KEY=... OPENROUTER_MODEL=openai/gpt-4.1-mini \\
        .venv-native/bin/python scripts/translate-locales.py es de it        # selected languages
    .venv-native/bin/python scripts/translate-locales.py --check              # report missing keys only
    .venv-native/bin/python scripts/translate-locales.py --update-snapshot    # after all languages are done
"""
import json
import os
import re
import sys
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from api.languages import UI_LANGUAGES  # noqa: E402

CATALOGS = [ROOT / "frontend/src/locales/{lang}/common.json", ROOT / "api/locales/{lang}.json"]
# French text as of the last complete run, per catalog: a key whose French changed since is retranslated in
# every language, not only new keys. Updated with --update-snapshot once all languages are done.
SNAPSHOTS = [ROOT / "frontend/src/locales/.source-fr.json", ROOT / "api/locales/.source-fr.json"]
PLACEHOLDER = re.compile(r"\{\{\s*\w+\s*\}\}|\{\w+\}")
BATCH = 120
# Plural categories (CLDR) beyond one/other that need their own wording. The app fills any other missing
# category with the language's "_other" text (frontend/src/i18n.ts completePlurals).
EXTRA_PLURALS = {"ru": ("few", "many"), "pl": ("few", "many"), "ro": ("few",), "ar": ("zero", "two", "few", "many")}
NAMES = {"en": "English", "es": "Spanish", "de": "German", "it": "Italian", "pt": "Portuguese", "nl": "Dutch",
         "pl": "Polish", "ro": "Romanian", "ar": "Arabic", "zh-CN": "Simplified Chinese", "ja": "Japanese", "ru": "Russian"}


def flatten(tree, prefix=""):
    for key, value in tree.items():
        if isinstance(value, dict):
            yield from flatten(value, prefix + key + ".")
        else:
            yield prefix + key, value


def assign(tree, dotted, value):
    """Sets a dotted key. When the French reference turned a single text into a group of texts, the target's
    stale text at that place is replaced by the group instead of crashing the whole run."""
    *parents, leaf = dotted.split(".")
    for part in parents:
        if not isinstance(tree.get(part), dict):
            tree[part] = {}
        tree = tree[part]
    tree[leaf] = value


def load(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}


def missing(source, target, lang, changed=frozenset()):
    have, wanted = dict(flatten(target)), dict(flatten(source))
    for key, text in list(wanted.items()):
        if key.endswith("_other"):  # French has one/other: ask for the target language's extra plural forms
            for category in EXTRA_PLURALS.get(lang, ()):
                wanted.setdefault(key[:-len("other")] + category, text)
    stale = {key for key in wanted if key in changed or (key.rsplit("_", 1)[0] + "_other") in changed}
    return {key: text for key, text in wanted.items() if not have.get(key) or key in stale}


def translate(batch, lang, api_key, model):
    system = (f"You translate the user interface of Waresens, a cybersecurity awareness SaaS, from French into {NAMES[lang]}. "
              "Use a clear, professional tone and the platform's usual terms. Keep every placeholder such as {{count}} or {name} "
              "exactly as written, keep line breaks, never translate the product name Waresens, and return every key unchanged. "
              "Keys ending in _zero, _one, _two, _few, _many or _other are CLDR plural forms of the target language: write the "
              "form that matches that category (for example Russian _few for 2-4 items and _many for 5-20), even when the "
              "French source text shows another form.")
    schema = {"type": "object", "properties": {"items": {"type": "array", "items": {"type": "object", "properties": {
        "key": {"type": "string"}, "text": {"type": "string"}}, "required": ["key", "text"], "additionalProperties": False}}},
        "required": ["items"], "additionalProperties": False}
    response = httpx.post("https://openrouter.ai/api/v1/chat/completions", timeout=300, headers={"Authorization": "Bearer " + api_key}, json={
        "model": model, "messages": [{"role": "system", "content": system},
                                     {"role": "user", "content": json.dumps({"items": [{"key": k, "text": v} for k, v in batch.items()]}, ensure_ascii=False)}],
        "response_format": {"type": "json_schema", "json_schema": {"name": "translations", "strict": True, "schema": schema}}})
    response.raise_for_status()
    items = json.loads(response.json()["choices"][0]["message"]["content"])["items"]
    accepted = {}
    for item in items:
        source = batch.get(item["key"])
        if source is None or not item["text"].strip():
            continue
        if sorted(PLACEHOLDER.findall(source)) != sorted(PLACEHOLDER.findall(item["text"])):
            print(f"  rejected {item['key']}: placeholders changed", file=sys.stderr)
            continue
        accepted[item["key"]] = item["text"]
    return accepted


def translate_safely(batch, lang, api_key, model):
    """translate() with retries; a batch that keeps failing (timeout, truncated or invalid answer) is split in
    two, so one bad answer only loses a few keys. Keys still failing stay missing and are retried next run."""
    for attempt in range(3):
        try:
            return translate(batch, lang, api_key, model), 0
        except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as error:
            print(f"  {lang}: attempt {attempt + 1} failed for {len(batch)} key(s): {type(error).__name__}: {error}", file=sys.stderr, flush=True)
    if len(batch) <= 10:
        return {}, len(batch)
    keys = list(batch)
    first, failed_first = translate_safely({k: batch[k] for k in keys[:len(keys) // 2]}, lang, api_key, model)
    second, failed_second = translate_safely({k: batch[k] for k in keys[len(keys) // 2:]}, lang, api_key, model)
    return {**first, **second}, failed_first + failed_second


def changed_keys(source, snapshot_path):
    """French keys whose text differs from the snapshot (none on the very first run)."""
    previous = dict(flatten(load(snapshot_path)))
    return frozenset(key for key, text in flatten(source) if key in previous and previous[key] != text)


def main(argv):
    if "--update-snapshot" in argv:
        for pattern, snapshot in zip(CATALOGS, SNAPSHOTS):
            source = load(Path(str(pattern).format(lang="fr")))
            snapshot.write_text(json.dumps(source, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print("French snapshots updated.")
        return
    check = "--check" in argv
    langs = [arg for arg in argv if not arg.startswith("--")] or [code for code in UI_LANGUAGES if code != "fr"]
    api_key, model = os.environ.get("OPENROUTER_API_KEY"), os.environ.get("OPENROUTER_MODEL")
    if not check and not (api_key and model):
        raise SystemExit("Set OPENROUTER_API_KEY and OPENROUTER_MODEL, or pass --check.")
    total = failed = 0
    for lang in langs:
        if lang not in NAMES:
            raise SystemExit(f"Unknown target language: {lang}")
        for pattern, snapshot in zip(CATALOGS, SNAPSHOTS):
            source, path = load(Path(str(pattern).format(lang="fr"))), Path(str(pattern).format(lang=lang))
            target = load(path)
            todo = missing(source, target, lang, changed_keys(source, snapshot))
            total += len(todo)
            print(f"{lang} {path.relative_to(ROOT)}: {len(todo)} missing of {len(dict(flatten(source)))}", flush=True)
            if check or not todo:
                continue
            keys = list(todo)
            batches = (len(keys) + BATCH - 1) // BATCH
            for number, start in enumerate(range(0, len(keys), BATCH), 1):
                accepted, lost = translate_safely({k: todo[k] for k in keys[start:start + BATCH]}, lang, api_key, model)
                failed += lost
                for key, text in accepted.items():
                    assign(target, key, text)
                path.write_text(json.dumps(target, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
                print(f"  {lang}: batch {number}/{batches}, {len(accepted)} key(s) translated", flush=True)
    print(f"{total} missing translation(s)")
    if failed:
        raise SystemExit(f"{failed} key(s) could not be translated; they stay missing and are retried on the next run.")


if __name__ == "__main__":
    main(sys.argv[1:])
