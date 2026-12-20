# Waresens

Application de cyber-sensibilisation autonome : **React / TypeScript**, **FastAPI**, **PostgreSQL**. Les espaces apprenant, manager et administrateur utilisent la même application et la même session. Aucun LMS, Captivate, Rise ou service IA externe n'est nécessaire au fonctionnement.

## Essayer avec Docker

```bash
docker compose -f compose.demo.yaml up --build -d
```

Ouvrir **http://localhost:8001/learn/**.

| Rôle | Email | Mot de passe de démonstration |
|---|---|---|
| Administrateur | admin@sensiapp.local | SensiDemo!2026 |
| Manager | manager@sensiapp.local | SensiDemo!2026 |
| Apprenant | demo@sensiapp.local | SensiDemo!2026 |

Ce mode crée exclusivement une base SQLite de démonstration dans un volume Docker dédié. Il contient dix cours bilingues, vingt modules, une équipe et ses affectations : les cinq cours initiaux, quatre cours complémentaires sur la gestion des mots de passe et un atelier sur la protection des accès. Il n'utilise jamais DATABASE_URL et ne crée aucun compte de démonstration dans PostgreSQL.

Le port est lié à l'interface locale. Si 8001 est occupé, définir SENSI_PORT, par exemple :

```bash
SENSI_PORT=8010 docker compose -f compose.demo.yaml up --build -d
```

Arrêter avec `docker compose -f compose.demo.yaml down`. Les données sont conservées dans le volume.

## Installation PostgreSQL

Depuis le dossier du projet, générer une configuration locale une seule fois :

```bash
python3 scripts/configure-local.py
docker compose up --build -d
```

Le script crée `.env` avec des secrets aléatoires et refuse d'écraser une configuration existante. L'identifiant et le mot de passe du premier administrateur sont dans `SENSI_ADMIN_EMAIL` et `SENSI_ADMIN_PASSWORD`. Au redémarrage, un mot de passe existant n'est jamais remplacé.

PostgreSQL et les médias utilisent deux volumes persistants. PostgreSQL n'expose pas de port sur la machine hôte. L'API tourne sans privilèges root ; son contrôle de santé vérifie aussi la base.

Pour une exposition publique, utiliser HTTPS, `SENSI_COOKIE_SECURE=true`, une valeur correcte de `SENSI_PUBLIC_URL` et les seules adresses du reverse proxy dans `SENSI_FORWARDED_ALLOW_IPS`. Voir [le guide de déploiement](docs/deployment.md).

## Créer un cours dans l'application

1. Se connecter en administrateur et ouvrir **Studio de cours**.
2. Créer un cours en français et en anglais ; choisir son thème et son niveau.
3. Ajouter et ordonner ses modules.
4. Assembler des blocs : texte mis en forme, vidéo, PDF, QCM simple ou multiple, vrai/faux, mise en situation, tuiles recto-verso, accordéons, onglets et carrousels. Une simulation d'email phishing possède aussi son éditeur.
5. Définir les bonnes réponses et les explications pédagogiques. Les vidéos ont une transcription ; les PDF, un résumé accessible.
6. Prévisualiser, enregistrer, puis publier le cours.
7. L'affecter à une ou plusieurs équipes, avec une échéance et un caractère obligatoire ou facultatif.

Les corrections restent côté serveur avant la soumission. La progression est sauvegardée et les modifications de contenu invalident les résultats qui ne correspondent plus à la version courante. Un certificat est délivré lorsque tous les modules compatibles du cours sont terminés.

Les admins gèrent aussi les utilisateurs et leur import CSV, les équipes (niveau Essentiel/Renforcé/Avancé et managers), les échéances et exceptions de cours, la banque de questions, les paramètres et les journaux d'activité. Les managers consultent uniquement leur périmètre, les indicateurs et les rapports CSV/PDF.

## Les cinq cours d'exemple

| Cours | Exemples d'activités |
|---|---|
| Phishing : repérer les indices, vérifier la demande | Email à analyser, vidéo locale, décisions en situation |
| Protéger ses comptes au quotidien | Mots de passe uniques, MFA, cartes et quiz |
| Déjouer l'ingénierie sociale | Appels inhabituels, demandes pressantes, vérification indépendante |
| Ransomware : prévenir et réagir sans improviser | Prévention, signaux d'alerte, premières actions |
| Données et vie privée : partager avec discernement | Partage, destinataires, outils approuvés et usage de l'IA |

Ces contenus originaux ont été rédigés avec l'IA pendant le développement, puis vérifiés structurellement dans les deux langues. Ils sont éditables dans le studio. Avant un usage interne réel, adapter les contacts, consignes et exemples aux procédures de l'organisation. Voir [contenus et sources](content/README.md).

## Pack Gestion des mots de passe

Quatre cours complémentaires sont inclus : vidéo avec narration locale et sous-titres, quiz de huit questions, mission interactive de six décisions et cartes pratiques. Le pack est bilingue et comporte au total vingt questions et onze cartes. Ses affectations de démonstration sont facultatives, sans échéance. Voir [les contenus et leur import](content/password_management.md).

## Interactions à la carte

Le studio propose des tuiles recto-verso animées, des accordéons, des onglets et des carrousels manuels. Chaque auteur choisit les formats utiles à son cours ; aucun n'est imposé. L'aperçu utilise les mêmes composants que le lecteur, avec clavier, mobile et réduction des animations.

Le cours facultatif **Atelier — Des accès sous contrôle** permet d'essayer ces quatre interactions puis deux décisions évaluées. Les cours existants conservent leurs contenus et progressions ; leurs cartes bénéficient du nouvel affichage. Voir [le guide des interactions](docs/interactive-components.md).

## IA locale facultative

L'éditeur et les exemples fonctionnent sans modèle. Deux façons de préparer d'autres cours :

- **Importer un brouillon JSON** produit par une IA, avec contrôle et aperçu avant import.
- Configurer un serveur **Ollama hébergé chez vous**, avec `SENSI_OLLAMA_URL` et `SENSI_OLLAMA_MODEL`.

Le studio peut alors préparer un cours à partir d'un brief ; la sortie doit respecter le schéma et reste à relire/importer. L'IA ne publie rien. Le même modèle peut servir de tuteur contextuel à l'apprenant et produire une synthèse agrégée pour le manager.

Aucun modèle n'est téléchargé automatiquement. La qualité pédagogique d'un modèle local dépend du modèle choisi et nécessite une revue humaine. Voir [architecture et création de contenus](docs/native-learning.md).

### Connexion IA

Le superadmin (pour le catalogue) et chaque admin d'organisation (pour ses propres cours) configurent **leur propre connexion IA** dans **Paramètres** : un endpoint compatible OpenAI (OpenRouter, OpenAI, Anthropic, Mistral, DeepSeek, Gemini, Ollama, vLLM…), une clé API facultative et un nom de modèle. La clé et les coûts sont ceux de ce compte. Le bouton **Tester** envoie une petite requête réelle avec les valeurs du formulaire, sans rien enregistrer. La clé est chiffrée, jamais renvoyée au navigateur, et effacée si l'endpoint change. Une ancienne configuration OpenRouter est reprise par `scripts/migrate-integration-endpoint.py`, lancé automatiquement au démarrage Docker.

### Connexion SSO

Les collaborateurs peuvent se connecter avec leur compte professionnel **Microsoft** (Entra ID) ou **Google Workspace**. La plateforme possède une application Microsoft et un client Google (variables `SENSI_SSO_*`) ; chaque admin d'organisation active les fournisseurs, limite les domaines et le tenant Microsoft, et peut rendre le SSO obligatoire dans **Paramètres**. Seuls les comptes existants se connectent. Voir [la mise en place](docs/sso.md).

### Simulations de phishing

Les admins lancent des **campagnes de phishing simulé** : modèle de la bibliothèque ou de l'organisation, domaine de simulation, équipes visées, envois étalés sur plusieurs jours, et module de rattrapage assigné automatiquement à qui clique. Le suivi mesure ouvertures, clics confirmés et saisies d'identifiants, sans jamais enregistrer ce qui est tapé ; la personne voit aussitôt une page pédagogique avec les indices. Les emails partent d'un serveur Postfix dédié (`SENSI_PHISHING_SMTP_*`). Voir [la mise en place](docs/phishing.md).

### Cours des organisations

Chaque admin d'organisation dispose d'un **Studio** avec deux onglets : **Mes cours** (cours, simulations et examens privés à son organisation, avec traductions, génération IA et export/import JSON) et **Catalogue partagé** (lecture seule, aperçu, duplication vers « Mes cours »). Les apprenants reçoivent le catalogue et les cours de leur organisation selon les mêmes niveaux. Le superadmin voit seulement le nombre de cours créés par organisation. La centralisation historique du catalogue (`scripts/migrate-centralize-catalog.py`) ne s'exécute plus qu'une fois par base, pour ne jamais déplacer les cours des organisations.

## Langues

L'interface existe en 13 langues (français, anglais, espagnol, allemand, italien, portugais, néerlandais, polonais, roumain, arabe de droite à gauche, chinois simplifié, japonais, russe). Chaque utilisateur choisit sa langue d'interface et, s'il le souhaite, une autre langue pour ses formations. Le français est la langue source : un texte non traduit s'affiche en français. Le français et l'anglais sont complets ; les autres langues se remplissent avec `scripts/translate-locales.py`. Voir [langues et traductions](docs/i18n.md).

## Invitations et rappels

Les notifications fonctionnent dans l'application. Les emails sont placés dans une boîte d'envoi administrateur. L'envoi SMTP est désactivé par défaut : il faut configurer explicitement les variables `SENSI_SMTP_*`. Les invitations et liens de réinitialisation sont consultables dans cette boîte pour les essais locaux.

Dans le serveur PostgreSQL autonome, un traitement horaire prépare les rappels dus et applique un plafond d'une relance par personne et cours sur sept jours. Les envois restent conditionnés à l'activation du SMTP. Aucun email réel n'est envoyé par les tests.

## Développement sans Docker

Sous Linux / WSL, Python 3.12+ et Node 22.12+ :

```bash
python3 -m venv .venv-native
.venv-native/bin/pip install -r requirements-api.lock
cd frontend
npm ci
npm run build
cd ..
.venv-native/bin/python -m api.demo --port 8001
```

Pour le développement React, laisser l'API active puis lancer `npm run dev` dans `frontend/` ; Vite relaie les requêtes API et les médias sur la même origine. Sur ce poste, Node Linux est également disponible dans `.tools/node-v24.15.0-linux-x64/bin`.

## Vérification et reprise des données

```bash
.venv-native/bin/python -m pytest tests
cd frontend
npm test
npm run build
```

Le scénario navigateur complet est dans `scripts/verify-platform.mjs`. Il requiert Playwright/Chrome et une instance de démonstration locale. Voir [les vérifications](docs/verification.md).

Les modèles historiques sont réutilisés ; de nouvelles tables stockent les fonctions natives. Avant de brancher une base existante, travailler sur une copie sauvegardée et lancer `scripts/check-schema.py` avec son DATABASE_URL. Le contrôle ne change aucune donnée. Le démarrage crée les tables absentes, mais n'effectue pas d'ALTER implicite sur les tables existantes.

L'ancienne application Reflex a été retirée du dépôt ; ses tables restent lisibles par l'API. Les exports tiers ne sont pas convertis automatiquement. Les cours dont les contenus ne sont pas compatibles sont signalés aux admins pour reconstruction ; leurs fichiers et historiques sont conservés. Voir [la couverture de migration](docs/migration-coverage.md).




## Périmètre du dépôt

Le dépôt comprend l’application React/API, les fichiers Docker, les tests, les cours d’exemple et leurs médias natifs. Les mots de passe présents dans la documentation sont uniquement ceux de la démonstration locale explicite.

Les configurations réelles, bases de données, uploads, résultats d’apprenants, environnements locaux et caches sont exclus de Git. Les anciens exports Captivate/Rise sous `assets/modules_formation/` restent dans l’espace de travail d’origine ; ils ne sont pas nécessaires à la version native et ne sont pas inclus dans ce dépôt.

## Licence

Waresens est distribué sous licence **GNU Affero General Public License v3.0** (AGPL-3.0-only) : voir [LICENSE](LICENSE).
Toute personne qui modifie Waresens et le met à disposition d'utilisateurs à travers un réseau (par exemple en SaaS)
doit publier le code source de sa version modifiée sous la même licence.

Pour un usage hors de ces conditions (intégration dans un produit propriétaire, hébergement sans publication des
modifications), une **licence commerciale** est disponible : contact@waresens.com.

Le nom et le logo « Waresens » ne sont pas couverts par la licence du code.
