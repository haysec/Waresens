# Waresens standalone API

FastAPI serves the React application under `/learn/`, local media files and the `/api/native` routes. The Reflex server is no longer needed for these flows. The API reuses the existing SQLModel models and adds its own tables for progress, sessions, notifications and management. Captivate/Rise exports stay on disk and are neither executed nor rewritten.

## Startup and data

From the repository root, install `requirements-api.txt` in a virtual environment and build `frontend/` (`npm ci`, then `npm run build`). For a local demo:

```sh
.venv-native/bin/python -m api.demo --port 8001
```

Open `http://127.0.0.1:8001/learn/`. All demo accounts use the password `SensiDemo!2026`:

| Account | Role |
| --- | --- |
| `demo@sensiapp.local` | Learner |
| `admin@sensiapp.local` | Admin |
| `manager@sensiapp.local` | Manager |
| `samir@sensiapp.local`, `lea@sensiapp.local` | Other learners on the team |

This launcher explicitly uses SQLite (`.demo/sensiapp.sqlite3`) and a key persisted in `.demo/session.key`. `SENSI_DATA_DIR` selects a different local directory. The production `DATABASE_URL` variable is ignored, and the seed refuses any engine other than SQLite. `--seed-only` prepares the data without starting the server. The five courses and fifteen modules from `content/native_examples.json`, the assignments and the accounts are added without erasing an existing demo.

For the standalone application in production:

```sh
.venv-native/bin/python -m api.serve
```

Configure `DATABASE_URL` and a random `SENSI_SECRET_KEY` of at least 32 characters. The process does not import `rxconfig.py`. The launcher creates missing tables for a fresh installation without changing existing columns. The `api/schema_check.py` check rejects an incomplete legacy schema with a diagnostic; it never migrates data silently. The first admin is created only from the explicit variables in `api/bootstrap.py`, documented in the root README. The `SENSI_DEMO=true` mode of `api.serve` creates an isolated SQLite database `demo.sqlite3` in `SENSI_DATA_DIR` and ignores the production connection.

The `api.main:create_app` factory can still be used directly. By default it only adds this API's tables to a database whose legacy tables already exist. `create_tables=True` enables creation of all missing tables. DDL operations require a suitably privileged account, or the tables must be created beforehand by the organization's migration process.

`SENSI_COOKIE_SECURE=true` is the default. Use HTTPS in production; `false` is reserved for local HTTP development. `api.serve` only accepts reverse proxy headers from `SENSI_FORWARDED_ALLOW_IPS` (default: `127.0.0.1`). Serve React, the API and media from the same origin. `GET /` redirects to `/learn/`; `GET /api/native/health` actually checks the database connection.

## Authentication and authorization

Signing in through React creates an HttpOnly `sensi_native_session` cookie, SameSite=Lax. A legacy Reflex `sensi_token` cookie is accepted with the same key and takes precedence; a native sign-in clears that legacy cookie. Role and active status are checked against the database on every request. Signing out revokes the account's sessions and clears both cookies. A password change or reset also revokes sessions; an admin change of the password or email address invalidates previous reset/invitation links.

Every write requires `X-Sensi-Request: 1` and `credentials: same-origin` cookies. Foreign origins are rejected, with no open CORS. API responses carry `Cache-Control: no-store`. Passwords must be at least 12 characters and at most 72 UTF-8 bytes. Sign-ins and resets are rate-limited per IP and identity, returning HTTP 429. This limiter is local to the process and bounded in memory; set up shared rate limiting at the reverse proxy for a multi-worker deployment.

The **shared catalog** belongs to the `default` organization: only the superadmin edits it, through `/studio`. Each organization admin uses the same `/studio` routes for **their own courses** (courses, simulations, exams, translations, JSON export/import), private to their organization; the catalog is readable to them (`/studio/catalog`) and can be duplicated. An admin of the `default` organization does not create courses. Learners receive the published catalog and their organization's published courses, according to the same levels and exceptions. The organization's `max_courses` quota and `simulations_enabled` option apply. The superadmin only sees the number of courses created by each organization.

Each team has a fixed level — Essential (1), Reinforced (2) or Advanced (3) — and so does each course. Levels are cumulative: a team automatically receives all published courses with a level lower than or equal to its own. A learner (`User.team_id`) receives their team's courses; a manager (`platform_team_managers`) is not counted as a member of the teams they supervise but receives the courses of each one, and therefore those of the highest level. Assignments are computed, never duplicated. Exceptions (`/admin/exceptions`) add or remove a course for a team or a person without changing the level; a manager can assign a course with a deadline to a learner, but only among the courses of that learner's team. A user with no team and no supervision receives no courses. Managers only access the learners of the teams they supervise (`?team_id=` to pick one). Administration is restricted to the `admin` role. Profile, notification, progress and bookmark writes apply to the authenticated user; no user identifier supplied by the client overrides that identity.

## Main routes

Detailed schemas and validation constraints are available at `/docs` and `/openapi.json`. JSON collections are wrapped (`{courses:[]}`, `{users:[]}`, etc.).

| Area | Routes under `/api/native` |
| --- | --- |
| Sign-in | `POST /login`, `GET /me`, `POST /logout` |
| Profile | `GET/PATCH /profile`, `POST /profile/password` |
| Password reset | `POST /password-reset/request`, `POST /password-reset/confirm` |
| Learning | `GET /courses`, `GET /modules`, `GET /modules/{id}` |
| Tracking | `PATCH /modules/{id}/progress`, `POST /modules/{id}/submit` |
| Video resume | `GET/PATCH /modules/{id}/media-progress` |
| History | `GET /history`, `GET /courses/{id}/certificate` |
| Notifications | `GET /notifications`, `POST /notifications/{id}/read` |
| Public branding | `GET /brand` |
| Accounts | CRUD `/admin/users`, CSV `/admin/users/template.csv`, `POST /admin/users/import` |
| Organization | CRUD `/admin/teams` (level + managers), `/admin/assignments` (per-team deadlines), `/admin/exceptions` |
| Manager | `GET /manager/dashboard?team_id=` (including "My courses"), `GET /manager/members?team_id=`, `GET/POST /manager/members/{id}/courses`, `DELETE /manager/members/{id}/courses/{course_id}` |
| Studio (superadmin and admin) | CRUD `/studio/courses`, `/studio/courses/{id}/modules`, `/studio/modules/{id}`, `GET /studio/catalog`, `POST /studio/courses/{id}/duplicate` |
| Publishing | `POST /studio/courses/{id}/publish`, `/archive`, `/restore`, `/reorder` |
| Preview and exchange | `GET /studio/modules/{id}/preview`, `GET /studio/courses/{id}/export`, `POST /studio/courses/import`, `GET/POST /superadmin/catalog/{export,import}` (full catalog) |
| Quiz bank | CRUD `/studio/questions`, `/studio/questions/{id}/versions`, CSV import and template |
| Reporting | `/admin/dashboard`, `/manager/dashboard`, `/manager/members`, `/manager/report.csv`, `/manager/report.pdf` |
| Reminders | `POST /manager/reminders`, `POST /admin/reminders/run` |
| Settings | `GET/PATCH /admin/config`, `GET /admin/logs`, `/admin/logs/export.csv` |
| Emails | `GET /admin/outbox`, `POST /admin/outbox/dispatch`, `GET /admin/email-templates`, `PUT /admin/email-templates/{type}` |
| Files | `POST /admin/uploads` (multipart), `GET /media/{uuid}/{filename}` |
| AI connection (superadmin and admin) | `GET/PUT/DELETE /integration`, `POST /integration/test`, `POST /integration/{course-draft,simulation-draft,exam-draft,exam-drafts}`, `POST /integration/translations/{generate,generate-all}`, `GET /integration/jobs/{id}` |
| SSO | `GET /sso/providers` (public), `GET /sso/{microsoft,google}/start`, `GET /sso/{provider}/callback`, `GET/PUT /admin/sso` |
| Phishing | `GET/POST /superadmin/phishing/domains`, `POST /superadmin/phishing/templates/defaults`, CRUD `/studio/phishing/templates` (+ `/library`, `/preview`), `GET/POST /admin/phishing/campaigns`, `GET /admin/phishing/campaigns/{id}`, `POST …/{id}/cancel`, public pages `/s/{token}` (link, `o.gif`, `c`, `submit`, `learn`) |

CSV imports offer prior validation with `{csv,dry_run:true,allow_partial:false}`. Errors indicate the affected line. CSV exports neutralize formula prefixes. Deleting courses/modules that have history is refused; archiving preserves the data.

Course export uses `schema_version:2` and includes the attached bank questions in `modules[].questions[]`, in French (the canonical language), with answers, points, level and explanations; translations are not included in the export and are regenerated after import. Import accepts versions 1 and 2, remaps identifiers, validates all modules and always creates drafts. Media URLs are preserved; moving to another installation also requires transferring the media files.

## Content, scoring and resume

Supported types are `learning_blocks`, `phishing_sim`, `interactive_slides`, `article`, `video` and `pdf`. Native blocks cover text, video, PDF, single/multiple choice, true/false, scenario and flashcards. The authoring JSON formats and the public transformations are described in `api/learning_schema.py` and `api/content.py`. A question attached to an article, PDF, video or block module takes part in the same server-side calculation. The legacy phishing/slide formats use their internal exercises.

The optional informational interactions `accordion`, `tabs` and `carousel` belong to the same `learning_blocks` schema, version 2. They use `items` with the following panels, written in French (the canonical language):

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

Each panel requires a stable identifier of 1 to 64 characters (`A–Z`, `a–z`, digits, `_`, `-`), unique within its block. Title and body are required and non-empty: titles up to 255 characters, bodies up to 12,000 characters. An accordion contains 1 to 20 panels; tabs and carousels contain 2 to 20. The block's introductory body remains optional. Flashcards keep their existing `cards` format, with each card now having a stable `id`.

The learner projection only exposes `items:[{id,title,body}]` in the requested language (automatically falling back to French if the translation is missing or incomplete) and `ack_id:"ack:<block.id>"`. Opening a panel, switching tabs or browsing the carousel does not complete the module: explicit acknowledgment of the block is still required on submission. These three interactions award no points and add no feedback to the result. Adding them is optional; existing documents, their public projection and their content version remain unchanged as long as their source JSON does not change.

A course containing an unsupported (for example `html5`) or invalid module is entirely excluded from the learner catalog and from certificate issuance. Administration keeps the course, its files and its status, and displays `compatible`, `issues` and `requires_conversion`. The content must be rebuilt in a supported format before publishing. Publishing validates all lessons in French (the source language); translation freshness is tracked separately through each translation's status (`missing`/`generated`/`reviewed`/`outdated`) and never blocks publishing.

Reads accept `?lang=` with any code listed in `api.content.SUPPORTED_LANGUAGES` (30 or more), defaulting to the account's preference and automatically falling back to French if the requested translation is missing. Module details return `content`, `threshold`, `version` and `progress`. Question identifiers are stable across languages. Correct answers and feedback explanations are not included in public content before submission.

```text
PATCH /modules/{id}/progress
{version, revision, position, answers}
→ {progress:{position,completion_pct,revision,answers,last_result}}

POST /modules/{id}/submit
{version, revision, position, answers, idempotency_key}
→ {progress,result:{score,raw_score,max_score,passed,threshold,feedback,attempt_id}}
```

`answers` replaces the whole draft. Values are booleans, integer indices or lists of indices depending on the question. An empty save (`answers:{},position:0`) starts a new practice run and clears the last displayed result, while keeping any completion already earned for the same version. Writes must be serialized: a stale revision or version receives HTTP 409 and requires a reload.

Submission requires all answers and the last step. Each non-graded viewing block requires its acknowledgment `ack:<id>:true`. Acknowledgments award no points: a lesson without exercises is completed once viewing is declared, with `max_score:0`. Videos, PDFs and saved positions prove neither full viewing nor any monitoring of the learner.

The server applies `GlobalConfig.min_pass_score`. A failure leaves an unfinished lesson at 90%; only a pass brings it to 100%. Dashboard averages exclude lessons without assessment and are `null` when no graded score exists. Results are graded server-side and explanations are localized when resuming.

Use a new UUID `idempotency_key` for each intentional attempt. Repeating the same submission returns its result without duplicating history; the same identifier with different answers is rejected. The attempt, native progress, `QuizAttempt` history, `Progress` tracking and any notification are written in a single transaction. Revisions protect concurrent writes across browser tabs.

Changes to content, translations or an attached quiz change the version and invalidate the corresponding draft and pass; past attempts remain viewable. Legacy Reflex percentages are not automatically turned into new proof of completion. The first native activity syncs legacy tracking onto native tracking; merely viewing the catalog does not rewrite old percentages.

Video resume uses a separate table: `GET /modules/{id}/media-progress` returns `{version,bookmarks:[{block_id,seconds}]}`; `PATCH` accepts `{version,block_id,seconds}`. Time is bounded from 0 to 86,400 seconds and isolated per user, module, block, language and version. It never changes answers, scores or percentages.

A certificate requires passing all accessible modules in their current version. The PDF shows the name, course, company, an optional local logo, the date and the average assessment score. The proof is the latest passed attempt for each module/version, regardless of any later practice restart or failure. Modules without a quiz are excluded from this average.

## Media, notifications and operations

`SENSI_UPLOAD_DIR` holds local uploads (PDF, MP4, WebM, PNG, JPEG, WebP), limited to 500 MiB with extension and signature checks. Storage names are generated, and resolved paths stay within this directory. Reading them requires a session and, outside administration, a reference in an accessible published course or the configured logo. Videos and PDFs support Range requests. The bundled examples are served under `/media/native/{filename}` with authentication. No cloud storage is required.

Invitations, reset links, assignments, reminders and certificates feed the internal notifications and an outbox viewable only by administration. Reset tokens are hashed on the account and single-use; their usable link appears in the admin outbox for delivery. They do not appear in public reset responses or in logs. `SENSI_PUBLIC_URL` defines the origin of links.

`api.serve` enables `SENSI_REMINDERS_ENABLED=true` by default in production. Hourly maintenance selects deadlines at D−7, D−1, D0 and overdue, respecting a minimum interval of seven days between two reminders for the same course/learner. Managers are also notified of overdue items. Activity logs older than 365 days are purged. The bare factory and the tests disable this task by default.

Emails stay pending as long as `SENSI_SMTP_ENABLED` is not explicitly `true`. Sending also requires `SENSI_SMTP_HOST`; optional settings are `SENSI_SMTP_PORT` (587), `SENSI_SMTP_TLS` (true), `SENSI_SMTP_USER`, `SENSI_SMTP_PASSWORD`, `SENSI_SMTP_FROM`. Maintenance or the admin action processes at most 25 messages per batch. An SMTP server is not needed for the demo or for internal notifications.

The FR/EN templates `invitation`, `password_reset`, `reminder_7d`, `reminder_1d`, `reminder_overdue`, `manager_nudge` and `certificate` are used when queuing. Available variables are `{{user_name}}`, `{{email}}`, `{{course_title}}`, `{{deadline}}`, `{{score}}`, `{{login_url}}`. An invitation/reset template must keep `{{login_url}}`. Editing a template affects future messages, not those already queued.

The optional local assistant is registered from `api/assistance.py`; its configuration and Docker launch are described in the root README. No external service or cloud API key is required for the platform to work.

## Verification

```sh
.venv-native/bin/python -m pytest tests/test_platform.py tests/backend -q
```

The tests use only temporary SQLite databases and cover RBAC, team-based access, cookies and revocation, single-use resets, authentication limits, imports, concurrent publishing, media, confidentiality of answer keys, server-side scoring, multilingual resume, idempotency, history retention, versions and certificates. No real email and no writes to a production database are needed.
