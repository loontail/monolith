---
status: accepted
date: 2026-11-22
decision-makers: lead agent
---

# Record architecture decisions as MADR files in docs/adr

## Context and Problem Statement

The brief (docs/brief.md §0.1) is the approved spec and asks the lead to make technical decisions and record the significant ones. Work spans many sessions and many delegated agents (§0.2, §0.5), so decisions must be findable without chat history.

## Considered Options

* MADR files in `docs/adr/`
* Decisions only in `docs/STATUS.md`
* Decisions in commit messages

## Decision Outcome

Chosen option: "MADR files in `docs/adr/`", because the brief names this format and location, each decision gets its own reviewable file, and `docs/STATUS.md` stays a short pointer.

### Consequences

* Good, because new sessions and subagents find decisions by number and title.
* Good, because a superseded decision stays readable, with `status: superseded by ADR-NNNN`.
* Bad, because small decisions need judgment about whether they deserve an ADR; rule: anything that changes an interface, a dependency, a constraint interpretation or a phase plan gets one.

### Confirmation

Reviewers check that significant changes reference an ADR. File names: `NNNN-kebab-title.md`, numbered in order; start from `0000-template.md`.

## More Information

MADR 4.x: https://adr.github.io/madr/
