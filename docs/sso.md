# Connexion SSO (Microsoft et Google)

Waresens utilise **OpenID Connect** (code d'autorisation + PKCE). La plateforme possède **une** application
Microsoft et **un** client OAuth Google ; chaque organisation active ensuite les fournisseurs pour ses membres.
Seuls les comptes déjà créés dans Waresens peuvent se connecter : le SSO ne crée jamais de compte.

## 1. Application Microsoft (une seule fois, côté plateforme)

1. https://entra.microsoft.com → **Applications → App registrations → New registration**.
2. **Name** : `Waresens`. **Supported account types** : *Accounts in any organizational directory (Multitenant)*
   — sans les comptes Microsoft personnels.
3. **Redirect URI** (type *Web*) : `{SENSI_PUBLIC_URL}/api/native/sso/microsoft/callback`
   (ex. `https://app.example.com/api/native/sso/microsoft/callback`). Ajouter une URI par environnement.
4. **Overview** : copier l'*Application (client) ID* → `SENSI_SSO_MICROSOFT_CLIENT_ID`.
5. **Certificates & secrets → New client secret** (24 mois) : copier la *Value* → `SENSI_SSO_MICROSOFT_CLIENT_SECRET`.
   Noter la date d'expiration pour le renouveler.
6. **API permissions** : Microsoft Graph, délégué : `openid`, `email`, `profile` (et `User.Read`).
7. Recommandé avant la commercialisation : **Branding & properties** (logo, URL de confidentialité et de conditions)
   et **Publisher verification** (domaine `waresens.com` vérifié dans l'annuaire), sinon l'écran Microsoft affiche
   « éditeur non vérifié ».

Chez chaque client, l'administrateur Microsoft autorise Waresens une fois avec le lien affiché dans
**Paramètres → Connexion SSO** (`/adminconsent`).

## 2. Client OAuth Google (une seule fois, côté plateforme)

1. https://console.cloud.google.com → créer un projet `Waresens` (aucune facturation nécessaire).
2. **APIs & Services → OAuth consent screen** : type *External*, nom de l'application, email de support,
   domaine autorisé `waresens.com`, scopes `openid`, `email`, `profile`. Publier l'application (*In production*).
3. **Credentials → Create credentials → OAuth client ID** : type *Web application*,
   **Authorized redirect URI** : `{SENSI_PUBLIC_URL}/api/native/sso/google/callback`.
4. Copier *Client ID* → `SENSI_SSO_GOOGLE_CLIENT_ID` et *Client secret* → `SENSI_SSO_GOOGLE_CLIENT_SECRET`.

Seuls les comptes **Google Workspace** (claim `hd`) sont acceptés ; les comptes Gmail personnels sont refusés.

## 3. Serveur

Définir les quatre variables dans l'environnement (Coolify → *Environment Variables*), puis redéployer.
Un fournisseur n'apparaît sur la page de connexion que lorsque ses deux valeurs sont définies.
`SENSI_PUBLIC_URL` doit être l'URL publique exacte : elle compose les URI de retour.

## 4. Organisation

**Paramètres → Connexion SSO** (admin de l'organisation) :

- activer Microsoft et/ou Google ;
- **Tenant ID Microsoft** (recommandé) : seuls les comptes de cet annuaire sont acceptés ;
- **domaines email autorisés** (ex. `entreprise.fr`) ;
- **SSO obligatoire** : le mot de passe est refusé pour tous les membres (le superadmin garde son mot de passe).
  À activer après avoir testé la connexion SSO.

## Vérifications faites à chaque connexion

Signature du jeton (clés publiques du fournisseur), audience, émetteur (tenant Microsoft), expiration, `nonce`,
`state` signé en cookie (10 min), email vérifié (Google), compte personnel refusé, compte Waresens actif,
fournisseur activé, domaine et tenant autorisés. Chaque connexion et chaque refus d'un compte connu sont journalisés.
