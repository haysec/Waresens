# Native architecture and course authoring

## Decision

Waresens now has its own React screens for all three roles, its own FastAPI API and its own content model. External authoring tools are no longer needed to create new courses. This approach gives direct control over responsive display, per-module navigation, answers, completion and resume.

The cost is borne by the application: maintaining an editor, a player, validation, translations and tests for each block type. For awareness training made of text, media, quizzes and real-life scenarios, a structured block engine is a feasible and testable scope.

## Layout

- `frontend/src/App.tsx`: session, role-based navigation and routes.
- `Management.tsx` / `CourseEditor.tsx`: administration, manager tracking and visual studio.
- `LearnerPages.tsx` / `Lesson.tsx`: catalog, learning path, history and player.
- `api/main.py`: authentication, progress and assessment submission.
- `api/platform.py`: accounts, teams, courses, assignments, reports, notifications and media.
- `api/learning_schema.py`: versioned authoring schema and public projection.
- `api/assistance.py`: optional local Ollama assistance.
- `models/`: retained legacy models; `api/*models.py` contains the extensions.

React is compiled and served by the API at `/learn/`. JSON requests go under `/api/native/`. Learning files are served from the same origin. The standard deployment uses PostgreSQL; the explicit demo uses an isolated SQLite database.

## Learning format

A course contains ordered modules, and each module can be opened independently. A `learning_blocks` module contains `schema_version: 2` and a list of blocks with stable identifiers.

Types: `text`, `video`, `pdf`, `mcq_single`, `mcq_multiple`, `true_false`, `scenario`, `flashcards`, `accordion`, `tabs`, `carousel`. Interactions are optional and described in [the components guide](interactive-components.md). The `scenario` block holds a `steps` list (each step has a situation, decisions of which only one is correct, and a debrief); only `steps[0]` is played in this version, and the structure prepares for a future branching path.

French is the canonical authoring language: each text field (title, content, choice, explanation…) exists only once, in French. The other languages (30 or more) live in a separate `translations` table rather than in columns or JSON keys duplicated per language — see `models/translation.py`. The studio shows a translation panel per course: status per field (missing / generated / reviewed / outdated), one-click AI generation (one call per target language, never per field) and manual correction. Editing the French text automatically marks dependent translations as outdated, without ever deleting their content. A multiple-choice question must provide the exact set of expected answers. Rich text uses a safe Markdown subset (headings, lists, bold and italic), with no HTML execution. Media can be uploaded locally; HTTPS URLs remain possible for a resource chosen by the admin.

The server validates titles, required fields, identifiers, choices, indices and media before publishing. The player does not receive the correct answers before submission.

## Assessment and tracking

- Progress fields belong to the authenticated user.
- A revision counter protects concurrent saves.
- A content fingerprint prevents reusing answers from an earlier version.
- Submission is idempotent and the score is computed on the server.
- Informational steps require explicit confirmation; they are not presented as passed assessments.
- Certificates take into account the current version and the whole course.
- Assessment history is retained. Average scores exclude the absence of assessment.

Confirming that a text or video was viewed is declarative; it does not establish that the person has understood the content. Adding relevant questions makes it possible to measure observable understanding.

## AI: feasibility demonstrated, controlled publishing

The five sample courses show that AI can produce text, distractors, explanations and scenarios in this format. Structural checks can be automated; the accuracy of the advice and its fit with the company's context still need review.

The studio accepts a JSON import and a brief for an optional Ollama model. The generated result goes through the same structural validation, is shown as a draft to review and is never published automatically. The contextual assistant uses the module's public projection, without retrieving the private answer key.

The connector uses [Ollama structured outputs](https://docs.ollama.com/capabilities/structured-outputs). No real model is required, downloaded or simulated. The connector tests use a mocked transport and check permissions, format and the absence of automatic saving/publishing.

## Migration from Reflex

The previous documentation described a migration limited to the learner player. This document replaces it: the admin and manager screens are now React, and the Reflex server is no longer required.

Compatible articles, videos, PDFs, phishing simulations and slides remain usable. Third-party HTML5 exports require an instructional rebuild in the studio; they are not converted automatically. The source data and files remain available for this rework. No internal file of the exports is rewritten.

The detailed matrix and remaining limitations are in [migration-coverage.md](migration-coverage.md).
