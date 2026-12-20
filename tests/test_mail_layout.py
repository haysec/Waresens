"""Every outbound email uses the single Waresens template (api/templates/waresens-email.html)."""
import re

from api import email_template
from api.capsules import render_capsule_email
from api.mail import _html_body
from api.platform_models import Capsule

INVITE = ("Bienvenue sur Waresens", "Bonjour Camille,\nVotre compte a été créé.\n\nhttps://app.test/learn/#/reset-password?token=abc")
REMINDER = ("Rappel : Phishing", "Bonjour Camille,\nLa formation arrive à échéance.\n\nhttps://app.test/learn/#/courses/2")
NOTICE = ("Weekly summary", "Hello,\nNothing new this week.")
CAPSULE = Capsule(organization_id=1, kind="news", title="Faux SMS de livraison",
                  body="Un SMS annonce un colis bloqué.\n\n- Ne cliquez pas\n- Supprimez-le", reflex="Supprimez **sans répondre**.",
                  link_url="https://www.cybermalveillance.gouv.fr/")


def pages():
    return [_html_body(*INVITE), _html_body(*REMINDER), _html_body(*NOTICE), render_capsule_email(CAPSULE, "Client Démo")[2]]


def test_one_email_template_for_every_message():
    for page in pages():
        assert page.startswith("<!doctype html>") and "{{" not in page and "<!--#" not in page
        assert 'width="600"' in page and "max-width:600px" in page
        assert email_template.SLOGAN in page and "WARESENS EMAIL TEMPLATE" not in page
        assert "<script" not in page.lower() and "display:flex" not in page and "display:grid" not in page
        assert "prefers-color-scheme:dark" in page and 'name="color-scheme" content="light dark"' in page
        assert all(re.search(r'alt="[^"]+"', tag) for tag in re.findall(r"<img[^>]+>", page))  # logos and illustrations


def test_platform_emails_keep_their_call_to_action_and_fallback_link():
    invite = _html_body(*INVITE)
    assert ">Définir mon mot de passe&nbsp;→</a>" in invite and "Votre compte" in invite
    assert "https://app.test/learn/#/reset-password?token=abc</a>" in invite
    assert "ignorez cet email" in invite and "Gérer mes préférences" not in invite
    reminder = _html_body(*REMINDER)
    assert ">Ouvrir la formation&nbsp;→</a>" in reminder and "ignorez cet email" not in reminder
    notice = _html_body(*NOTICE)
    assert "v:roundrect" not in notice and "Le bon réflexe" not in notice  # optional sections removed


def test_capsule_fills_badge_advice_and_button():
    subject, text, page = render_capsule_email(CAPSULE, "Client Démo")
    assert subject == "Actu sécurité · Faux SMS de livraison"
    assert "Actu sécurité · 1 min de lecture" in page and "Le bon réflexe" in page and "<strong" in page
    assert ">En savoir plus&nbsp;→</a>" in page and "L’équipe sécurité de Client Démo" in page
    assert "<li" in page and "Supprimez sans répondre" in text


def test_user_supplied_text_is_escaped():
    page = _html_body("<script>x</script>", "Bonjour <b>é</b>")
    assert "<script>" not in page and "&lt;b&gt;" in page
    capsule = Capsule(organization_id=1, kind="tip", title="<img src=x>", body="<script>alert(1)</script>", reflex="<b>x</b>")
    assert "<script>" not in render_capsule_email(capsule, "<i>Org</i>")[2]


def test_logos_are_public_urls_with_a_dark_mode_variant(monkeypatch):
    monkeypatch.setenv("SENSI_PUBLIC_URL", "https://waresens.example")
    page = _html_body(*NOTICE)
    assert 'src="https://waresens.example/assets/waresens-logo-light.png"' in page
    assert 'src="https://waresens.example/assets/waresens-logo-dark.png"' in page
