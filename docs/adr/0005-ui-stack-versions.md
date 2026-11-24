---
status: accepted
date: 2026-11-22
decision-makers: lead agent
---

# UI stack versions for Phase 1: SvelteKit 2, adapter-static 3, TypeScript 6, tauri-specta rc.29

## Context and Problem Statement

The brief (docs/brief.md §7) fixes SvelteKit in SPA mode with Svelte 5 + TypeScript strict and typed IPC through the tauri-specta trio. B2 (docs/research/verification-2026-11-22/stack.md, STK-17..STK-20) found that SvelteKit 3.4 and TypeScript 7.0 are out, while `create-tauri-app` 4.7.5 scaffolds SvelteKit 2 with adapter-static 3 and TypeScript ~6.0.3, and that adapter-static 4 needs kit 3 (Node >= 22.17). TypeScript 7 is outside the declared ranges of svelte-check, typescript-eslint and kit.

## Considered Options

* SvelteKit 2.x + adapter-static 3.0.x + TypeScript ~6.0 (the scaffold)
* SvelteKit 3.x + adapter-static 4.x + TypeScript ~6.0

## Decision Outcome

Chosen option: "SvelteKit 2.x + adapter-static 3.0.x + TypeScript ~6.0", because it is what the official scaffold produces and every tool in the chain declares support for it; moving to kit 3 brings no feature Monolith needs in Phase 1-3.

### Consequences

* Good, because no early migration work and no unsupported peer ranges.
* Bad, because a kit 3 migration comes later; never pair adapter-static 4 with kit 2.
* Tauri packages stay exact (`tauri =2.12.7`, `tauri-build =2.7.6`, `@tauri-apps/api 2.12.5`, `@tauri-apps/cli 2.12.6`); the specta trio stays `tauri-specta =2.0.0-rc.29`, `specta =2.0.0-rc.28`, `specta-typescript =0.0.15` and is upgraded together.

### Confirmation

`scripts/check.ps1` (svelte-check, lint, tests, npm license policy) and the pinned versions in the root `Cargo.toml` and `apps/desktop/package.json`. Revisit when kit 3 is needed or TypeScript 7 is supported by svelte-check and typescript-eslint.
