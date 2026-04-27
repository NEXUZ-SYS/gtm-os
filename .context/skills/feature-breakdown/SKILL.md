---
type: skill
name: Feature Breakdown
description: Break down features into implementable tasks
skillSlug: feature-breakdown
phases: [P]
generated: 2026-04-22
status: filled
scaffoldVersion: "2.0.0"
---

# Feature Breakdown

## Workflow

1. Map the feature onto the layer stack: DB migration → Zod schema → Server Action / Route Handler → LangGraph node(s) → UI Component → `.context/docs` + `CLAUDE.md` updates. A task that skips a layer usually has a hidden dependency.
2. Identify which pipeline the feature touches: prospecting (`src/lib/agent/graph.ts`) or company discovery (`src/lib/agent/company-discovery/graph.ts`). Cross-pipeline features need both graph entries updated.
3. For each data change, write the migration task first with filename (next sequential number under `supabase/migrations/`). Migrations are blocking — schedule them as task #1.
4. Split UI into: (a) server component page, (b) client component for interactivity, (c) component-specific server action in `actions.ts` next to the page. Treat these as separate tasks so they can be reviewed independently.
5. Call out external-integration tasks explicitly (Serper, Apify, Firecrawl, Claude CLI, Supabase). Each one should own its own acceptance criterion and fall back on the existing retry strategy (`searchRetries` vs `errorRetries`).
6. For SSE features, task the `agent_runs` log entries separately from the node logic — the frontend feed depends on stable event shapes.
7. End with docs + context sync tasks: update `CLAUDE.md`, the architecture doc, glossary if new terms appear, and a design/implementation plan pair under `docs/plans/`.

## Examples

```md
<!-- Feature: persist Apify runId on leads -->

1. DB — add migration `019_add_lead_apify_run_id.sql` (column + RLS intact).
2. Types — extend `Lead` in `src/lib/types/database.ts` and add `apifyRunId` to `CreateLeadInput` schema.
3. Agent — persist `state.apifyRunId` from `find-decision-maker` through `create-lead`.
4. API — surface `apifyRunId` in `agent_runs.log` payload (new event type `apify_run_started`).
5. UI — show a "View Apify run" link on the lead detail modal, guarded by feature flag.
6. Docs — update `CLAUDE.md` Migrations list + `.context/docs/architecture.md` pipeline section.
```

```md
<!-- Feature: new CRM integration (Pipedrive) -->

1. `supabase/migrations/020_add_pipedrive_credentials.sql` — encrypted token storage.
2. `src/lib/pipedrive.ts` — API wrapper with Zod response schemas.
3. Integration UI — add card to `/settings/integrations` with connect/disconnect + token validation.
4. Create-lead branch — push verified leads to Pipedrive after `createLead`.
5. Error handling — new `PipedriveAuthError` class + re-auth modal.
6. Docs + plan pair.
```

## Quality Bar

- No task spans two layers without justification.
- Every task has a clear acceptance signal (migration applies, schema compiles, route returns 200, UI renders, etc.).
- Blocking dependencies are explicit and ordered. Migrations come first.
- Tasks larger than ~4 hours get split; tasks smaller than ~30 minutes get merged with their parent.
- Security/RLS review is a task, not an afterthought, for any new table or new external integration.

## Resource Strategy

- Use `docs/plans/YYYY-MM-DD-<slug>-design.md` for the design doc and `-implementation.md` for the task list. Same convention the repo already uses.
- Reference the design plan from the implementation plan so reviewers can trace intent.
- When a breakdown spans both pipelines, split into two subplans with a short coordination doc on top.
