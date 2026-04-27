---
type: skill
name: Pr Review
description: Review pull requests against team standards and best practices
skillSlug: pr-review
phases: [R, V]
generated: 2026-04-22
status: filled
scaffoldVersion: "2.0.0"
---

# PR Review

## Workflow

1. Read the PR description first. If it doesn't state the *why*, the diff isn't ready for review — ask for intent.
2. Confirm the PR scope matches a single commit convention (`feat`/`fix`/`refactor`/`docs`/`chore`). Multi-purpose PRs fragment the changelog and block reverts.
3. Walk the diff in data-flow order: migrations → types → schemas → server handlers → agent nodes → client components → docs.
4. Apply the Code Review quality bar (see `.context/skills/code-review/SKILL.md`) to every file: RLS present, Zod validation, rate limit, no leaked secrets, no `any`.
5. For new migrations, run them against a scratch Supabase branch before approving. Check that the existing Migration list in `CLAUDE.md` was updated.
6. For agent/pipeline changes, verify log events are backward-compatible — the UI feed relies on stable `type` discriminators. New event types are fine, renames aren't.
7. Run the local dev server (`npm run dev`) on the golden path for the feature before approval. Hitting a 500 in `/prospect` while reviewing is a block.
8. For security-tagged diffs, confirm no secrets were added to client components and no CSP was relaxed. `next.config.mjs` changes need justification.
9. Approve only if the PR is mergeable as-is — no "approving with comments you must fix". Either request changes or approve clean.

## Examples

```md
<!-- Review comment — RLS blocker -->
The new `user_feedback` table in `supabase/migrations/019_*.sql` doesn't
enable RLS. Per CLAUDE.md this is non-negotiable. Please add:

  alter table user_feedback enable row level security;
  create policy "users see own feedback" on user_feedback
    for all using (auth.uid() = user_id);
```

```md
<!-- PR body template -->
## What
Add Apify fallback for company people search.

## Why
LinkedIn Playwright scraper hits session challenges on ~12% of runs;
Apify actor `linkedin-company-people` succeeds on those same queries.

## How to verify
1. `npm run dev`
2. Create a prospect on `/companies/discover` for a mid-market company.
3. Observe feed emits `linkedin_search_fallback: apify` event.

## Risks
- Apify token required (added to `/settings/integrations`); missing
  token falls back to the existing Playwright path.
```

## Quality Bar

- Description states what, why, and verification steps.
- Every migration has a matching `CLAUDE.md` migrations list entry.
- No red CI checks (if configured) and no failing `npm run lint`.
- The golden path works end-to-end in the dev server.
- Secrets, lockfiles, and `.env*` are not in the diff.
- No `TODO` or `FIXME` left by the author without an issue reference.

## Resource Strategy

- For multi-day PRs, keep a running review notes file in your scratch — not in the repo.
- When a pattern keeps appearing in reviews, push it into `.context/napkin.md` so the same feedback isn't written twice.
- Escalate to `devflow:security-auditor` on any diff touching `src/lib/encryption.ts`, `src/middleware.ts`, `src/lib/supabase/**`, or CSP.
