# Security Policy

Waresens is a security product: we take vulnerability reports seriously and thank everyone who reports issues
responsibly.

## Supported versions

Security fixes are made on the latest release of the `main` branch. Please make sure you are running it before
reporting.

## Reporting a vulnerability

**Do not open a public issue, discussion or pull request for a vulnerability.**

Report it privately, either:

- through GitHub: **Security → Report a vulnerability** on this repository (private vulnerability reporting), or
- by email to **contact@waresens.com**, with the subject `[SECURITY]`.

Please include:

- a description of the issue and its impact;
- the steps to reproduce it (requests, payloads, screenshots), and the affected version or commit;
- any suggestion for a fix.

## What to expect

- We acknowledge your report within **3 business days**.
- We give you a first assessment within **10 business days**, and keep you informed until the fix is released.
- We credit you in the release notes if you wish.

## Scope and rules

In scope: the code in this repository (API, web application, Docker images).

Please test only on your own installation (for example the local demo, `compose.demo.yaml`). Do not test against
instances you do not own, do not access or modify other people's data, and do not run denial-of-service or social
engineering tests against our team or users.
