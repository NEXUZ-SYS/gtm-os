---
type: skill
name: Code Review
description: Review code quality, patterns, and best practices
skillSlug: code-review
phases: [R, V]
generated: 2026-04-22
status: filled
scaffoldVersion: "2.0.0"
---

# Code Review

## Workflow

1. Read the diff as one story. For multi-file changes, follow the data flow: schema → server action/route → agent node → UI component.
2. Check security invariants first (RLS, Zod validation, rate limit, encrypted secrets). These are non-negotiable per `CLAUDE.md` — a missing `user_id` on insert is a blocker.
3. Verify Server vs Client boundary. `"use client"` belongs only on files that use hooks or interactivity. Check that secrets never cross into a client module — `SUPABASE_SERVICE_ROLE_KEY`, `FIRECRAWL_URL`, encryption keys stay server-only.
4. LangGraph nodes must be pure `(state) => Partial<state>`. Reject diffs that introduce inter-node calls or hidden state.
5. Confirm no `any` types, no `dangerouslySetInnerHTML`, no `eval()`. Confirm Zod schemas validate every public input.
6. Check migration hygiene: every new table has RLS, every migration file is sequential (`supabase/migrations/0XX_*.sql`), no destructive alter without backup rationale.
7. Run the UI path mentally: does a Server Component fetch data, or does a client `useEffect` fetch it? The second is a smell.
8. Scan comments. Per repo convention, comments justify the *why* of non-obvious constraints only — flag explanatory comments that just restate code.
9. Look for premature abstractions: a new `utils.ts` helper used once, a new component extracted for a single page.

## Examples

```ts
// REJECT — secret crossing to client
"use client";
import { createClient } from "@supabase/supabase-js";
const c = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!); // ❌

// ACCEPT — browser client uses anon key, server client uses SSR cookies
// src/lib/supabase/client.ts vs src/lib/supabase/server.ts
```

```ts
// REJECT — node calling another node
export async function findLead(state) {
  const validated = await validateProfile(state); // ❌ graph edges do this
  return validated;
}

// ACCEPT — node is pure, graph orchestrates
export async function findLead(state: AgentStateType): Promise<Partial<AgentStateType>> {
  const candidate = await search(state.targetRoles);
  return { candidate };
}
```

## Quality Bar

- RLS present on every new/altered table; inserts include `user_id`.
- Zod schema exists and is used before any DB read/write with user input.
- Rate limiting on public routes; auth check via `supabase.auth.getUser()` before side effects.
- Model assignment preserved: Haiku for extraction, Sonnet for reasoning. No Opus. A diff that introduces a new LLM call must justify the model choice.
- Dork queries for company-first search remain template-based (no LLM), per `build-queries.ts` convention.
- No `console.log` left in production paths — use `AgentLogEntry` for agent steps.
- New imports resolve under `@/` alias, not relative paths deeper than one level.

## Resource Strategy

- Request a second pass from a specialist agent (`security-auditor`, `database-specialist`) when the diff crosses their domain — don't try to cover everything alone.
- Pull `.context/docs/architecture.md` into review context when the layer boundary is ambiguous.
- When the review reveals a recurring class of bug, capture the rule in `.context/napkin.md` so it's enforced automatically next session.
