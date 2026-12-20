"""Emails, notifications and certificates follow the recipient's languages, falling back to French."""
import json
from datetime import date
from pathlib import Path

from sqlmodel import Session, select

from api.certificates import generate_certificate
from api.languages import UI_LANGUAGES
from api.mail import _html_body
from api import messages
from api.messages import LOCALES, has_language, message
from api.platform_models import EmailOutbox
from models import User
from models.email_template import EmailTemplate
from tests.test_multitenancy import HEADERS, admin_a, app  # noqa: F401


def flatten(tree, prefix=""):
    for key, value in tree.items():
        yield from flatten(value, prefix + key + ".") if isinstance(value, dict) else [prefix + key]


def without_catalog(monkeypatch, lang):
    """Simulate a language whose catalog has not been translated yet."""
    real = messages.catalog
    monkeypatch.setattr(messages, "catalog", lambda code: {} if code == lang else real(code))


def test_catalog_falls_back_to_french_and_formats_values(monkeypatch):
    assert message("en", "email.passwordReset.subject") == "Reset your password"
    assert message("fr", "report.score", value=80) == "Score : 80 %"
    without_catalog(monkeypatch, "es")
    assert message("es", "notice.newTraining") == "Nouvelle formation"
    assert has_language("en") and not has_language("es")


def test_every_interface_language_has_a_catalog_and_english_is_complete():
    reference = set(flatten(json.loads((LOCALES / "fr.json").read_text(encoding="utf-8"))))
    for code in UI_LANGUAGES:
        keys = set(flatten(json.loads((LOCALES / f"{code}.json").read_text(encoding="utf-8"))))
        assert keys <= reference, f"{code}.json has keys unknown to fr.json: {keys - reference}"
    assert set(flatten(json.loads((LOCALES / "en.json").read_text(encoding="utf-8")))) == reference


def test_invitation_is_written_in_the_recipient_language_and_stores_it(admin_a, app):
    created = admin_a.post("/api/native/admin/users", headers=HEADERS,
                           json={"email": "en@example.test", "name": "Eve", "ui_lang": "en"})
    assert created.status_code == 200, created.text
    with Session(app.state.engine) as session:
        row = session.exec(select(EmailOutbox).where(EmailOutbox.recipient == "en@example.test")).one()
        assert (row.subject, row.lang) == ("Welcome to Waresens", "en")
        assert "Hello Eve" in row.body


def test_organization_templates_apply_in_french_and_english_only_when_a_language_has_no_catalog(admin_a, app, monkeypatch):
    with Session(app.state.engine) as session:
        session.add(EmailTemplate(organization_id=1, type="invitation", subject_fr="Bienvenue chez Acme",
                                  subject_en="Welcome to Acme", body_fr="Bonjour {{user_name}} {{login_url}}",
                                  body_en="Hello {{user_name}} {{login_url}}"))
        session.commit()
    admin_a.post("/api/native/admin/users", headers=HEADERS, json={"email": "a@example.test", "name": "Ana", "ui_lang": "en"})
    admin_a.post("/api/native/admin/users", headers=HEADERS, json={"email": "c@example.test", "name": "Ana", "ui_lang": "de"})
    without_catalog(monkeypatch, "es")
    admin_a.post("/api/native/admin/users", headers=HEADERS, json={"email": "b@example.test", "name": "Ana", "ui_lang": "es"})
    with Session(app.state.engine) as session:
        subjects = {row.recipient: row.subject for row in session.exec(select(EmailOutbox)).all()}
    assert subjects["a@example.test"] == "Welcome to Acme"
    assert subjects["b@example.test"] == "Bienvenue chez Acme"  # no Spanish catalog: French template
    assert subjects["c@example.test"] == message("de", "email.invitation.subject")  # German catalog: its own text


def test_html_email_carries_language_direction_and_translated_chrome():
    page = _html_body("Bienvenue", "Bonjour\n\nhttps://app.test/learn/#/reset-password?token=x", "ar")
    assert 'lang="ar" dir="rtl"' in page
    english = _html_body("Welcome", "Hello\n\nhttps://app.test/learn/#/courses/2", "en")
    assert 'lang="en" dir="ltr"' in english and ">Open the course&nbsp;→</a>" in english
    assert "←</a>" in page


def test_certificates_embed_fonts_for_every_script():
    for lang, name, course in (("ru", "Иван Петров", "Фишинг"), ("ar", "سارة أحمد", "التصيد"), ("zh-CN", "王伟", "网络钓鱼"), ("ja", "山田太郎", "フィッシング")):
        pdf = generate_certificate(name, course, "Acme", lang, date(2026, 10, 4), 85)
        assert pdf.startswith(b"%PDF")
        expected = b"STSong" if lang == "zh-CN" else b"HeiseiKakuGo" if lang == "ja" else b"DejaVuSans"
        assert expected in pdf, lang
