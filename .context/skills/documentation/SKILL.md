---
type: skill
name: Documentation
description: Generate and update technical documentation
skillSlug: documentation
phases: [P, C]
generated: 2026-04-22
status: filled
scaffoldVersion: "2.0.0"
---

# Documentation

## Workflow

1. Identify the doc surface that owns this change:
   - Architecture/stack/principles → `CLAUDE.md` at repo root.
   - Codebase structure, agent pipeline details, docs tree → `.context/docs/architecture.md`, `.context/docs/project-overview.md`.
   - Security model → `.context/docs/security.md`.
   - Dev loop, commands, git strategy → `.context/docs/development-workflow.md`, `.context/docs/tooling.md`.
   - Domain terms → `.context/docs/glossary.md`.
   - Design decisions before implementation → `docs/plans/YYYY-MM-DD-<slug>-design.md`.
   - Implementation task list → `docs/plans/YYYY-MM-DD-<slug>-implementation.md`.
2. Update the relevant doc in the same change as the code — never leave docs lagging for "later". `CLAUDE.md` explicitly asks for its Key Files and Migrations list to stay current.
3. For new migrations, add an entry to the Migrations list in `CLAUDE.md` with one sentence describing what it adds.
4. For new components/pages/routes, reflect them in the Architecture tree in `CLAUDE.md` under the matching branch.
5. Plans go under `docs/plans/` with a leading ISO date. Design doc first, implementation checklist after approval. Reference both in `CLAUDE.md` → Key Files → Design & Plans.
6. Inline comments stay scarce. Write one only when the *why* is non-obvious (hidden invariant, workaround, surprising behavior). Never paraphrase the code next to it.

## Examples

```md
<!-- CLAUDE.md migration list — when adding 019 -->
19. `019_add_apify_run_ids.sql` — Persist Apify runId to leads for audit.
```

```md
<!-- docs/plans/2026-05-01-apify-webhooks-design.md -->
# Apify Webhooks — Design

## Problem
Right now `runActorSync` blocks the request until Apify finishes...

## Decision
Switch to async `run` + webhook callback; store runId on the lead row.

## Out of scope
- Apify dataset streaming (see separate plan).
```

## Quality Bar

- Every new migration is listed in `CLAUDE.md` within the same PR.
- Every new route/page appears in the Architecture tree.
- Plans are dated with ISO format and follow the `design` / `implementation` naming pair.
- No marketing language, no emojis in docs, no AI attribution unless the user asked.
- Glossary entries are alphabetized and define exactly one term per bullet.
- `.context/docs/` stays in sync with the current stack (after the Apify migration, for example, Playwright is still referenced only where code still uses it — LinkedIn direct-profile scraping).

## Resource Strategy

- Prefer editing an existing doc over creating a new one. Create a new file only when the topic doesn't belong to any existing section.
- `.context/docs/` is for durable knowledge; `docs/plans/` is for time-bounded design and implementation notes.
- Don't duplicate content — if `CLAUDE.md` and `.context/docs/project-overview.md` diverge, reconcile rather than branch.
