"""The single Waresens email design (api/templates/waresens-email.html), filled with each email's content.

Every outbound email (invitation, password reset, reminders, manager nudge, certificate, awareness capsule)
goes through render(): only texts, badge, advice block and call to action change, never the design.
"""
import html
import os
import re
from functools import lru_cache
from pathlib import Path

from api.languages import normalize
from api.messages import direction, message

TEMPLATE = Path(__file__).with_name("templates") / "waresens-email.html"
SLOGAN = "Be Aware. Be Waresens."  # brand signature, never translated (frontend/src/brand.ts)
_SECTION = re.compile(r"<!--#(\w+)-->(.*?)<!--/\1-->", re.S)
_VARIABLE = re.compile(r"\{\{(\w+)\}\}")
_BOLD = re.compile(r"\*\*(.+?)\*\*")
_INK, _TEXT = "#0A1630", "#3A4A63"


@lru_cache(maxsize=1)
def _template():
    source = TEMPLATE.read_text(encoding="utf-8")
    return re.sub(r"<!--\s*WARESENS EMAIL TEMPLATE.*?-->\n", "", source, count=1, flags=re.S)  # keep the docs out of sent mail


def public_origin():
    return os.environ.get("SENSI_PUBLIC_URL", "http://localhost:8001").rstrip("/")


def inline_html(text):
    """Escaped text with **bold** kept."""
    return _BOLD.sub(r'<strong class="wv-strong" style="color:%s;font-weight:600">\1</strong>' % _INK, html.escape(text))


def text_html(text):
    """Authors' safe subset as email HTML, read line by line like the app (SafeText): a blank line ends a
    paragraph, "- " lines form a list, **bold** is kept. Single line breaks inside a paragraph stay."""
    blocks, paragraph, items = [], [], []

    def flush():
        if paragraph:
            blocks.append(f'<p style="margin:0 0 18px;color:{_TEXT}">' + "<br>".join(inline_html(line) for line in paragraph) + "</p>")
            paragraph.clear()
        if items:
            rows = "".join(f'<li style="margin:0 0 8px;padding-left:2px">{inline_html(item)}</li>' for item in items)
            blocks.append(f'<ul style="margin:0 0 18px;padding:0 0 0 22px;color:{_TEXT}">{rows}</ul>')
            items.clear()
    for raw in (text or "").replace("\r\n", "\n").split("\n"):
        line = raw.strip()
        bullet = re.match(r"^[-•*]\s+(.+)$", line)
        if not line:
            flush()
        elif bullet:
            if paragraph:
                flush()
            items.append(bullet.group(1))
        else:
            if items:
                flush()
            paragraph.append(line)
    flush()
    return "".join(blocks)


def render(*, subject, title, content, lang="fr", preheader=None, badge=None, tip=None, cta_label=None, cta_url=None,
           notice=None, signature=None, team=None, footer=None, preferences=True, image_url=None, image_alt=""):
    """The complete HTML email. `content` and `tip` use the authors' text subset; every other value is plain text."""
    lang = normalize(lang) or "fr"
    t = lambda key, **values: message(lang, "email.layout." + key, **values)  # noqa: E731
    origin = public_origin()
    values = {
        "lang": lang, "dir": direction(lang), "subject": subject, "title": title,
        "preheader": preheader or re.sub(r"\s+", " ", re.sub(r"\*\*", "", content or ""))[:140],
        "logo_url": origin + "/assets/waresens-logo-light.png", "logo_dark_url": origin + "/assets/waresens-logo-dark.png",
        "slogan": SLOGAN, "badge": badge or "", "image_url": image_url or "", "image_alt": image_alt or "", "content_html": text_html(content),
        "tip_label": t("tip"), "tip_html": inline_html(tip) if tip else "",
        "cta_label": cta_label if cta_url else "", "cta_url": cta_url or "",
        "cta_arrow": "\u2190" if direction(lang) == "rtl" else "\u2192",
        "cta_width": str(max(200, min(520, len(cta_label or "") * 9 + 70))), "fallback_label": t("fallback"),
        "notice": notice or "", "signature": signature or t("signature"), "team": team or t("team"),
        "footer": footer or t("footer"), "app_url": origin + "/learn/",
        "preferences_label": t("preferences") if preferences else "", "preferences_url": origin + "/learn/#/profile/preferences",
    }
    keep = {"illustration": values["image_url"], "badge": values["badge"], "tip": values["tip_html"], "cta": values["cta_url"], "notice": values["notice"],
            "preferences": values["preferences_label"]}
    page = _SECTION.sub(lambda match: match.group(2) if keep.get(match.group(1)) else "", _template())
    return _VARIABLE.sub(lambda match: values[match.group(1)] if match.group(1).endswith("_html")
                         else html.escape(values[match.group(1)]), page)
