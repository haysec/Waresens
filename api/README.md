# API autonome Waresens

FastAPI sert l’application React sous `/learn/`, les médias locaux et les routes `/api/native`. Le serveur Reflex n’est plus nécessaire pour ces parcours. L’API réutilise les modèles SQLModel existants et ajoute ses tables de progression, de sessions, de notifications et de gestion. Les exports Captivate/Rise restent sur disque et ne sont ni exécutés ni réécrits.

## Démarrage et données

Depuis la racine, installer `requirements-api.txt` dans un environnement virtuel et construire `frontend/` (`npm ci`, puis `npm run build`). Pour une démonstration locale :

```sh
.venv-native/bin/python -m api.demo --port 8001
```

Ouvrir `http://127.0.0.1:8001/learn/`. Tous les comptes de démonstration utilisent le mot de passe `SensiDemo!2026` :

| Compte | Rôle |
| --- | --- |
| `demo@sensiapp.local` | Collaborateur |
| `admin@sensiapp.local` | Administrateur |
| `manager@sensiapp.local` | Manager |
| `samir@sensiapp.local`, `lea@sensiapp.local` | Autres collaborateurs de l’équipe |

Ce lanceur utilise explicitement SQLite (`.demo/sensiapp.sqlite3`) et une clé persistée dans `.demo/session.key`. `SENSI_DATA_DIR` permet de choisir un autre répertoire local. La variable de production `DATABASE_URL` est ignorée et le seed refuse les moteurs autres que SQLite. `--seed-only` prépare les données sans démarrer le serveur. Les cinq cours et quinze modules de `content/native_examples.json`, les affectations et les comptes sont ajoutés sans effacer une démonstration existante.

Pour l’application autonome en production :

```sh
.venv-native/bin/python -m api.serve
```

Configurer `DATABASE_URL` et une `SENSI_SECRET_KEY` aléatoire d’au moins 32 caractères. Le processus n’importe pas `rxconfig.py`. Le lanceur crée les tables absentes pour une installation neuve, sans changer les colonnes existantes. Le contrôle `api/schema_check.py` refuse un schéma historique incomplet avec un diagnostic ; il ne migre pas silencieusement les données. Le premier administrateur est créé uniquement selon les variables explicites de `api/bootstrap.py`, documentées dans le README racine. Le mode `SENSI_DEMO=true` d’`api.serve` crée une base SQLite isolée `demo.sqlite3` dans `SENSI_DATA_DIR` et ignore la connexion de production.

La factory `api.main:create_app` reste utilisable directement. Par défaut elle ajoute seulement les tables de cette API à une base dont les tables historiques existent déjà. `create_tables=True` active la création de l’ensemble des tables absentes. Les opérations DDL nécessitent un compte adapté ou une création préalable par le processus de migration de l’organisation.

`SENSI_COOKIE_SECURE=true` est la valeur par défaut. Utiliser HTTPS en production ; `false` est réservé au développement HTTP local. `api.serve` accepte les en-têtes du reverse proxy uniquement depuis `SENSI_FORWARDED_ALLOW_IPS` (défaut : `127.0.0.1`). Faire servir React, API et médias sous la même origine. `GET /` redirige vers `/learn/` ; `GET /api/native/health` vérifie réellement la connexion à la base.

## Authentification et autorisations

La connexion React crée un cookie HttpOnly `sensi_native_session`, SameSite=Lax. Un ancien cookie Reflex `sensi_token` est accepté avec la même clé et prioritaire ; une connexion native efface ce cookie historique. Le rôle et l’état actif sont vérifiés dans la base à chaque requête. La déconnexion révoque les sessions du compte et efface les deux cookies. Un changement ou une réinitialisation de mot de passe révoque aussi les sessions ; une modification administrative du mot de passe ou de l’adresse email invalide les anciens liens de réinitialisation/invitation.

Chaque écriture demande `X-Sensi-Request: 1` et les cookies `credentials: same-origin`. Les origines étrangères sont rejetées, sans CORS ouvert. Les réponses API portent `Cache-Control: no-store`. Les mots de passe exigent au moins 12 caractères et au plus 72 octets UTF-8. Les connexions et réinitialisations sont limitées par IP et identité, avec HTTP 429. Ce limiteur est local au processus et borné en mémoire ; prévoir une limitation partagée au reverse proxy pour un déploiement à plusieurs workers.

Le **catalogue partagé** appartient à l’organisation `default` : seul le superadmin le modifie, via `/studio`. Chaque admin d’organisation utilise les mêmes routes `/studio` pour **ses propres cours** (cours, simulations, examens, traductions, export/import JSON), privés à son organisation ; le catalogue lui est accessible en lecture (`/studio/catalog`) et peut être dupliqué. Un admin de l’organisation `default` ne crée pas de cours. Les apprenants reçoivent le catalogue publié et les cours publiés de leur organisation, selon les mêmes niveaux et exceptions. Le quota `max_courses` et l’option `simulations_enabled` de l’organisation s’appliquent. Le superadmin ne voit que le nombre de cours créés par chaque organisation.

Chaque équipe a un niveau fixe — Essentiel (1), Renforcé (2) ou Avancé (3) — et chaque cours aussi. Les niveaux sont cumulatifs : une équipe reçoit automatiquement tous les cours publiés de niveau inférieur ou égal au sien. Un collaborateur (`User.team_id`) reçoit les cours de son équipe ; un manager (`platform_team_managers`) n’est pas compté comme collaborateur des équipes qu’il supervise mais reçoit les cours de chacune, donc ceux du niveau maximal. Les attributions sont calculées, jamais dupliquées. Des exceptions (`/admin/exceptions`) ajoutent ou retirent un cours pour une équipe ou une personne sans changer le niveau ; un manager peut attribuer un cours avec échéance à un collaborateur, parmi les cours de l’équipe de ce collaborateur uniquement. Un utilisateur sans équipe ni supervision ne reçoit aucun cours. Les managers accèdent uniquement aux collaborateurs des équipes qu’ils supervisent (`?team_id=` pour en choisir une). L’administration est réservée au rôle `admin`. Les écritures de profil, notifications, progression et marque-pages portent sur l’utilisateur authentifié ; aucun identifiant utilisateur fourni par le client ne remplace cette identité.

## Routes principales

Les schémas détaillés et les contraintes de validation figurent dans `/docs` et `/openapi.json`. Les collections JSON sont enveloppées (`{courses:[]}`, `{users:[]}`, etc.).

| Domaine | Routes sous `/api/native` |
| --- | --- |
| Connexion | `POST /login`, `GET /me`, `POST /logout` |
| Profil | `GET/PATCH /profile`, `POST /profile/password` |
| Réinitialisation | `POST /password-reset/request`, `POST /password-reset/confirm` |
| Apprentissage | `GET /courses`, `GET /modules`, `GET /modules/{id}` |
| Suivi | `PATCH /modules/{id}/progress`, `POST /modules/{id}/submit` |
| Reprise vidéo | `GET/PATCH /modules/{id}/media-progress` |
| Historique | `GET /history`, `GET /courses/{id}/certificate` |
| Notifications | `GET /notifications`, `POST /notifications/{id}/read` |
| Branding public | `GET /brand` |
| Comptes | CRUD `/admin/users`, CSV `/admin/users/template.csv`, `POST /admin/users/import` |
| Organisation | CRUD `/admin/teams` (niveau + managers), `/admin/assignments` (échéances par équipe), `/admin/exceptions` |
| Manager | `GET /manager/dashboard?team_id=` (dont « Mes formations »), `GET /manager/members?team_id=`, `GET/POST /manager/members/{id}/courses`, `DELETE /manager/members/{id}/courses/{course_id}` |
| Studio (superadmin et admin) | CRUD `/studio/courses`, `/studio/courses/{id}/modules`, `/studio/modules/{id}`, `GET /studio/catalog`, `POST /studio/courses/{id}/duplicate` |
| Publication | `POST /studio/courses/{id}/publish`, `/archive`, `/restore`, `/reorder` |
| Aperçu et échange | `GET /studio/modules/{id}/preview`, `GET /studio/courses/{id}/export`, `POST /studio/courses/import`, `GET/POST /superadmin/catalog/{export,import}` (catalogue complet) |
| Banque de quiz | CRUD `/studio/questions`, `/studio/questions/{id}/versions`, import et modèle CSV |
| Reporting | `/admin/dashboard`, `/manager/dashboard`, `/manager/members`, `/manager/report.csv`, `/manager/report.pdf` |
| Relances | `POST /manager/reminders`, `POST /admin/reminders/run` |
| Paramètres | `GET/PATCH /admin/config`, `GET /admin/logs`, `/admin/logs/export.csv` |
| Emails | `GET /admin/outbox`, `POST /admin/outbox/dispatch`, `GET /admin/email-templates`, `PUT /admin/email-templates/{type}` |
| Fichiers | `POST /admin/uploads` (multipart), `GET /media/{uuid}/{filename}` |
| Connexion IA (superadmin et admin) | `GET/PUT/DELETE /integration`, `POST /integration/test`, `POST /integration/{course-draft,simulation-draft,exam-draft,exam-drafts}`, `POST /integration/translations/{generate,generate-all}`, `GET /integration/jobs/{id}` |
| SSO | `GET /sso/providers` (public), `GET /sso/{microsoft,google}/start`, `GET /sso/{provider}/callback`, `GET/PUT /admin/sso` |
| Phishing | `GET/POST /superadmin/phishing/domains`, `POST /superadmin/phishing/templates/defaults`, CRUD `/studio/phishing/templates` (+ `/library`, `/preview`), `GET/POST /admin/phishing/campaigns`, `GET /admin/phishing/campaigns/{id}`, `POST …/{id}/cancel`, pages publiques `/s/{jeton}` (lien, `o.gif`, `c`, `submit`, `learn`) |

Les imports CSV proposent une validation préalable avec `{csv,dry_run:true,allow_partial:false}`. Les erreurs indiquent la ligne concernée. Les exports CSV neutralisent les préfixes de formules. Les suppressions de cours/modules ayant un historique sont refusées ; l’archivage conserve les données.

L’export de cours utilise `schema_version:2` et inclut les questions de banque attachées dans `modules[].questions[]`, en français (langue canonique), avec réponses, points, niveau et explications ; les traductions ne sont pas incluses dans l’export et se régénèrent après import. L’import accepte les versions 1 et 2, remappe les identifiants, valide tous les modules et crée toujours des brouillons. Les URLs de médias sont conservées ; un transfert vers une autre installation nécessite aussi le transfert des médias.

## Contenus, score et reprise

Les types pris en charge sont `learning_blocks`, `phishing_sim`, `interactive_slides`, `article`, `video` et `pdf`. Les blocs natifs couvrent texte, vidéo, PDF, choix unique/multiple, vrai/faux, scénario et cartes recto-verso. Les formats JSON d’auteur et les transformations publiques sont décrits dans `api/learning_schema.py` et `api/content.py`. Une question attachée à un article, PDF, vidéo ou module de blocs participe au même calcul serveur. Les anciens formats phishing/diapositives utilisent leurs exercices internes.

Les interactions informatives facultatives `accordion`, `tabs` et `carousel` appartiennent au même schéma `learning_blocks`, version 2. Elles utilisent `items` avec les panneaux suivants, rédigés en français (langue canonique) :

```json
{
  "id": "verification",
  "kind": "accordion",
  "title": "Vérifier une demande",
  "items": [
    {
      "id": "canal-connu",
      "title": "Utiliser un canal connu",
      "body": "Contactez votre interlocuteur avec les coordonnées déjà enregistrées."
    }
  ]
}
```

Chaque panneau exige un identifiant stable de 1 à 64 caractères (`A–Z`, `a–z`, chiffres, `_`, `-`), unique dans son bloc. Le titre et le corps sont obligatoires et non vides : titres de 255 caractères maximum, corps de 12 000 caractères maximum. Un accordéon contient de 1 à 20 panneaux ; les onglets et le carrousel en contiennent de 2 à 20. Le corps introductif du bloc reste facultatif. Les cartes recto-verso conservent leur format `cards` existant, chaque carte ayant désormais un `id` stable.

La projection apprenant ne transmet que `items:[{id,title,body}]` dans la langue demandée (repli automatique sur le français si la traduction est absente ou incomplète) et `ack_id:"ack:<block.id>"`. Ouvrir un panneau, changer d’onglet ou parcourir le carrousel ne valide pas le module : l’acquittement explicite du bloc reste requis à la soumission. Ces trois interactions ne rapportent aucun point et n’ajoutent aucune correction au résultat. Leur ajout est facultatif ; les anciens documents, leur projection publique et leur version de contenu restent inchangés tant que leur JSON source ne change pas.

Un cours contenant un module non pris en charge (par exemple `html5`) ou invalide est entièrement exclu du catalogue des collaborateurs et de la délivrance de certificats. L’administration conserve le cours, ses fichiers et son statut, et affiche `compatible`, `issues` et `requires_conversion`. Le contenu doit être recréé dans un format pris en charge avant publication. La publication valide toutes les leçons en français (langue source) ; la fraîcheur des traductions se suit séparément via le statut de chaque traduction (`missing`/`generated`/`reviewed`/`outdated`) et n’empêche jamais la publication.

Les lectures acceptent `?lang=` avec n’importe quel code parmi ceux listés dans `api.content.SUPPORTED_LANGUAGES` (30 et plus), avec la préférence du compte par défaut et un repli automatique sur le français si la traduction demandée est absente. Le détail d’un module renvoie `content`, `threshold`, `version` et `progress`. Les identifiants de questions sont stables entre les langues. Les bonnes réponses et explications de correction ne figurent pas dans le contenu public avant soumission.

```text
PATCH /modules/{id}/progress
{version, revision, position, answers}
→ {progress:{position,completion_pct,revision,answers,last_result}}

POST /modules/{id}/submit
{version, revision, position, answers, idempotency_key}
→ {progress,result:{score,raw_score,max_score,passed,threshold,feedback,attempt_id}}
```

`answers` remplace le brouillon entier. Les valeurs sont des booléens, indices entiers ou listes d’indices selon la question. Une sauvegarde vide (`answers:{},position:0`) lance une nouvelle pratique et efface le dernier résultat affiché, tout en conservant une complétion déjà acquise pour la même version. Les écritures doivent être sérialisées : une révision ou version périmée reçoit HTTP 409 et nécessite un rechargement.

La soumission exige toutes les réponses et la dernière étape. Chaque bloc de consultation non évalué exige son acquittement `ack:<id>:true`. Les acquittements ne rapportent aucun point : une leçon sans exercice est validée après consultation déclarée, avec `max_score:0`. Les vidéos, PDF et positions mémorisées ne prouvent ni le visionnage intégral ni une surveillance de l’apprenant.

Le serveur applique `GlobalConfig.min_pass_score`. Un échec laisse une leçon non terminée à 90 % ; seule une réussite la porte à 100 %. Les moyennes des tableaux de bord excluent les leçons sans évaluation et valent `null` lorsqu’aucun score évalué n’existe. Les résultats sont corrigés côté serveur et les explications sont localisées lors de la reprise.

Utiliser un nouvel UUID `idempotency_key` par tentative intentionnelle. Une répétition du même envoi restitue son résultat sans dupliquer l’historique ; le même identifiant avec d’autres réponses est refusé. Tentative, progression native, historique `QuizAttempt`, suivi `Progress` et notification éventuelle sont écrits dans une transaction. Les révisions protègent les écritures concurrentes entre onglets.

Les changements de contenu, de traduction ou de quiz attaché modifient la version et invalident le brouillon et la réussite correspondants ; les tentatives historiques restent consultables. Les pourcentages historiques Reflex ne sont pas transformés automatiquement en nouvelles preuves de réussite. La première activité native synchronise le suivi historique sur le suivi natif ; la simple consultation du catalogue ne réécrit pas les anciens pourcentages.

La reprise vidéo utilise une table distincte : `GET /modules/{id}/media-progress` renvoie `{version,bookmarks:[{block_id,seconds}]}` ; `PATCH` accepte `{version,block_id,seconds}`. Le temps est borné de 0 à 86 400 secondes et isolé par utilisateur, module, bloc, langue et version. Il ne modifie jamais les réponses, scores ou pourcentages.

Un certificat exige la réussite de tous les modules accessibles dans leur version courante. Le PDF présente le nom, le cours, l’entreprise, un logo local optionnel, la date et la moyenne des évaluations. La preuve est la dernière tentative réussie de chaque module/version, indépendamment d’une reprise ou d’un échec de pratique ultérieur. Les modules sans quiz sont exclus de cette moyenne.

## Médias, notifications et exploitation

`SENSI_UPLOAD_DIR` contient les uploads locaux (PDF, MP4, WebM, PNG, JPEG, WebP), limités à 500 Mio avec contrôle d’extension et de signature. Les noms de stockage sont générés, les chemins résolus restent dans ce répertoire. Leur lecture exige une session et, hors administration, une référence dans un cours publié accessible ou le logo de configuration. Les vidéos et PDF acceptent les requêtes Range. Les exemples fournis sont servis sous `/media/native/{filename}` avec authentification. Aucun stockage cloud n’est obligatoire.

Les invitations, liens de réinitialisation, affectations, relances et certificats alimentent les notifications internes et une outbox consultable uniquement par l’administration. Les tokens de réinitialisation sont hachés dans le compte et consommables une seule fois ; leur lien utilisable apparaît dans l’outbox administrative pour livraison. Ils ne figurent pas dans les réponses publiques de réinitialisation ni dans les journaux. `SENSI_PUBLIC_URL` définit l’origine des liens.

`api.serve` active par défaut `SENSI_REMINDERS_ENABLED=true` en production. La maintenance horaire sélectionne les échéances J−7, J−1, J0 et dépassées, en respectant un délai minimal de sept jours entre deux relances du même cours/collaborateur. Les managers reçoivent aussi une notification des retards. Les journaux d’activité de plus de 365 jours sont purgés. La factory seule et les tests désactivent cette tâche par défaut.

Les emails restent en attente tant que `SENSI_SMTP_ENABLED` n’est pas explicitement `true`. L’envoi requiert aussi `SENSI_SMTP_HOST`; les paramètres optionnels sont `SENSI_SMTP_PORT` (587), `SENSI_SMTP_TLS` (true), `SENSI_SMTP_USER`, `SENSI_SMTP_PASSWORD`, `SENSI_SMTP_FROM`. La maintenance ou l’action administrative traite au plus 25 messages par lot. Un serveur SMTP n’est pas nécessaire pour la démonstration ni pour les notifications internes.

Les modèles FR/EN `invitation`, `password_reset`, `reminder_7d`, `reminder_1d`, `reminder_overdue`, `manager_nudge` et `certificate` sont utilisés lors de la mise en file. Les variables disponibles sont `{{user_name}}`, `{{email}}`, `{{course_title}}`, `{{deadline}}`, `{{score}}`, `{{login_url}}`. Un modèle d’invitation/réinitialisation doit conserver `{{login_url}}`. Modifier un modèle agit sur les prochains messages, pas ceux déjà en file.

L’assistant local optionnel est enregistré depuis `api/assistance.py` ; sa configuration et le lancement Docker sont décrits dans le README racine. Aucun service externe ni clé d’API cloud n’est nécessaire au fonctionnement de la plateforme.

## Vérification

```sh
.venv-native/bin/python -m pytest tests/test_platform.py tests/backend -q
```

Les tests utilisent uniquement des bases SQLite temporaires et couvrent RBAC, accès par équipe, cookies et révocation, réinitialisation à usage unique, limites d’authentification, imports, publication concurrente, médias, confidentialité des corrections, score serveur, reprise multilingue, idempotence, conservation de l’historique, versions et certificats. Aucun email réel ni aucune écriture sur une base de production ne sont nécessaires.
