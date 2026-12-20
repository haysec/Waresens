"""Single sign-on with Microsoft (Entra ID work accounts) and Google (Workspace accounts), by OpenID Connect.

The platform owns one Microsoft app and one Google OAuth client (environment variables below); each
Organization ADMIN turns the providers on for its members, restricts email domains (and the Microsoft tenant)
and may refuse password sign-in. Only existing, active accounts sign in: SSO never creates an account.

    SENSI_SSO_MICROSOFT_CLIENT_ID / SENSI_SSO_MICROSOFT_CLIENT_SECRET
    SENSI_SSO_GOOGLE_CLIENT_ID / SENSI_SSO_GOOGLE_CLIENT_SECRET
    Redirect URIs to register: {SENSI_PUBLIC_URL}/api/native/sso/microsoft/callback and .../google/callback

Flow: authorization code with PKCE. The state, nonce and code verifier travel in a short-lived signed cookie;
the ID token's signature (provider JWKS), audience, issuer, expiry and nonce are all checked.
"""
import base64
import hashlib
import logging
import os
import re
import secrets
import time
from datetime import datetime, timedelta, timezone
from typing import Optional
from urllib.parse import urlencode

import httpx
from fastapi import Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from jose import JWTError, jwt
from pydantic import Field
from sqlmodel import Session, select

from api.platform import Input, audit, make_admin_guard
from api.platform_models import SsoSettings, utcnow
from models import User

PROVIDERS = {
    "microsoft": {
        "env": "MICROSOFT",
        # "organizations": work and school accounts only; personal Microsoft accounts cannot sign in.
        "authorize": "https://login.microsoftonline.com/organizations/oauth2/v2.0/authorize",
        "token": "https://login.microsoftonline.com/organizations/oauth2/v2.0/token",
        "jwks": "https://login.microsoftonline.com/common/discovery/v2.0/keys",
    },
    "google": {
        "env": "GOOGLE",
        "authorize": "https://accounts.google.com/o/oauth2/v2/auth",
        "token": "https://oauth2.googleapis.com/token",
        "jwks": "https://www.googleapis.com/oauth2/v3/certs",
    },
}
MICROSOFT_CONSUMER_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad"
GOOGLE_ISSUERS = {"https://accounts.google.com", "accounts.google.com"}
STATE_COOKIE = "sensi_sso"
log = logging.getLogger("waresens.sso")
STATE_TTL = 600
_GUID = r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
_DOMAIN = re.compile(r"^(?=.{3,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$")
_jwks_cache: dict = {}


class SsoError(Exception):
    """A refused sign-in; `code` is shown to the person on the sign-in page."""
    def __init__(self, code, detail=""):
        super().__init__(detail or code)
        self.code = code


class SsoInput(Input):
    microsoft_enabled: bool = False
    google_enabled: bool = False
    microsoft_tenant_id: Optional[str] = Field(default=None, pattern=_GUID)
    allowed_domains: list[str] = Field(default_factory=list, max_length=50)
    enforce_sso: bool = False


def credentials(provider):
    env = PROVIDERS[provider]["env"]
    client_id = os.environ.get(f"SENSI_SSO_{env}_CLIENT_ID", "").strip()
    secret = os.environ.get(f"SENSI_SSO_{env}_CLIENT_SECRET", "").strip()
    return (client_id, secret) if client_id and secret else None


def configured():
    return {name: credentials(name) is not None for name in PROVIDERS}


def public_origin():
    return os.environ.get("SENSI_PUBLIC_URL", "http://localhost:8001").rstrip("/")


def redirect_uri(provider):
    return f"{public_origin()}/api/native/sso/{provider}/callback"


def _b64(raw):
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def exchange_code(provider, code, verifier):
    """The ID token for an authorization code (one HTTPS call to the provider's token endpoint)."""
    client_id, secret = credentials(provider)
    try:
        response = httpx.post(PROVIDERS[provider]["token"], timeout=15, data={
            "grant_type": "authorization_code", "code": code, "redirect_uri": redirect_uri(provider),
            "client_id": client_id, "client_secret": secret, "code_verifier": verifier})
    except httpx.HTTPError:
        raise SsoError("provider", "token endpoint unreachable") from None
    try:
        payload = response.json()
    except ValueError:
        payload = {}
    token = payload.get("id_token") if response.status_code == 200 else None
    if not isinstance(token, str):
        # e.g. "AADSTS7000215: Invalid client secret provided" when the secret ID was pasted instead of its value
        reason = str(payload.get("error_description") or payload.get("error") or "")[:300]
        raise SsoError("provider", f"token endpoint answered {response.status_code}: {reason}")
    return token


def fetch_jwks(provider):
    try:
        response = httpx.get(PROVIDERS[provider]["jwks"], timeout=15)
        response.raise_for_status()
        return response.json()
    except (httpx.HTTPError, ValueError):
        raise SsoError("provider", "signing keys unavailable") from None


def signing_key(provider, kid):
    """The provider's public key for `kid`, from a one-hour cache refreshed once when a key is unknown."""
    cached = _jwks_cache.get(provider)
    for attempt in range(2):
        if not cached or attempt or time.monotonic() - cached[0] > 3600:
            cached = (time.monotonic(), fetch_jwks(provider))
            _jwks_cache[provider] = cached
        key = next((key for key in cached[1].get("keys", []) if key.get("kid") == kid), None)
        if key:
            return key
    raise SsoError("provider", "unknown signing key")


def verify_id_token(provider, token, nonce):
    """The verified identity of an ID token: {"email", "domain", "tenant"}."""
    client_id, _ = credentials(provider)
    try:
        header = jwt.get_unverified_header(token)
        claims = jwt.decode(token, signing_key(provider, header.get("kid")), algorithms=["RS256"], audience=client_id,
                            options={"verify_at_hash": False, "verify_iss": False})
    except JWTError:
        raise SsoError("provider", "invalid ID token") from None
    if not nonce or claims.get("nonce") != nonce:
        raise SsoError("expired", "nonce mismatch")
    if provider == "google":
        if claims.get("iss") not in GOOGLE_ISSUERS:
            raise SsoError("provider", "unexpected issuer")
        if claims.get("email_verified") is not True:
            raise SsoError("provider", "unverified email")
        tenant = claims.get("hd")
        if not tenant:
            raise SsoError("personal_account")  # a personal Gmail account, not a company Google Workspace
        email = claims.get("email")
    else:
        tenant = claims.get("tid")
        if not tenant or tenant == MICROSOFT_CONSUMER_TENANT:
            raise SsoError("personal_account")
        if claims.get("iss") != f"https://login.microsoftonline.com/{tenant}/v2.0":
            raise SsoError("provider", "unexpected issuer")
        email = claims.get("email") or claims.get("preferred_username")
    if not isinstance(email, str) or "@" not in email:
        raise SsoError("provider", "no email in the ID token")
    email = email.strip().lower()
    return {"email": email, "domain": email.rsplit("@", 1)[1], "tenant": tenant}


def settings_for(session, organization_id):
    return session.get(SsoSettings, organization_id) if organization_id else None


def password_login_allowed(session, user):
    """False when the user's Organization requires SSO with a provider the platform has configured."""
    if user.role == "superadmin":
        return True
    settings = settings_for(session, user.organization_id)
    if not settings or not settings.enforce_sso:
        return True
    available = configured()
    return not ((settings.microsoft_enabled and available["microsoft"]) or (settings.google_enabled and available["google"]))


def authorize(session, provider, identity):
    """The active account that may sign in with this verified identity, or SsoError."""
    user = session.exec(select(User).where(User.email == identity["email"])).first()
    if not user or not user.is_active:
        raise SsoError("unknown_account")
    settings = settings_for(session, user.organization_id)
    if not settings or not getattr(settings, f"{provider}_enabled"):
        raise SsoError("not_enabled")
    if settings.allowed_domains and identity["domain"] not in settings.allowed_domains:
        raise SsoError("domain")
    if provider == "microsoft" and settings.microsoft_tenant_id and identity["tenant"].lower() != settings.microsoft_tenant_id.lower():
        raise SsoError("domain")
    return user


def settings_dto(settings, organization_id):
    settings = settings or SsoSettings(organization_id=organization_id)
    return {"microsoft_enabled": settings.microsoft_enabled, "google_enabled": settings.google_enabled,
            "microsoft_tenant_id": settings.microsoft_tenant_id, "allowed_domains": settings.allowed_domains or [],
            "enforce_sso": settings.enforce_sso}


def register_sso(app, session_dependency, current_user, same_origin):
    SessionDep = Depends(session_dependency)
    AdminDep = Depends(make_admin_guard(current_user))
    writes = [Depends(same_origin)]
    base = "/api/native/sso"

    def back_to_login(code):
        return RedirectResponse(f"/learn/#/login?sso_error={code}", status_code=303)

    @app.get(base + "/providers")
    def providers():
        """Public: which sign-in buttons the sign-in page shows."""
        return configured()

    @app.get(base + "/{provider}/start")
    def start(provider: str, request: Request, login_hint: Optional[str] = None):
        if provider not in PROVIDERS or not credentials(provider):
            raise HTTPException(404, "Sign-in provider not available")
        app.state.check_auth_identity(request, "sso-start", limit=60)
        state, nonce, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(24), secrets.token_urlsafe(48)
        params = {"client_id": credentials(provider)[0], "response_type": "code", "redirect_uri": redirect_uri(provider),
                  "scope": "openid email profile", "state": state, "nonce": nonce, "prompt": "select_account",
                  "code_challenge": _b64(hashlib.sha256(verifier.encode()).digest()), "code_challenge_method": "S256"}
        if provider == "microsoft":
            params["response_mode"] = "query"
        if login_hint and len(login_hint) <= 255 and "@" in login_hint:
            params["login_hint"] = login_hint.strip()
        cookie = jwt.encode({"p": provider, "s": state, "n": nonce, "v": verifier,
                             "exp": datetime.now(timezone.utc) + timedelta(seconds=STATE_TTL)},
                            app.state.secret_key, algorithm="HS256")
        response = RedirectResponse(PROVIDERS[provider]["authorize"] + "?" + urlencode(params), status_code=303)
        response.set_cookie(STATE_COOKIE, cookie, httponly=True, secure=app.state.secure_cookies, samesite="lax",
                            max_age=STATE_TTL, path=base)
        return response

    @app.get(base + "/{provider}/callback")
    def callback(provider: str, request: Request, code: Optional[str] = None, state: Optional[str] = None,
                 error: Optional[str] = None, session: Session = SessionDep):
        if provider not in PROVIDERS or not credentials(provider):
            raise HTTPException(404, "Sign-in provider not available")
        app.state.check_auth_identity(request, "sso-callback", limit=60)
        user = None
        try:
            if error:
                raise SsoError("cancelled", error[:100])
            try:
                pending = jwt.decode(request.cookies.get(STATE_COOKIE) or "", app.state.secret_key, algorithms=["HS256"])
            except JWTError:
                raise SsoError("expired", "missing or expired state") from None
            if pending.get("p") != provider or not state or not code or not secrets.compare_digest(pending.get("s", ""), state):
                raise SsoError("expired", "state mismatch")
            identity = verify_id_token(provider, exchange_code(provider, code, pending.get("v", "")), pending.get("n"))
            user = session.exec(select(User).where(User.email == identity["email"])).first()
            user = authorize(session, provider, identity)
        except SsoError as failure:
            # The reason stays in the server log (never shown to the person): it is what the admin needs to fix the setup.
            log.warning("SSO %s sign-in refused: %s (%s)", provider, failure.code, failure.args[0] if failure.args else "")
            if user is not None:  # a known person refused by their organization's rules: keep a trace
                audit(session, user, "auth.sso.denied", "user", user.id, {"provider": provider, "reason": failure.code})
                session.commit()
            response = back_to_login(failure.code)
            response.delete_cookie(STATE_COOKIE, path=base)
            return response
        audit(session, user, "auth.sso.login", "user", user.id, {"provider": provider})
        response = RedirectResponse("/learn/", status_code=303)
        response.delete_cookie(STATE_COOKIE, path=base)
        app.state.issue_session(session, user, response)
        return response

    @app.get("/api/native/admin/sso")
    def get_settings(user=AdminDep, session: Session = SessionDep):
        settings = settings_for(session, user.organization_id)
        microsoft = credentials("microsoft")
        tenant = (settings.microsoft_tenant_id if settings else None) or "organizations"
        return {"settings": settings_dto(settings, user.organization_id), "available": configured(),
                "redirect_uris": {name: redirect_uri(name) for name in PROVIDERS},
                "microsoft_consent_url": f"https://login.microsoftonline.com/{tenant}/adminconsent?client_id={microsoft[0]}" if microsoft else None}

    @app.put("/api/native/admin/sso", dependencies=writes)
    def put_settings(data: SsoInput, user=AdminDep, session: Session = SessionDep):
        available = configured()
        for name in PROVIDERS:
            if getattr(data, f"{name}_enabled") and not available[name]:
                raise HTTPException(422, f"{name.capitalize()} sign-in is not configured on this platform yet")
        domains = sorted({domain.strip().lower().lstrip("@") for domain in data.allowed_domains if domain.strip()})
        if any(not _DOMAIN.match(domain) for domain in domains):
            raise HTTPException(422, "Enter email domains such as company.com")
        if data.enforce_sso and not (data.microsoft_enabled or data.google_enabled):
            raise HTTPException(422, "Turn on Microsoft or Google before requiring single sign-on")
        settings = settings_for(session, user.organization_id) or SsoSettings(organization_id=user.organization_id)
        settings.microsoft_enabled, settings.google_enabled = data.microsoft_enabled, data.google_enabled
        settings.microsoft_tenant_id = data.microsoft_tenant_id.lower() if data.microsoft_tenant_id else None
        settings.allowed_domains, settings.enforce_sso, settings.updated_at = domains or None, data.enforce_sso, utcnow()
        session.add(settings)
        audit(session, user, "admin.sso.update", "sso_settings", None, {**settings_dto(settings, user.organization_id)})
        session.commit()
        return {"settings": settings_dto(settings, user.organization_id)}
