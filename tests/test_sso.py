"""Single sign-on with Microsoft and Google: the full OpenID Connect round trip against fake providers whose ID
tokens are really RS256-signed, plus the organization rules (providers, domains, tenant, SSO-only)."""
import time
from urllib.parse import parse_qs, urlsplit

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi.testclient import TestClient
from jose import jwk, jwt
from sqlmodel import Session, select

from api import sso
from models import ActivityLog, User
from tests.test_multitenancy import HEADERS, PASSWORD, admin_a, app, login, superadmin  # noqa: F401

API = "/api/native"
TENANT = "11111111-2222-3333-4444-555555555555"
CLIENT = {"microsoft": "ms-client-id", "google": "google-client-id"}


def rsa_key():
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = private.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
    public = private.public_key().public_bytes(serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo)
    return pem, public


SIGNING, PUBLIC = rsa_key()
OTHER, _ = rsa_key()


@pytest.fixture
def providers(monkeypatch):
    """Both providers configured; their JWKS holds PUBLIC; `issued` sets the next ID token's claims."""
    for name, env in (("microsoft", "MICROSOFT"), ("google", "GOOGLE")):
        monkeypatch.setenv(f"SENSI_SSO_{env}_CLIENT_ID", CLIENT[name])
        monkeypatch.setenv(f"SENSI_SSO_{env}_CLIENT_SECRET", "secret")
    key = jwk.construct(PUBLIC, "RS256").to_dict()
    monkeypatch.setattr(sso, "fetch_jwks", lambda provider: {"keys": [{**key, "kid": "k1", "use": "sig"}]})
    sso._jwks_cache.clear()
    state = {"claims": {}, "key": SIGNING}

    def exchange(provider, code, verifier):
        assert code == "the-code" and len(verifier) >= 43
        return jwt.encode(state["claims"], state["key"], algorithm="RS256", headers={"kid": "k1"})
    monkeypatch.setattr(sso, "exchange_code", exchange)
    return state


def enable(app, organization_id=1, **values):
    from api.platform_models import SsoSettings
    with Session(app.state.engine) as session:
        session.add(SsoSettings(organization_id=organization_id, **{"microsoft_enabled": True, "google_enabled": True, **values}))
        session.commit()


def claims(provider, expected_nonce, **extra):
    now = int(time.time())
    base = {"aud": CLIENT[provider], "exp": now + 300, "iat": now, "nonce": expected_nonce, "email": "admin-a@example.test"}
    if provider == "microsoft":
        base.update(iss=f"https://login.microsoftonline.com/{TENANT}/v2.0", tid=TENANT)
    else:
        base.update(iss="https://accounts.google.com", email_verified=True, hd="example.test")
    return {**base, **extra}


def sign_in(app, providers, provider, **extra):
    """Runs start → provider → callback; returns (client, callback response)."""
    client = TestClient(app, follow_redirects=False)
    started = client.get(f"{API}/sso/{provider}/start?login_hint=admin-a@example.test")
    assert started.status_code == 303, started.text
    query = parse_qs(urlsplit(started.headers["location"]).query)
    assert query["code_challenge_method"] == ["S256"] and query["client_id"] == [CLIENT[provider]]
    providers["claims"] = claims(provider, query["nonce"][0], **extra)
    return client, client.get(f"{API}/sso/{provider}/callback", params={"code": "the-code", "state": query["state"][0]})


def error_of(response):
    assert response.status_code == 303
    return parse_qs(urlsplit(response.headers["location"].replace("#/", "")).query).get("sso_error", [None])[0]


@pytest.mark.parametrize("provider", ["microsoft", "google"])
def test_an_existing_account_signs_in(app, providers, provider):
    enable(app, allowed_domains=["example.test"], microsoft_tenant_id=TENANT)
    client, response = sign_in(app, providers, provider)
    assert response.status_code == 303 and response.headers["location"] == "/learn/"
    assert client.get(f"{API}/me").json()["user"]["email"] == "admin-a@example.test"
    with Session(app.state.engine) as session:
        assert session.exec(select(ActivityLog).where(ActivityLog.action == "auth.sso.login")).first()


@pytest.mark.parametrize("provider,extra", [("google", {"hd": None}), ("microsoft", {"tid": sso.MICROSOFT_CONSUMER_TENANT,
                         "iss": f"https://login.microsoftonline.com/{sso.MICROSOFT_CONSUMER_TENANT}/v2.0"})])
def test_personal_accounts_are_refused(app, providers, provider, extra):
    enable(app)
    _, response = sign_in(app, providers, provider, **extra)
    assert error_of(response) == "personal_account"


def test_unknown_or_inactive_accounts_never_get_in(app, providers):
    enable(app)
    _, response = sign_in(app, providers, "google", email="nobody@example.test")
    assert error_of(response) == "unknown_account"
    with Session(app.state.engine) as session:
        user = session.get(User, 1)
        user.is_active = False
        session.add(user)
        session.commit()
    _, response = sign_in(app, providers, "google")
    assert error_of(response) == "unknown_account"


def test_organization_rules_apply(app, providers):
    _, response = sign_in(app, providers, "microsoft")
    assert error_of(response) == "not_enabled"  # SSO not turned on for this organization
    with Session(app.state.engine) as session:
        assert session.exec(select(ActivityLog).where(ActivityLog.action == "auth.sso.denied")).first()
    enable(app, allowed_domains=["client.com"])
    assert error_of(sign_in(app, providers, "google")[1]) == "domain"


def test_another_microsoft_tenant_is_refused(app, providers):
    enable(app, microsoft_tenant_id="99999999-2222-3333-4444-555555555555")
    assert error_of(sign_in(app, providers, "microsoft")[1]) == "domain"


@pytest.mark.parametrize("change", ["nonce", "audience", "signature", "issuer", "expired", "unverified"])
def test_forged_or_stale_tokens_are_refused(app, providers, change):
    enable(app)
    extra = {"nonce": {"nonce": "other"}, "audience": {"aud": "someone-else"}, "issuer": {"iss": "https://evil.example"},
             "expired": {"exp": int(time.time()) - 60}, "unverified": {"email_verified": False}}.get(change, {})
    if change == "signature":
        providers["key"] = OTHER
    _, response = sign_in(app, providers, "google", **extra)
    assert error_of(response) in ("provider", "expired")


def test_state_must_match_the_signed_cookie(app, providers):
    enable(app)
    client = TestClient(app, follow_redirects=False)
    client.get(f"{API}/sso/google/start")
    assert error_of(client.get(f"{API}/sso/google/callback", params={"code": "the-code", "state": "forged"})) == "expired"
    fresh = TestClient(app, follow_redirects=False)  # no state cookie at all
    assert error_of(fresh.get(f"{API}/sso/google/callback", params={"code": "the-code", "state": "x"})) == "expired"
    assert error_of(client.get(f"{API}/sso/google/callback", params={"error": "access_denied"})) == "cancelled"


def test_sso_only_organizations_refuse_passwords_but_not_the_superadmin(app, providers):
    enable(app, enforce_sso=True)
    refused = TestClient(app).post(f"{API}/login", headers=HEADERS, json={"email": "admin-a@example.test", "password": PASSWORD})
    assert refused.status_code == 403
    assert TestClient(app).post(f"{API}/login", headers=HEADERS, json={"email": "superadmin@example.test", "password": PASSWORD}).status_code == 200
    assert TestClient(app).post(f"{API}/login", headers=HEADERS, json={"email": "admin-b@example.test", "password": PASSWORD}).status_code == 200


def test_admin_settings_validate_and_providers_are_public(app, admin_a, monkeypatch):
    for env in ("MICROSOFT", "GOOGLE"):
        monkeypatch.delenv(f"SENSI_SSO_{env}_CLIENT_ID", raising=False)
    assert TestClient(app).get(f"{API}/sso/providers").json() == {"microsoft": False, "google": False}
    assert TestClient(app, follow_redirects=False).get(f"{API}/sso/microsoft/start").status_code == 404
    assert admin_a.put(f"{API}/admin/sso", headers=HEADERS, json={"microsoft_enabled": True}).status_code == 422
    monkeypatch.setenv("SENSI_SSO_MICROSOFT_CLIENT_ID", "ms-client-id")
    monkeypatch.setenv("SENSI_SSO_MICROSOFT_CLIENT_SECRET", "secret")
    assert admin_a.put(f"{API}/admin/sso", headers=HEADERS, json={"enforce_sso": True}).status_code == 422
    assert admin_a.put(f"{API}/admin/sso", headers=HEADERS, json={"microsoft_enabled": True, "allowed_domains": ["not a domain"]}).status_code == 422
    saved = admin_a.put(f"{API}/admin/sso", headers=HEADERS, json={"microsoft_enabled": True, "allowed_domains": ["@Client.com"],
                                                                   "microsoft_tenant_id": TENANT.upper()}).json()["settings"]
    assert saved["allowed_domains"] == ["client.com"] and saved["microsoft_tenant_id"] == TENANT
    detail = admin_a.get(f"{API}/admin/sso").json()
    assert detail["available"] == {"microsoft": True, "google": False}
    assert detail["microsoft_consent_url"] == f"https://login.microsoftonline.com/{TENANT}/adminconsent?client_id=ms-client-id"
    assert detail["redirect_uris"]["microsoft"].endswith("/api/native/sso/microsoft/callback")
    with login(app, "learner-a@example.test") as learner:
        assert learner.get(f"{API}/admin/sso").status_code == 403
