# Waresens

Self-contained cybersecurity awareness application: **React / TypeScript**, **FastAPI**, **PostgreSQL**. The learner, manager and admin spaces share the same application and the same session. No LMS, Captivate, Rise or external AI service is required to run it.

## Try it with Docker

```bash
docker compose -f compose.demo.yaml up --build -d
```

Open **http://localhost:8001/learn/**.

| Role | Email | Demo password |
|---|---|---|
| Admin | admin@sensiapp.local | SensiDemo!2026 |
| Manager | manager@sensiapp.local | SensiDemo!2026 |
| Learner | demo@sensiapp.local | SensiDemo!2026 |

This mode only creates a demo SQLite database in a dedicated Docker volume. It contains ten bilingual courses, twenty modules, one team and its assignments: the five initial courses, four additional password-management courses and an access-protection workshop. It never uses DATABASE_URL and never creates demo accounts in PostgreSQL.

The port is bound to the local interface. If 8001 is already in use, set SENSI_PORT, for example:

```bash
SENSI_PORT=8010 docker compose -f compose.demo.yaml up --build -d
```

Stop with `docker compose -f compose.demo.yaml down`. Data is kept in the volume.

## PostgreSQL installation

From the project folder, generate a local configuration once:

```bash
python3 scripts/configure-local.py
docker compose up --build -d
```

The script creates `.env` with random secrets and refuses to overwrite an existing configuration. The first admin's login and password are in `SENSI_ADMIN_EMAIL` and `SENSI_ADMIN_PASSWORD`. On restart, an existing password is never replaced.

PostgreSQL and media use two persistent volumes. PostgreSQL does not expose a port on the host machine. The API runs without root privileges; its health check also verifies the database.

For public exposure, use HTTPS, `SENSI_COOKIE_SECURE=true`, a correct `SENSI_PUBLIC_URL` value and only the reverse proxy addresses in `SENSI_FORWARDED_ALLOW_IPS`. See [the deployment guide](docs/deployment.md).

## Create a course in the application

1. Sign in as an admin and open **Course studio**.
2. Create a course in French and English; choose its topic and level.
3. Add and order its modules.
4. Assemble blocks: formatted text, video, PDF, single or multiple choice questions, true/false, scenario, flip cards, accordions, tabs and carousels. A phishing email simulation also has its own editor.
5. Define the correct answers and the learning explanations. Videos have a transcript; PDFs have an accessible summary.
6. Preview, save, then publish the course.
7. Assign it to one or more teams, with a deadline and as mandatory or optional.

Answer keys stay on the server until submission. Progress is saved, and content changes invalidate results that no longer match the current version. A certificate is issued once all compatible modules of the course are completed.

Admins also manage users and their CSV import, teams (Essential/Reinforced/Advanced level and managers), course deadlines and exceptions, the question bank, settings and activity logs. Managers only see their own scope, indicators and CSV/PDF reports.

## The five sample courses

| Course | Sample activities |
|---|---|
| Phishing: spot the clues, verify the request | Email to analyse, local video, scenario decisions |
| Protecting your accounts every day | Unique passwords, MFA, cards and quizzes |
| Outsmarting social engineering | Unusual calls, urgent requests, independent verification |
| Ransomware: prevent and respond without improvising | Prevention, warning signs, first actions |
| Data and privacy: share with discernment | Sharing, recipients, approved tools and AI use |

This original content was written with AI during development, then structurally checked in both languages. It can be edited in the studio. Before real internal use, adapt the contacts, instructions and examples to the organisation's procedures. See [content and sources](content/README.md).

## Password management pack

Four additional courses are included: a video with local narration and subtitles, an eight-question quiz, an interactive six-decision mission and practical cards. The pack is bilingual and contains twenty questions and eleven cards in total. Its demo assignments are optional, with no deadline. See [the content and how to import it](content/password_management.md).

## Interactions to choose from

The studio offers animated flip cards, accordions, tabs and manual carousels. Each author chooses the formats that suit their course; none is mandatory. The preview uses the same components as the reader, with keyboard, mobile and reduced-motion support.

The optional course **Workshop — Access under control** lets you try these four interactions followed by two assessed decisions. Existing courses keep their content and progress; their cards benefit from the new display. See [the interactions guide](docs/interactive-components.md).

## Optional local AI

The editor and the examples work without a model. Two ways to prepare other courses:

- **Import a JSON draft** produced by an AI, with validation and preview before import.
- Configure a **self-hosted Ollama** server, with `SENSI_OLLAMA_URL` and `SENSI_OLLAMA_MODEL`.

The studio can then prepare a course from a brief; the output must follow the schema and still has to be reviewed/imported. The AI publishes nothing. The same model can act as a contextual tutor for the learner and produce an aggregated summary for the manager.

No model is downloaded automatically. The teaching quality of a local model depends on the chosen model and requires human review. See [architecture and content authoring](docs/native-learning.md).

### AI connection

The superadmin (for the catalogue) and each organisation admin (for their own courses) configure **their own AI connection** in **Settings**: an OpenAI-compatible endpoint (OpenRouter, OpenAI, Anthropic, Mistral, DeepSeek, Gemini, Ollama, vLLM…), an optional API key and a model name. The key and the costs belong to that account. The **Test** button sends a small real request with the form values, without saving anything. The key is encrypted, never sent back to the browser, and erased if the endpoint changes. A legacy OpenRouter configuration is migrated by `scripts/migrate-integration-endpoint.py`, which runs automatically on Docker startup.

### SSO sign-in

Employees can sign in with their **Microsoft** (Entra ID) or **Google Workspace** work account. The platform has a Microsoft application and a Google client (`SENSI_SSO_*` variables); each organisation admin enables providers, restricts domains and the Microsoft tenant, and can make SSO mandatory in **Settings**. Only existing accounts can sign in. See [the setup guide](docs/sso.md).

### Phishing simulations

Admins run **phishing simulation campaigns**: a template from the library or the organisation, a simulation domain, target teams, sends spread over several days, and a remedial module automatically assigned to anyone who clicks. Tracking measures opens, confirmed clicks and credential submissions, without ever recording what is typed; the person immediately sees a learning page showing the clues. Emails are sent from a dedicated Postfix server (`SENSI_PHISHING_SMTP_*`). See [the setup guide](docs/phishing.md).

### Organisation courses

Each organisation admin has a **Studio** with two tabs: **My courses** (courses, simulations and exams private to their organisation, with translations, AI generation and JSON export/import) and **Shared catalogue** (read-only, preview, duplicate into "My courses"). Learners receive the catalogue and their organisation's courses according to the same levels. The superadmin only sees the number of courses created per organisation. The historical catalogue centralisation (`scripts/migrate-centralize-catalog.py`) now runs only once per database, so it never moves organisation courses.

## Languages

The interface is available in 13 languages (French, English, Spanish, German, Italian, Portuguese, Dutch, Polish, Romanian, right-to-left Arabic, Simplified Chinese, Japanese, Russian). Each user chooses their interface language and, if they wish, a different language for their training. French is the source language: untranslated text is displayed in French. French and English are complete; the other languages are filled in with `scripts/translate-locales.py`. See [languages and translations](docs/i18n.md).

## Invitations and reminders

Notifications work inside the application. Emails are placed in an admin outbox. SMTP sending is disabled by default: the `SENSI_SMTP_*` variables must be configured explicitly. Invitations and reset links can be viewed in this outbox for local testing.

On the standalone PostgreSQL server, an hourly job prepares due reminders and caps them at one reminder per person and course over seven days. Sending still requires SMTP to be enabled. Tests never send real emails.

## Development without Docker

On Linux / WSL, with Python 3.12+ and Node 22.12+:

```bash
python3 -m venv .venv-native
.venv-native/bin/pip install -r requirements-api.lock
cd frontend
npm ci
npm run build
cd ..
.venv-native/bin/python -m api.demo --port 8001
```

For React development, keep the API running then run `npm run dev` in `frontend/`; Vite proxies API and media requests on the same origin.

## Verification and data migration

```bash
.venv-native/bin/python -m pytest tests
cd frontend
npm test
npm run build
```

The full browser scenario is in `scripts/verify-platform.mjs`. It requires Playwright/Chrome and a local demo instance. See [the verification guide](docs/verification.md).

The historical models are reused; new tables store the native features. Before connecting an existing database, work on a backed-up copy and run `scripts/check-schema.py` with its DATABASE_URL. The check does not change any data. Startup creates missing tables, but does not perform implicit ALTERs on existing tables.

The old Reflex application has been removed from the repository; its tables remain readable by the API. Third-party exports are not converted automatically. Courses with incompatible content are flagged to admins for rebuilding; their files and history are kept. See [the migration coverage](docs/migration-coverage.md).




## Repository scope

The repository includes the React/API application, Docker files, tests, sample courses and their native media. The only passwords in the documentation are those of the explicit local demo.

Real configurations, databases, uploads, learner results, local environments and caches are excluded from Git. The old Captivate/Rise exports under `assets/modules_formation/` remain in the original workspace; they are not needed by the native version and are not included in this repository.

## Contributing

Contributions are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).
Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## License

Waresens is licensed under the **GNU Affero General Public License v3.0** (AGPL-3.0-only): see [LICENSE](LICENSE).
Anyone who modifies Waresens and makes it available to users over a network (for example as SaaS)
must publish the source code of their modified version under the same license.

For use outside these terms (integration into a proprietary product, hosting without publishing
modifications), a **commercial license** is available: contact@waresens.com.

The "Waresens" name and logo are not covered by the code license.
