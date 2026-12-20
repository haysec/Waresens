# Déployer Waresens

## Deux configurations distinctes

- `compose.demo.yaml` : démo locale autonome, SQLite et comptes d'essai dans un volume dédié.
- `compose.yaml` : application et PostgreSQL, secrets configurés dans `.env`, aucun compte ou cours de démonstration injecté.

Les deux configurations exposent un seul service HTTP. L'image compile React en première étape puis exécute FastAPI en Python, avec l'utilisateur non privilégié 10001. Les dépendances frontend et backend sont verrouillées par leurs fichiers lock.

## Installation locale PostgreSQL

```bash
python3 scripts/configure-local.py
docker compose up --build -d
docker compose ps
docker compose logs --tail=80 app
```

La configuration attend la santé de PostgreSQL avant de démarrer l'application, conformément au mécanisme [service_healthy de Docker Compose](https://docs.docker.com/compose/how-tos/startup-order/).

Le mot de passe initial figure dans `.env`. Modifier ce fichier après la création ne change pas le mot de passe du compte existant : utiliser ensuite le profil ou l'administration.

## HTTPS et proxy

Le port est lié à 127.0.0.1 par défaut. Pour une installation accessible à d'autres postes, placer le service derrière un reverse proxy HTTPS et définir :

- `SENSI_PUBLIC_URL` avec l'origine publique complète.
- `SENSI_COOKIE_SECURE=true`.
- `SENSI_FORWARDED_ALLOW_IPS` avec les adresses réellement utilisées par le proxy (par défaut `*`, adapté à un proxy conteneurisé comme Traefik/Coolify qui se connecte depuis le réseau Docker, pas depuis 127.0.0.1 ; restreindre si le port de l'application est exposé plus largement).
- Si nécessaire, `SENSI_BIND_ADDRESS` avec l'interface d'écoute appropriée.

Préserver Host et transmettre X-Forwarded-Proto. Toutes les routes React, API et médias doivent partager la même origine. Le contrôle CSRF compare l'origine et exige l'en-tête applicatif. Ne pas activer un CORS permissif.

L'image n'inclut aucun certificat TLS ni nom de domaine spécifique.

## Volumes et sauvegardes

`sensi_database` contient PostgreSQL, `sensi_media` les fichiers importés. Le volume `demo_data` appartient exclusivement à la démo SQLite. Un arrêt/recréation de conteneur conserve ces données ; ne pas supprimer les volumes lors d'une mise à jour.

Pour une sauvegarde PostgreSQL, utiliser pg_dump et sauvegarder les médias à la même date. Par exemple, sous Linux :

```bash
docker compose exec -T db pg_dump -U sensi -d sensiapp -Fc > sensiapp.dump
```

Tester la restauration dans une instance distincte avant de connecter une base existante. Ne pas utiliser les fixtures de démo sur cette base.

## Comptes SUPERADMIN

Le tout premier compte SUPERADMIN d'une installation ne peut être créé que depuis un accès direct au conteneur (`docker compose exec app sensi ...`, ou un terminal Coolify) — aucune route HTTP ne le permet, puisqu'aucun SUPERADMIN n'existe encore pour s'authentifier :

```bash
sensi add superadmin -u admin@example.com -p "un mot de passe robuste"
sensi list superadmin
sensi remove superadmin -u admin@example.com   # refuse de retirer le dernier compte, sauf --force
```

Une fois au moins un SUPERADMIN connecté, les suivants peuvent aussi être gérés depuis l'interface (Plateforme → Comptes SUPERADMIN) sans repasser par la CLI.

### Surface plateforme d'un SUPERADMIN

Au-delà de la gestion des Organizations et de leurs admins, un SUPERADMIN dispose de :
- **Vue d'ensemble** : compteurs agrégés (organisations, utilisateurs, cours) sur toute la plateforme.
- **Journal global** : toutes les actions de gestion, toutes organisations confondues, filtrable par organisation/action/période, exportable en CSV.
- **File d'envoi globale** : les emails préparés pour toutes les organisations (lecture seule).
- **Quotas par organisation** : nombre maximum d'utilisateurs et de cours, réglables par organisation (illimité si vide) — appliqués quand l'admin de cette organisation crée un compte ou un cours.
- **Suppression définitive d'une organisation** : irréversible, efface toutes ses données (utilisateurs, cours, équipes, paramètres) ; les fichiers déjà téléversés restent sur le disque.

## Catalogue

Une nouvelle installation démarre sans aucun cours. Le catalogue (cours, simulations et leurs traductions) se transfère d'une instance à l'autre depuis le Studio, menu **Catalogue** :

1. sur l'instance source (par exemple le staging) : « Exporter tout le catalogue » télécharge un fichier JSON ;
2. sur la nouvelle instance : « Importer un catalogue », vérifier l'aperçu (cours à créer ou à mettre à jour, nombre de traductions), puis « Importer ».

Les cours gardent leur statut (publié, brouillon) et leurs traductions, avec leur statut (générée, validée). Un cours déjà présent est mis à jour, jamais dupliqué : il est reconnu par son identifiant stable, ou à défaut par son titre et son type. Conserver le dernier export permet de repartir de ce catalogue à chaque nouveau déploiement.

La CLI `sensi` sert aussi à créer le tout premier SUPERADMIN de l'installation, puisqu'aucun ne peut encore en inviter un via l'interface.

## Base historique

Le serveur réutilise les modèles SQLModel du dépôt. Les tables additionnelles sont créées au démarrage. Les tables existantes ne subissent pas d'ALTER automatique.

```bash
DATABASE_URL='postgresql+psycopg2://...' .venv-native/bin/python scripts/check-schema.py
```

Ce contrôle est en lecture seule. Une colonne manquante exige une migration explicite après vérification de la version du schéma. Conserver une sauvegarde et les exports sources.

Depuis `scripts/entrypoint.sh` (point d'entrée de l'image), chaque `migrate-*.py` est exécuté automatiquement au démarrage du conteneur, avant le lancement du serveur, dès que `DATABASE_URL` est défini (ignoré en mode `SENSI_DEMO=true`). Comme chaque script est idempotent (il vérifie l'existence de sa colonne/table avant d'agir), les relancer à chaque déploiement ne fait rien sur une base déjà à jour et applique uniquement ce qui manque sur une base en retard — aucune étape manuelle n'est donc nécessaire après un déploiement normal.

`scripts/` reste inclus dans l'image (`docker compose exec app python scripts/check-schema.py`, ou un terminal Coolify) pour un contrôle ou une migration ponctuelle manuelle si besoin.

## Emails et rappels

Le traitement horaire est actif dans l'installation PostgreSQL autonome. Il crée les notifications/rappels dus et purge les journaux âgés de plus de 365 jours. Une relance est limitée à une fois sur sept jours pour un même utilisateur et cours.

Deux fournisseurs d'envoi sont pris en charge, choisis par `api/mail.py` sans configuration supplémentaire :

- **Resend** (prioritaire) : définir `RESEND_API_KEY` (clé secrète, jamais commitée, jamais exposée au frontend) et, optionnellement, `SENSI_MAIL_FROM` (ex. `Waresens <contact@votredomaine.com>`, avec un domaine/expéditeur déjà vérifié dans Resend). Dès que `RESEND_API_KEY` est présente, elle prend le pas sur le SMTP ci-dessous.
- **SMTP** (repli) : utilisé uniquement si `RESEND_API_KEY` est absente. Exige `SENSI_SMTP_ENABLED=true` ainsi que host, port, utilisateur, mot de passe et expéditeur (`SENSI_SMTP_FROM`, repris par `SENSI_MAIL_FROM` s'il est aussi défini). STARTTLS est activé par `SENSI_SMTP_TLS=true`.

Sans aucun des deux, la boîte d'envoi admin (Paramètres → Relances et file d'envoi) affiche les messages et liens en clair pour récupération manuelle (essais locaux, invitation, réinitialisation).

Les emails transactionnels (invitation d'un compte, réinitialisation de mot de passe) sont envoyés immédiatement à la création de la ligne dans la file, si un fournisseur est configuré. Les rappels de progression restent en file et sont envoyés par lot, manuellement (bouton admin) ou automatiquement par le traitement horaire — chaque organisation dispose de sa propre file, un administrateur ne peut jamais déclencher l'envoi de la file d'une autre organisation.

Chaque utilisateur choisit sa fréquence de rappels par email dans son profil (Toutes / Urgentes uniquement / Aucune) ; cette préférence n'affecte jamais les emails transactionnels.

Les tests n'activent jamais Resend ni SMTP et n'envoient rien à des destinataires réels.

## Modèle local

Installer et gérer Ollama dans votre infrastructure, puis définir `SENSI_OLLAMA_URL` et `SENSI_OLLAMA_MODEL`. Le serveur doit être joignable depuis le conteneur API. Avec Docker Desktop, un modèle installé sur la machine hôte peut être joignable via `http://host.docker.internal:11434`, selon sa configuration réseau.

L'application ne lance ni téléchargement ni service de modèle automatiquement. Sans configuration, les fonctionnalités IA indiquent leur indisponibilité ; toute la création manuelle de cours reste utilisable.

## Exploitation

La limite de connexion intégrée s'applique dans un processus ; pour plusieurs instances, ajouter un contrôle partagé au proxy. Les uploads sont limités à 500 MiB et contrôlés par extension/signature. Une analyse antivirus des fichiers et une politique de sauvegarde restent des choix d'infrastructure.

Les exemples de contenu servent à la démonstration : relire et adapter les procédures avant affectation réelle.

