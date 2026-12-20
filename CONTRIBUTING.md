# Contributing to Waresens

Thank you for helping make security awareness better. Bug reports, translations, course content and code are all
welcome.

## Before you start

- **Bugs and ideas:** open an issue first, so we can agree on the approach before you write code.
- **Security vulnerabilities:** never open a public issue. Follow [SECURITY.md](SECURITY.md).
- **Code of conduct:** by participating, you agree to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Contributor License Agreement (CLA)

Waresens is distributed under the [AGPL-3.0](LICENSE) and is also offered under a commercial licence. To keep both
possible, every contributor must agree to the [Contributor License Agreement](CLA.md) before their first pull request
is merged. You keep the copyright of your contribution; the CLA grants Haysec the right to distribute it under the
AGPL-3.0 and under commercial terms.

To agree, add this sentence to the description of your first pull request:

> I have read the Waresens Contributor License Agreement (CLA.md) and I agree to it.

## Development setup

Requirements: Python 3.12+, Node 22.12+ (Linux, macOS or WSL).

```bash
python3 -m venv .venv-native
.venv-native/bin/pip install -r requirements-api.lock
cd frontend && npm ci && npm run build && cd ..
.venv-native/bin/python -m api.demo --port 8001
```

Open http://localhost:8001/ and sign in with a demo account from the [README](README.md). For frontend work, keep the
API running and run `npm run dev` in `frontend/`.

## Checks before opening a pull request

```bash
.venv-native/bin/python -m pytest tests
cd frontend
npm test
npm run build
```

All tests must pass. Add or update tests for any behaviour you change.

## Conventions

- **Code language:** English (names, comments, commit messages).
- **Interface text:** never hard-code strings in components. Add the key to `frontend/src/locales/fr/common.json`
  (French is the source language) and `frontend/src/locales/en/common.json`; the other languages are
  machine-translated. Server-side messages live in `api/locales/`. See [docs/i18n.md](docs/i18n.md).
- **Database changes:** add an idempotent migration script in `scripts/migrate-*.py`; never alter existing columns
  implicitly at startup.
- **Security:** keep organizations isolated (every query is scoped to the user's organization), never log secrets
  or personal data, and never store what a person types in a phishing simulation.
- **Phishing templates:** do not imitate a real company's brand, logo or domain.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Keep each pull request focused on one change, with a clear description of what and why.
3. Make sure the checks above pass.
4. A maintainer reviews the change; please answer review comments in the pull request.

## Translations and course content

Corrections of machine translations are very welcome: edit the language file in `frontend/src/locales/<code>/` and
explain the change in the pull request. For course content, see [content/README.md](content/README.md); only submit
text, images or videos you have the right to publish under the project licence.
