---
status: accepted
date: 2026-11-27
decision-makers: the user (2026-11-25, ruling R20 of docs/design/redesign/plan.md); revisit before the first release that holds users' data
---

# No migrations and no reading of old data while Monolith is in development

## Context and Problem Statement

The rebrand and the redesign changed almost every shape Monolith stores: the data root's and the webview storage's names, the settings keys, the layout record and the tab ids, the browser identities, events and cards, and the store's tables. The area specs drafted a migration for each (`settings_migrate.rs` with `app.settingsVersion`, `lib/workspace/migrate.ts`, a v2 strip migration, `browser_legacy_move`, read-time conversion of old extension choices, numbered SQL that altered tables), with fixtures of old stores and tests that a second run does nothing. On 2026-11-25 the user said: do not do any migrations, the app is in development, do not worry about data.

## Decision Drivers

* There is no release and no user data to keep: the only data roots are the user's own development ones and the agents' throwaway ones.
* Every reader of an old shape is code that hostile or broken old data can reach, and tests that pin a shape nobody writes any more.
* The redesign's packages change shared stored shapes in parallel; migrations between them would have to be ordered at every merge.

## Considered Options

* Migrate every change, with versioned readers and fixture tests.
* No migrations: a stored value Monolith does not know reads as its default.

## Decision Outcome

Chosen option: "no migrations", because the user decided it and nothing needs keeping yet.

* No code converts, moves, imports or reads data of an earlier layout, setting, tab set, browser identity, event, card or file format, and none reads data under the old product name. There is no compatibility reader, no one-time step at start, and no card or notice about old data.
* A stored value that is unknown or unreadable reads as its default, silently; unknown settings keys are never read.
* Tables are created by the numbered SQL files of `crates/monolith-store/src/migrations/`; a package edits a table's SQL in place and takes the next free number only for a new file. No SQL alters or copies data of an earlier version. The files and the row version (`ROWS`, raised when a struct stored as JSON no longer reads) make a layout whose stamp is in the database's file name and its `user_version`: a build opens only a database of its own layout, so a changed layout starts a new, empty database and leaves the earlier file unread.
* No fixture or test of an old format exists. Where a spec or an acceptance list asks for a migration, that line is void, and code written for it is deleted.
* Not a migration, and kept: importing the user's own Git identity as the first Git profile (GP-1), which reads the user's current git config, not an old Monolith shape; and adapters that kept two halves of one redesign pair working until the later half landed, removed with it.

### Consequences

* Good: less code and fewer tests; no path from old data into the app; packages change stored shapes without ordering.
* Bad: a data root made by an older build may come up with fewer chats, tabs or settings, or empty. Development and test runs use a data root per package (`MONOLITH_HOME`), which makes this harmless today.
* Neutral: the first release must replace this decision: from then on every change of a stored shape needs its migration and its test.

### Confirmation

Review of every package and the quality round: `git grep -i migrat` over the code finds the SQL folder (whose `mod.rs` says there are no migrations) and sample chat titles only, and nothing reads `settingsVersion`, `migrate.ts` or a legacy identity. The store's tests `every_change_of_the_tables_is_another_layout` and `a_database_of_another_layout_stays_where_it_is_and_chats_are_stored` pin the layout rule.

## More Information

Plan R20; ADR 0035 (drafts carry no old format either). Specs that name a migration: accounts-settings.md 6.2, files-editor.md 5.1, shell.md 5.2, browser.md 0.2, context-tools.md 6.12 (each says void or what is built).
