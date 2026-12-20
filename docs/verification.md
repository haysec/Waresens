# Waresens migration verification

Verified on September 15, 2026. The tests use only temporary databases and the local demo/validation instances; no production database and no real SMTP server were used.

## Automated tests

- **147 Python tests and 34 subtests passed**: learning engine, publishing and import/export, authentication, roles and team scopes, progress/versioning/idempotency, certificates, media, video resume and boundaries with legacy data.
- **28 React tests passed**: player, saving, video resume, editor/administration, safe text, language switching and profile.
- TypeScript compilation and Vite build succeeded in the Docker image with the pinned dependencies.
- The fifteen sample modules are validated in French and English; all eight block types are covered.

The Python warnings concern UTC dates in the legacy models, the TestClient/Starlette transport and the sorting of tables with mutual foreign keys. They do not prevent the tests or the PostgreSQL startup. Versions are pinned in `requirements-api.lock`.

## Docker and PostgreSQL

The isolated Compose project `sensiapp-validation` was run on port 18001 with PostgreSQL 17 and a fresh volume. The checks confirmed:

1. Healthy startup of PostgreSQL and the API; creation of the first administrator from the environment variables.
2. Initially empty catalog, then import and publication of the five courses / fifteen modules.
3. Creation of a team, a learner and five assignments; bilingual reads and admin routes refused to the learner.
4. Saving a native progress draft.
5. Stopping and removing the containers while keeping the volumes, recreating them, then signing in again and checking all of this data over HTTP.

The scenario commands are `python scripts/verify-postgres.py prepare`, then `python scripts/verify-postgres.py check` after recreation. The script is restricted to `127.0.0.1:18001` and expects a dedicated configuration in `.demo/docker-test.env`. Credentials and test state are not displayed. The validation containers were stopped after the test; their volumes are kept.

## Browser and media

The full journey succeeded on the final Docker demo (port 18002), with no page JavaScript errors, in desktop and mobile views. `scripts/verify-platform.mjs` drives Chrome with Playwright against a local demo. It creates a bilingual course in the visual studio, adds text, video and a quiz, publishes it and assigns it to a team. The journey then checks answer resumption, the server-side score, the PDF certificate, the language after reload, the manager scope and the exports. The local video is actually loaded, stopped at twelve seconds and then restored after reload. The script also checks video Range requests, the local PDF, the mobile menu and the absence of horizontal overflow.

Screenshots are in `.demo/qa/` (not versioned). The FR/EN PDF cheat sheets and a certificate were rendered and visually inspected. Third-party exports and the original Reflex code are still kept.

The script requires Playwright and Chrome; `PLAYWRIGHT_MODULE` can point to the module provided by the local runtime and `SENSI_TEST_BASE` to another demo address on localhost. It creates test data and archives the created course at the end; run it on a validation demo, separate from your data.

## Verification limits

The Ollama connector is tested with a mocked transport to check permissions, the schema and the absence of automatic publication. No real model was installed or evaluated. The five courses were written with AI during development; they are not the output of an Ollama model run on this machine.

SMTP sending, HTTPS behind your proxy and the takeover of a real legacy database remain to be validated on your infrastructure. Detailed gaps against the criteria in SPECS.md are documented in [the migration matrix](migration-coverage.md).
