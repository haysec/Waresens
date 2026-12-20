# Interactions chosen for the content

In **Course studio**, open a module and use the **Add a block** palette. The **Interactions** filter groups the four formats below. Using them is optional; text, media and exercises remain available in the same learning path.

| Format | Recommended use | Behavior |
|---|---|---|
| Flashcards | Misconceptions, question / explanation, memorization | Click, Enter or Space to flip a card |
| Accordion | FAQ, situations to explore, detailed explanations | Several panels can stay open |
| Tabs | Compare methods or points of view | Select by click or arrow keys, Home and End on the keyboard |
| Carousel | Break a procedure down into steps | Arrows, dot markers or horizontal swipe; no autoplay |

Panels have a title and a body in each language. They can be added, moved and removed. An accordion accepts 1 to 20 panels; tabs and carousels accept 2 to 20. Duplicating creates new identifiers so copies can be edited independently. No code needs to be written.

The author preview uses the same components as the player. Long content expands vertically and elements rearrange on phones. Controls have labels, accessible states and a visible focus. The system reduced-motion setting removes transitions.

## Exploration and progress

Flipping a card, opening an answer or switching tabs does not complete a step and awards no points. Viewing confirmation remains explicit, and questions then measure understanding. The visual exploration state is local and resets to its initial state when the block is reopened or the language is changed.

Legacy formats remain compatible. The new card display does not rewrite their content or invalidate their results. Adding or editing content as an author follows the usual Waresens versioning rules.

## Included workshop

**Workshop — Keep your access under control** is an optional bilingual course lasting 6 to 8 minutes. It offers three cards, three accordion questions, three protections to compare, four first reflexes in a carousel, then two graded decisions.

Its pack is `content/dynamic_interactions.json`. Starting the demo adds it without replacing existing courses. For another installation, import this JSON in the studio, review the draft, publish it and assign it to the chosen teams.

## Exchange format

The schema remains `learning_blocks`, `schema_version: 2`. The `accordion`, `tabs` and `carousel` types use `items`, a list of `{id, title, body}` objects in French (the canonical language); the other languages live in the `translations` table, not in duplicated keys. Each ID is unique within its block. The learner projection exposes `{id, title, body}` in the requested language, automatically falling back to French if the translation is missing. The contract and limits are described in [api/README.md](../api/README.md).

The optional AI connector also accepts these formats and recommends choosing them according to the learning need. It does not publish its proposals automatically.

This palette draws on familiar instructional interaction patterns, also found among the [block types documented by Articulate](https://www.articulatesupport.com/article/Rise-360-Choose-Lesson-and-Block-Types). Waresens components and content are native and require no third-party export.

## Checks

On September 17, 2026: 210 Python tests and 34 subtests, 44 React tests, TypeScript compilation and Docker image build passed. The browser walkthrough `scripts/verify-interaction-courses.mjs` checks the four interactions, both languages, keyboard, horizontal swipe, small screens, reduced motion, a long card, explicit confirmations, the result and the certificate.

`scripts/verify-interaction-studio.mjs` checks creation, duplication, reordering, translations, preview and publishing in the studio. These two scripts are restricted to an isolated Docker instance on port 18004 and must not be run against the demo used for training sessions.
