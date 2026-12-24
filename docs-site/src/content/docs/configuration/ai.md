---
title: AI connection
description: Use your own AI model to draft courses, translations and summaries.
---

AI is optional. Every course can be written by hand, and the AI never publishes anything on its own: drafts always go through a human review.

## Your own connection

The superadmin (for the shared catalog) and each organization admin (for their own courses) configure **their own AI connection** in **Settings**:

- an **OpenAI-compatible endpoint**: OpenRouter, OpenAI, Anthropic, Mistral, DeepSeek, Gemini, Ollama, vLLM...
- an optional **API key**,
- a **model name**.

The key and its costs belong to that account. It is encrypted, never sent back to the browser, and erased if the endpoint changes. The **Test** button sends a small real request with the form values, without saving them.

## What it is used for

- Drafting a course, a simulation or an exam from a short brief in the Studio.
- Translating course content into the other languages.
- A contextual tutor for learners and an aggregated summary for managers.

## Without a connection

- **Import a JSON draft** produced by any AI tool: it is validated and previewed before import.
- **Self-host a model** with Ollama and set `SENSI_OLLAMA_URL` and `SENSI_OLLAMA_MODEL`. Waresens never downloads or starts a model by itself.

See [Course authoring](/guides/course-authoring/) for the content schema.
