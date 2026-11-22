---
status: accepted
date: 2026-11-22
decision-makers: lead agent
---

# Font licence: Geist Sans and Geist Mono under SIL OFL 1.1

## Context and Problem Statement

UI v2 (docs/design/ui-v2.md §3) bundles the Geist Sans and Geist Mono variable fonts locally, because the CSP allows fonts only from `'self'`. The fonts are licensed under the SIL Open Font License 1.1. The licence allow list in brief §12.4 (and `deny.toml`) was written for code dependencies and does not list OFL-1.1. `npm-licenses` checks production dependencies only. The font packages are devDependencies whose files Vite copies into the bundle, so the check does not see them.

## Considered Options

* Accept OFL-1.1 for font files only
* Use system fonts only (Segoe UI, Cascadia Mono)
* Use a font under a licence already on the list

## Decision Outcome

Chosen option: "Accept OFL-1.1 for font files only", because:

* OFL-1.1 allows bundling and redistribution with any software.
* Its conditions are limited to the font itself: keep the copyright and licence notice, do not sell the font on its own, and rename the font if it is modified.
* None of these conditions reaches Dardanus's own code.

### Consequences

* Good, because the UI keeps the chosen typography with no network font loading.
* Bad, because every binary release must ship the fonts' copyright and OFL text in THIRD_PARTY_NOTICES (brief §12.4). The fonts must not be modified or subset under the reserved name; a subset must be renamed.
* The exception covers font files only. Any OFL-licensed code package still needs its own review.
