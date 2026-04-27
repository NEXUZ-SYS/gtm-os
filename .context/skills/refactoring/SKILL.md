---
type: skill
name: Refactoring
description: Safe code refactoring with step-by-step approach
skillSlug: refactoring
phases: [E]
generated: 2026-04-22
status: filled
scaffoldVersion: "2.0.0"
---

# Refactoring

## Workflow

1. Define the invariant you will preserve. In this codebase, the most common ones are: (a) LangGraph node purity `(state) => Partial<state>`, (b) RLS enforcement (`user_id` on every insert), (c) the SSE event contract consumed by `agent-feed.tsx`, (d) Zod schema shape (inferred types are imported across the app).
2. Identify a small step: rename, extract function, split file, merge files. Avoid multi-step refactors in one commit — the diff becomes unreviewable and hard to revert.
3. Check call sites before moving things. Files like `src/lib/agent/state.ts` and `src/lib/agent/company-discovery/state.ts` are imported by 7 files each — changing their exports ripples widely.
4. For renames that cross the server/client boundary, update the schema, the inferred type, and every consumer in one commit. Half-done renames leave the `"use client"` side broken.
5. Run `npm run lint` and `npm run build` after each step. There is no test suite yet — type-check plus a dev-server smoke test is your safety net.
6. Preserve model assignment decisions (Haiku/Sonnet split) — moving a Claude call around is fine, changing the model is a feat/fix, not a refactor.
7. Refactors of migrations don't exist — if schema needs to change, write a new migration. Never edit a committed migration file.
8. Update `.context/docs/` and `CLAUDE.md` in the same commit when the architecture tree changes.

## Examples

```ts
// Step 1 — extract a shared helper (old)
// Before: same block in two company-discovery nodes
const approved = state.companies.filter(c => c.status === "approved");

// After: src/lib/agent/company-discovery/helpers.ts
export const approvedOnly = (cs: ProspectCompany[]) =>
  cs.filter(c => c.status === "approved");
```

```ts
// Step 2 — split an oversized file (per CLAUDE.md 200-line guideline)
// src/components/chat-dashboard.tsx (>300 lines)
//   → chat-dashboard.tsx (shell + state machine)
//   → chat-dashboard-messages.tsx (render list)
//   → chat-dashboard-quick-actions.tsx (action bar)
// Verify: no prop drill regressions, no new `useEffect` for data fetching.
```

## Quality Bar

- Behavior is bit-for-bit the same before and after. If a response shape changes, it's not a refactor.
- Every step is independently reviewable; no mega-commits.
- Lint + build pass after each step.
- No new `any`, no downgraded types, no relaxed Zod schemas.
- Node purity preserved — if a refactor introduces shared mutable state between nodes, stop and redesign.
- Pipeline log events preserve their `type` discriminators.

## Resource Strategy

- Prefer inline simplification over new files until the same code appears three times (per repo's "flat over nested" principle).
- When extracting shared code from two LangGraph nodes, put it in `src/lib/agent/<pipeline>/helpers.ts` scoped to that pipeline — not in a top-level utils.
- Document non-trivial refactors in a plan pair under `docs/plans/` so the intent survives the commit history.
