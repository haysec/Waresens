# Deploying Waresens

## Two separate configurations

- `compose.demo.yaml`: self-contained local demo, SQLite and trial accounts in a dedicated volume.
- `compose.yaml`: application and PostgreSQL, secrets configured in `.env`, no demo accounts or courses injected.

Both configurations expose a single HTTP service. The image builds React in a first stage, then runs FastAPI in Python as the unprivileged user 10001. Frontend and backend dependencies are pinned by their lock files.

## Local PostgreSQL installation

```bash
python3 scripts/configure-local.py
docker compose up --build -d
docker compose ps
docker compose logs --tail=80 app
```

The configuration waits for PostgreSQL to be healthy before starting the application, using the [Docker Compose service_healthy mechanism](https://docs.docker.com/compose/how-tos/startup-order/).

The initial password is in `.env`. Editing this file after creation does not change the password of the existing account: use the profile or the administration pages instead.

## HTTPS and proxy

The port is bound to 127.0.0.1 by default. For an installation reachable from other machines, put the service behind an HTTPS reverse proxy and set:

- `SENSI_PUBLIC_URL` to the full public origin.
- `SENSI_COOKIE_SECURE=true`.
- `SENSI_FORWARDED_ALLOW_IPS` to the addresses actually used by the proxy (default `*`, suited to a containerized proxy such as Traefik/Coolify that connects from the Docker network rather than from 127.0.0.1; restrict it if the application port is exposed more widely).
- If needed, `SENSI_BIND_ADDRESS` to the appropriate listening interface.
- Optionally, the `SOURCE_COMMIT` build argument (Coolify: enable *Include Source Commit in Build*): the SUPERADMIN overview then shows the deployed commit. It is never shown to other users.

Preserve the Host header and forward X-Forwarded-Proto. All React, API and media routes must share the same origin. The CSRF check compares the origin and requires the application header. Do not enable permissive CORS.

The image includes no TLS certificate and no specific domain name.

## Volumes and backups

`sensi_database` holds PostgreSQL, `sensi_media` the uploaded files. The `demo_data` volume belongs exclusively to the SQLite demo. Stopping/recreating a container keeps this data; do not delete the volumes during an update.

For a PostgreSQL backup, use pg_dump and back up the media at the same date. For example, on Linux:

```bash
docker compose exec -T db pg_dump -U sensi -d sensiapp -Fc > sensiapp.dump
```

Test the restore on a separate instance before connecting an existing database. Do not use the demo fixtures on this database.

## SUPERADMIN accounts

The very first SUPERADMIN account of an installation can only be created with direct access to the container (`docker compose exec app sensi ...`, or a Coolify terminal). No HTTP route allows it, since no SUPERADMIN exists yet to authenticate:

```bash
sensi add superadmin -u admin@example.com -p "a strong password"
sensi list superadmin
sensi remove superadmin -u admin@example.com   # refuses to remove the last account, unless --force
```

Once at least one SUPERADMIN has signed in, further ones can also be managed from the interface (Platform → SUPERADMIN accounts) without going back to the CLI.

### SUPERADMIN platform features

Beyond managing Organizations and their admins, a SUPERADMIN has:
- **Overview**: aggregated counters (organizations, users, courses) across the whole platform.
- **Global log**: all management actions across all organizations, filterable by organization/action/period, exportable as CSV.
- **Global outbox**: the emails prepared for all organizations (read-only).
- **Per-organization quotas**: maximum number of users and courses, configurable per organization (unlimited if empty), enforced when that organization's admin creates an account or a course.
- **Permanent deletion of an organization**: irreversible, erases all its data (users, courses, teams, settings); files already uploaded remain on disk.

## Catalog

A new installation starts with no courses. The catalog (courses, simulations and their translations) is transferred from one instance to another from the Studio, **Catalog** menu:

1. on the source instance (for example staging): "Export the whole catalog" downloads a JSON file;
2. on the new instance: "Import a catalog", check the preview (courses to create or update, number of translations), then "Import".

Courses keep their status (published, draft) and their translations, with their status (generated, validated). A course that already exists is updated, never duplicated: it is matched by its stable identifier, or failing that by its title and type. Keeping the latest export lets you start again from this catalog on each new deployment.

The `sensi` CLI is also used to create the very first SUPERADMIN of the installation, since nobody can invite one through the interface yet.

## Legacy database

The server reuses the repository's SQLModel models. Additional tables are created at startup. Existing tables are never altered automatically.

```bash
DATABASE_URL='postgresql+psycopg2://...' .venv-native/bin/python scripts/check-schema.py
```

This check is read-only. A missing column requires an explicit migration after checking the schema version. Keep a backup and the source exports.

From `scripts/entrypoint.sh` (the image entry point), every `migrate-*.py` runs automatically at container startup, before the server starts, as soon as `DATABASE_URL` is set (skipped in `SENSI_DEMO=true` mode). Since each script is idempotent (it checks whether its column/table exists before acting), rerunning them on every deployment does nothing on an up-to-date database and only applies what is missing on an outdated one, so no manual step is needed after a normal deployment.

`scripts/` remains included in the image (`docker compose exec app python scripts/check-schema.py`, or a Coolify terminal) for a one-off manual check or migration if needed.

## Emails and reminders

The hourly job is active in the self-contained PostgreSQL installation. It creates the notifications/reminders that are due and purges logs older than 365 days. A reminder is limited to once every seven days for the same user and course.

Two sending providers are supported, selected by `api/mail.py` without additional configuration:

- **Resend** (preferred): set `RESEND_API_KEY` (secret key, never committed, never exposed to the frontend) and, optionally, `SENSI_MAIL_FROM` (e.g. `Waresens <contact@yourdomain.com>`, with a domain/sender already verified in Resend). As soon as `RESEND_API_KEY` is present, it takes precedence over the SMTP settings below.
- **SMTP** (fallback): used only if `RESEND_API_KEY` is absent. Requires `SENSI_SMTP_ENABLED=true` plus host, port, user, password and sender (`SENSI_SMTP_FROM`, overridden by `SENSI_MAIL_FROM` if that is also set). STARTTLS is enabled with `SENSI_SMTP_TLS=true`.

Without either of them, the admin outbox (Settings → Reminders and outbox) shows messages and links in plain text for manual retrieval (local trials, invitation, password reset).

Transactional emails (account invitation, password reset) are sent immediately when the row is created in the queue, if a provider is configured. Progress reminders stay in the queue and are sent in batches, either manually (admin button) or automatically by the hourly job. Each organization has its own queue; an admin can never trigger sending another organization's queue.

Each user chooses their email reminder frequency in their profile (All / Urgent only / None); this preference never affects transactional emails.

Tests never enable Resend or SMTP and send nothing to real recipients.

## Local model

Install and manage Ollama in your own infrastructure, then set `SENSI_OLLAMA_URL` and `SENSI_OLLAMA_MODEL`. The server must be reachable from the API container. With Docker Desktop, a model installed on the host machine may be reachable at `http://host.docker.internal:11434`, depending on its network configuration.

The application never downloads or starts a model service automatically. Without configuration, AI features report that they are unavailable; all manual course authoring remains available.

## Operations

The built-in login rate limit applies within a single process; for multiple instances, add a shared control at the proxy. Uploads are limited to 500 MiB and checked by extension/signature. Antivirus scanning of files and a backup policy remain infrastructure choices.

The sample content is for demonstration purposes: review and adapt the procedures before assigning them for real.
