---
title: Introduction
description: What Waresens is, who uses it and how it is built.
---

Waresens is a self-hosted cybersecurity awareness platform. Employees follow short courses and quizzes, managers follow their team's progress, and admins run the whole programme, including phishing simulations.

## Roles

| Role | What they do |
|---|---|
| **Learner** | Follows assigned courses (video, slides, articles, interactive blocks), takes quizzes with explanations, downloads certificates. |
| **Manager** | Sees the indicators of their own team only: completion, average score, late learners, problem modules, CSV/PDF reports. |
| **Admin** | Manages the organization's users (with CSV import), teams, courses, deadlines, settings, logs and phishing campaigns. |
| **Superadmin** | Manages the platform: organizations, the shared course catalog, simulation domains and quotas. |

One installation can host several **organizations**, each isolated from the others.

## How it is built

- **Frontend:** React and TypeScript, served by the API on the same origin.
- **Backend:** FastAPI with SQLModel.
- **Database:** PostgreSQL in production, SQLite for the demo.
- **Packaging:** one Docker image, run with Docker Compose or any container platform (Coolify, Kubernetes...).

No external service is required to run it. Email delivery, single sign-on, an AI model and phishing simulations are optional and configured with [environment variables](/configuration/environment/).

## License

Waresens is licensed under the **GNU AGPL-3.0**. If you modify it and make it available to users over a network, you must publish the source code of your modified version. A commercial license is available for other uses: contact@waresens.com.
