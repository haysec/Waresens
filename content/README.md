# Waresens native learning content

Five original bilingual courses provide 15 independent modules. They are ready to review and adapt to the organisation's procedures. No Captivate or Rise export is edited.

| Course | Modules | Practice |
| --- | --- | --- |
| Phishing | 3 | Email clue simulation; safe verification; local video; response scenario; PDF reference |
| Passwords and account protection | 3 | Existing interactive slides; flashcards; MFA choices; passkey and recovery scenarios |
| Social engineering | 3 | Existing interactive slides; fake support calls; physical access; supplier bank-detail changes |
| Ransomware | 3 | Prevention; suspicious changes; incident reporting; coordinated recovery |
| Data and privacy | 3 | Necessary information; controlled sharing; wrong recipients; approved AI tools and review |

Scenarios and assessment wording are original. The earlier phishing simulation and two slide modules remain the first module of their respective courses. Fictional identifiers use reserved domains. Learners never need to enter a real password, authentication code or personal document.

## Teaching approach

Each course moves from a concrete situation to a practical decision and contextual feedback. Multiple-choice questions use exact-set grading: selecting extra answers is not rewarded. Incorrect attempts show explanations and can be retried. Informational material is explicitly acknowledged; its completion is separate from an assessment score.

The first phishing course includes a locally generated 36-second silent educational video, in French and English, with an accessible text transcript. It also includes a local one-page reference PDF in both languages, with its key message available in the module body. Sources and generation scripts for these media live in `content/media/native/` and `scripts/` where provided.

## File envelope and storage

`native_examples.json` uses:

```json
{
  "courses": [{
    "title_fr": "...",
    "title_en": "...",
    "description_fr": "...",
    "description_en": "...",
    "category": "phishing",
    "modules": [{
      "title_fr": "...",
      "title_en": "...",
      "content_type": "learning_blocks",
      "content": {
        "type": "learning_blocks",
        "schema_version": 1,
        "blocks": []
      }
    }]
  }]
}
```

The example above illustrates the envelope; a publishable module requires at least one valid block. The API stores the bilingual content object in `Module.article_fr`, following the existing native-content convention. The visual authoring interface edits ordinary fields; learners receive a separate public projection.

## Version 1 authoring schema

The authoritative validator is `api/learning_schema.py`. Documents reject unknown fields, duplicate block IDs, oversized content, missing translations and invalid answer types.

Every block has:

- `id`: a stable, unique identifier containing letters, digits, underscores or hyphens, at most 64 characters.
- `kind`: one of the supported types below.
- `title_fr` and `title_en`: nonempty titles.
- Kind-specific bilingual fields. Array order determines the learning sequence.

| Kind | Required content |
| --- | --- |
| `text` | `body_fr`, `body_en` |
| `video` | `url_fr`, `url_en`, `transcript_fr`, `transcript_en` |
| `pdf` | URLs and bilingual body containing an accessible summary |
| `flashcards` | 1–30 `cards`, each with `front_fr/en` and `back_fr/en` |
| `mcq_single` / `scenario` | Body as the question, 2–20 matching bilingual choices, integer `correct_answer`, bilingual explanations |
| `mcq_multiple` | Same fields, with a nonempty list of unique correct answer indices |
| `true_false` | Body as the question, boolean `correct_answer`, bilingual explanations; no choices |

Indices start at zero. Choices keep the same meaning and order in both languages. There are at most 100 blocks per module. Legacy `phishing_sim` and `interactive_slides` schemas remain supported without changing their stored structure.

Body text supports a deliberately small Markdown subset: `**bold**`, `*italic*`, headings, numbered lists and bullet lists. HTML, image tags and executable links are displayed as inert text. Use dedicated media blocks for a video or PDF.

Media URLs must be an absolute same-origin path or HTTPS. Executable schemes, credentials in URLs and traversal paths are rejected. Uploaded media uses the authenticated API media route. Bundled examples use `/media/native/`.

## Learner API and completion

`parse_content(module, lang)` returns `(public_content, private_marking, position_count)`.

Public blocks contain localised display fields and either:

- `question: {id, type, text, choices?}`, without the correct answer or explanation; or
- `ack_id`, which requires an explicit learner confirmation.

The marking key remains server-side. Draft answers are strictly typed booleans, integers or lists of integer indices. On submission, every question must be answered and every acknowledgement must be true. Acknowledgements do not create assessment points or feedback. A module with no questions records completion and displays no numerical assessment score.

Server version hashes cover bilingual content, media URLs and attached legacy quiz content. Revision checks and idempotent submission prevent overwriting concurrent changes or duplicating a lost-response retry. A module update invalidates stale content state. The reader only displays progress returned by the server.

Existing article, video and PDF modules are projected into the same block format. Legacy HTML articles are reduced to safe readable text. Legacy video without a transcript remains available with that limitation stated. Attached database quiz questions can be included after the content; their answers, bilingual fields and weights are included in the version hash. Third-party exported course internals are preserved, not converted by editing their generated files.

## Editorial references

Technical points checked against official material on 15 September 2026. These are educational examples and should be aligned with the organisation's actual reporting channels, approved tools, access controls and incident procedures.

- Phishing and everyday habits: [CISA — Secure Our World tip sheet](https://www.cisa.gov/sites/default/files/2024-09/Secure-Our-World-4-Easy-Ways-Stay-Safe-Online-Tip-Sheet.pdf).
- Password managers, MFA and passkeys: [NIST — How Do I Create a Good Password?](https://www.nist.gov/cybersecurity-and-privacy/how-do-i-create-good-password).
- Independent verification of sensitive requests: [FBI — Business Email Compromise](https://www.fbi.gov/how-we-can-help-you/common-frauds-and-scams/business-email-compromise).
- Ransomware prevention, reporting, isolation and restoration: [CISA — StopRansomware Guide](https://www.cisa.gov/stopransomware/ransomware-guide).
- Limiting access to authorised needs: [CNIL — Gérer les habilitations](https://www.cnil.fr/fr/securite-gerer-les-habilitations).
- Controlled file exchanges: [CNIL — Sécuriser les échanges avec l'extérieur](https://www.cnil.fr/fr/securite-securiser-les-echanges-avec-lexterieur).
- Broader data protection practices: [CNIL — Guide de la sécurité des données personnelles](https://www.cnil.fr/fr/guide-de-la-securite-des-donnees-personnelles).

The data/privacy course teaches practical handling and verification habits. It does not prescribe universal collection lists, legal deadlines or jurisdiction-specific legal conclusions.

## Validation

`tests/backend/test_learning_blocks.py` checks strict schema validation, rejection of unsafe media URLs, private answer handling, exact-set grading, explicit acknowledgements, safe legacy text conversion, versioning, every module in both languages, all eight block kinds and the presence of the local media assets.

Frontend tests in `LearningBlocks.test.tsx` cover server-confirmed acknowledgements, multiple choices, false answers, video transcripts and the absence of automatic completion. `SafeText.test.tsx` checks semantic formatting and inert rendering of HTML/URL payloads. Earlier reader/API tests continue to cover failed saves, revision conflicts and idempotent retries.


## Additional password-management pack

Four additional bilingual courses (four modules) are provided in password_management.json, with narrated local videos, a quiz, a scenario-based mission and flashcards. See [the pack guide](password_management.md). The five original examples remain unchanged.

## Optional access workshop

`dynamic_interactions.json` adds one bilingual optional course with one module: flip cards, an accordion, comparison tabs, a manual carousel and two assessed decisions. The demo seed adds it without replacing existing content, status or progress. See [interaction authoring](../docs/interactive-components.md).

Références pédagogiques de l’atelier, consultées le 17 septembre 2026 : [CISA — gestionnaires de mots de passe](https://www.cisa.gov/resources-tools/training/cyb3rsmrt-use-password-manager-create-and-remember-strong-passwords), [CISA — authentification multifacteur](https://www.cisa.gov/audiences/small-and-medium-businesses/secure-your-business/require-multifactor-authentication), [FIDO Alliance — passkeys et récupération des comptes](https://fidoalliance.org/white-paper-passkeys-the-journey-to-prevent-phishing-attacks/). Les exemples sont originaux ; les procédures de récupération et de signalement sont à adapter à l’organisation.
