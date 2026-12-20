# SSO sign-in (Microsoft and Google)

Waresens uses **OpenID Connect** (authorization code + PKCE). The platform owns **one** Microsoft
application and **one** Google OAuth client; each organization then enables the providers for its members.
Only accounts already created in Waresens can sign in: SSO never creates an account.

## 1. Microsoft application (once, platform side)

1. https://entra.microsoft.com → **Applications → App registrations → New registration**.
2. **Name**: `Waresens`. **Supported account types**: *Accounts in any organizational directory (Multitenant)*
   — without personal Microsoft accounts.
3. **Redirect URI** (type *Web*): `{SENSI_PUBLIC_URL}/api/native/sso/microsoft/callback`
   (e.g. `https://app.example.com/api/native/sso/microsoft/callback`). Add one URI per environment.
4. **Overview**: copy the *Application (client) ID* → `SENSI_SSO_MICROSOFT_CLIENT_ID`.
5. **Certificates & secrets → New client secret** (24 months): copy the *Value* → `SENSI_SSO_MICROSOFT_CLIENT_SECRET`.
   Note the expiry date so you can renew it.
6. **API permissions**: Microsoft Graph, delegated: `openid`, `email`, `profile` (and `User.Read`).
7. Recommended before going commercial: **Branding & properties** (logo, privacy statement and terms of service URLs)
   and **Publisher verification** (domain `waresens.com` verified in the directory); otherwise the Microsoft screen
   shows "unverified publisher".

At each customer, the Microsoft administrator grants admin consent to Waresens once, using the link shown in
**Settings → SSO sign-in** (`/adminconsent`).

## 2. Google OAuth client (once, platform side)

1. https://console.cloud.google.com → create a `Waresens` project (no billing required).
2. **APIs & Services → OAuth consent screen**: type *External*, app name, support email,
   authorized domain `waresens.com`, scopes `openid`, `email`, `profile`. Publish the app (*In production*).
3. **Credentials → Create credentials → OAuth client ID**: type *Web application*,
   **Authorized redirect URI**: `{SENSI_PUBLIC_URL}/api/native/sso/google/callback`.
4. Copy the *Client ID* → `SENSI_SSO_GOOGLE_CLIENT_ID` and the *Client secret* → `SENSI_SSO_GOOGLE_CLIENT_SECRET`.

Only **Google Workspace** accounts (`hd` claim) are accepted; personal Gmail accounts are rejected.

## 3. Server

Set the four variables in the environment (Coolify → *Environment Variables*), then redeploy.
A provider only appears on the sign-in page once both of its values are set.
`SENSI_PUBLIC_URL` must be the exact public URL: it is used to build the redirect URIs.

## 4. Organization

**Settings → SSO sign-in** (organization admin):

- enable Microsoft and/or Google;
- **Microsoft Tenant ID** (recommended): only accounts from this directory are accepted;
- **allowed email domains** (e.g. `entreprise.fr`);
- **SSO required**: password sign-in is refused for all members (the superadmin keeps their password).
  Enable it only after testing SSO sign-in.

## Checks performed at every sign-in

Token signature (the provider's public keys), audience, issuer (Microsoft tenant), expiry, `nonce`,
`state` signed in a cookie (10 min), verified email (Google), personal account rejected, active Waresens account,
provider enabled, allowed domain and tenant. Every sign-in and every rejection of a known account is logged.
