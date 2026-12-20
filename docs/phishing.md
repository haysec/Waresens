# Simulations de phishing

Waresens envoie de faux emails de phishing réalistes, mesure qui ouvre, clique et saisit ses identifiants, et
transforme chaque erreur en moment pédagogique. Les emails partent d'un **serveur d'envoi dédié** (Postfix),
sur des **domaines achetés uniquement pour les simulations**, jamais depuis `waresens.com` ni par Resend.

```
Waresens (campagnes, suivi)  --SMTP-->  Postfix + DKIM  -->  boîtes des collaborateurs
        ^                                                          |
        +-------- https://<domaine-simulation>/s/<jeton> <---------+  (clic → page pédagogique)
```

## 1. Domaines de simulation

- Acheter 2 ou 3 domaines **génériques** et crédibles (ex. `suivi-livraison-colis.fr`, `portail-documents.com`).
  Ne jamais imiter une vraie marque (La Poste, Microsoft, une banque…) : risque juridique (contrefaçon, UDRP).
- Les ajouter dans Waresens : superadmin → **Phishing → Domaines**.

DNS de chaque domaine :

| Enregistrement | Valeur |
|---|---|
| `A` (ou `CNAME`) `@` et `www` | le serveur Waresens (les liens des emails y mènent) |
| `TXT` SPF | `v=spf1 ip4:<IP-du-serveur-Postfix> -all` |
| `TXT` DKIM `mail._domainkey` | la clé publique générée par OpenDKIM (ci-dessous) |
| `TXT` DMARC `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@<votre-domaine>` |
| PTR (chez l'hébergeur du serveur Postfix) | un nom d'hôte du domaine, ex. `mail.suivi-livraison-colis.fr` |

Dans **Coolify**, ajouter chaque domaine de simulation aux domaines de la ressource Waresens, pour que le proxy
serve `https://<domaine>/s/...` avec un certificat Let's Encrypt.

## 2. Serveur d'envoi Postfix

Un petit serveur séparé (VPS) avec le port **25 sortant autorisé** (beaucoup d'hébergeurs le bloquent par défaut :
demander le déblocage) et une IP propre (vérifier qu'elle n'est pas sur une liste noire).

```bash
sudo apt install postfix opendkim opendkim-tools
```

`/etc/postfix/main.cf` (extraits) :

```
myhostname = mail.suivi-livraison-colis.fr
inet_interfaces = all
# Seul le serveur Waresens peut envoyer par ce relais (ou bien SASL + TLS sur le port 587).
mynetworks = 127.0.0.0/8 <IP-du-serveur-Waresens>/32
smtpd_relay_restrictions = permit_mynetworks, reject
smtp_tls_security_level = may
milter_default_action = accept
smtpd_milters = inet:localhost:8891
non_smtpd_milters = inet:localhost:8891
```

DKIM, pour chaque domaine :

```bash
sudo opendkim-genkey -b 2048 -d suivi-livraison-colis.fr -s mail -D /etc/opendkim/keys/suivi-livraison-colis.fr
# publier le contenu de mail.txt en TXT "mail._domainkey" du domaine
```

`/etc/opendkim.conf` : `Socket inet:8891@localhost`, `KeyTable`, `SigningTable` listant chaque domaine.
Pare-feu : n'ouvrir le port 25 entrant qu'au serveur Waresens.

## 3. Variables d'environnement de Waresens

| Variable | Rôle |
|---|---|
| `SENSI_PHISHING_SMTP_HOST` | adresse du serveur Postfix (obligatoire pour lancer une campagne) |
| `SENSI_PHISHING_SMTP_PORT` | `25` par défaut (`587` avec authentification) |
| `SENSI_PHISHING_SMTP_TLS` | `true` pour STARTTLS |
| `SENSI_PHISHING_SMTP_USER` / `SENSI_PHISHING_SMTP_PASSWORD` | si Postfix exige une authentification |
| `SENSI_PHISHING_HEADER` | facultatif, ex. `X-Simulation: <code-secret>`, pour les règles de liste blanche des clients |
| `SENSI_PHISHING_LINK_SCHEME` | `https` par défaut (`http` seulement en local) |
| `SENSI_REMINDERS_ENABLED` | doit valoir `true` : il démarre aussi l'envoi des simulations (toutes les minutes) |

## 4. Liste blanche chez chaque client (obligatoire)

Sans elle, les emails tombent en spam ou sont « cliqués » par les antivirus, ce qui fausse les résultats.

- **Microsoft 365** : portail Defender → *Email & collaboration → Policies & rules → Threat policies →
  Advanced delivery → Phishing simulation* : ajouter les **domaines** de simulation, l'**IP** du serveur Postfix
  et les **URL de simulation** (`*.domaine-simulation/*`) pour qu'elles ne soient ni bloquées ni testées.
- **Google Workspace** : console d'administration → *Apps → Google Workspace → Gmail → Spam, phishing et logiciels
  malveillants* : ajouter l'IP du serveur Postfix à la **liste d'adresses autorisées**, et une règle qui contourne
  les filtres pour les domaines de simulation (ou pour l'en-tête `SENSI_PHISHING_HEADER`). Vérifier l'intitulé
  exact des réglages dans la documentation Google du moment.

## 5. Cadre légal et bonnes pratiques (France)

- Informer les salariés et le **CSE** avant la première campagne ; mentionner les simulations dans la charte
  informatique. Waresens exige de cocher cette confirmation à chaque campagne.
- **RGPD** : inscrire le traitement au registre, durée de conservation limitée (ex. 12 mois), résultats individuels
  réservés à l'admin ; communiquer des chiffres **par équipe** aux managers.
- **Aucun mot de passe n'est enregistré** : les champs du faux formulaire n'ont pas de nom, le navigateur n'envoie
  rien de ce qui est tapé. Seul le fait d'avoir validé est noté.
- Éviter les thèmes blessants ou anxiogènes (salaire, primes, santé, licenciement). Ne jamais sanctionner un clic.
- Commencer par une **équipe pilote**, étaler les envois sur 2 à 5 jours, pendant les heures de bureau.

## Ce que mesure Waresens

| Mesure | Comment |
|---|---|
| Envoyé | accepté par le serveur Postfix |
| Ouvert | image de suivi (indicatif : souvent bloquée) ; un clic compte aussi comme ouverture |
| Cliqué | confirmé par le script de la page dans un vrai navigateur (les robots d'analyse de liens l'exécutent rarement) |
| Identifiants saisis | le faux formulaire a été validé (rien de ce qui est tapé n'est envoyé) |

Une personne qui clique voit tout de suite la page pédagogique (indices du modèle, bon réflexe) et reçoit, si la
campagne en prévoit un, un **module de rattrapage** avec une échéance de 14 jours.
