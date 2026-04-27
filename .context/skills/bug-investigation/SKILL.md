---
type: skill
name: Bug Investigation
description: Systematic bug investigation and root cause analysis
skillSlug: bug-investigation
phases: [E, V]
generated: 2026-04-22
status: filled
scaffoldVersion: "2.0.0"
---

# Bug Investigation

## Workflow

1. Reproduce deterministically. For prospecting/discovery bugs, open `agent_runs` in Supabase, find the failing run, and inspect its `log` (AgentLogEntry[]) top-to-bottom. The log captures every node step.
2. Identify the layer from the stack or log: LangGraph node (`src/lib/agent/nodes/**`, `src/lib/agent/company-discovery/nodes/**`), integration (`apify.ts`, `firecrawl-enrich.ts`, `google-search.ts`, `claude-cli.ts`, `linkedin-playwright.ts`), database/RLS (Supabase), UI stream consumer (`agent-feed.tsx`, `company-list.tsx`).
3. Check environment first — `src/lib/env.ts` has `required`/`optional` helpers; missing vars crash at boot. Confirm `.env.local` has the key the failing path reads.
4. For LinkedIn-side failures, distinguish the two classes explicitly: `LinkedInAuthError` (session expired → surface re-login modal), `LinkedInLimitError` (rate limited → check `linkedin_usage` table). Apify paths fail differently — look for non-200s from `runActorSync` in `src/lib/apify.ts`.
5. For scoring/analysis bugs, re-run the Claude call in isolation: `callClaudeJSON` rejects on invalid JSON. Log the raw CLI output with `DEBUG_CLAUDE_CLI=1` before blaming the model.
6. For RLS-looking bugs ("empty result where data exists"), verify the query runs with the authenticated client, that `user_id` is being written on insert, and that `auth.uid()` matches. Never debug by switching to service-role — fix the RLS condition.
7. For SSE bugs, open the browser Network tab → EventStream. If events arrive but UI doesn't update, the bug is in the feed reducer, not the server. If events don't arrive, the stream is closing early (unhandled rejection in the graph).
8. Write a regression test or, lacking a test framework, a reproducible repro script under `scripts/` (see `scripts/test-discovery.ts`).
9. Fix at the root cause. If the only way to reproduce is via the full pipeline, isolate the failing node first.

## Examples

```bash
# Trace a run end-to-end
psql $DATABASE_URL -c "select id, status, started_at, log from agent_runs where id = '...' "

# Re-run a discovery locally against a known-bad query
DEBUG_CLAUDE_CLI=1 npx tsx scripts/test-discovery.ts "acme corp"

# Check LinkedIn daily budget before blaming code
psql $DATABASE_URL -c "select * from linkedin_usage where date = current_date"
```

```ts
// Isolate a single LangGraph node by calling it directly
import { analyzeCompany } from "@/lib/agent/company-discovery/nodes/analyze-company";
const next = await analyzeCompany({ /* minimal state */ });
console.log(next);
```

## Quality Bar

- Never swallow errors with empty catch blocks — let them bubble into `agent_runs.log`.
- Never add a try/catch to "make the bug go away." The only acceptable broad catches are around LLM JSON parsing (with a retry counter) and LinkedIn rate limits.
- Confirm the fix by reproducing the original failure path and watching it succeed, not by the absence of the original symptom.
- When a bug crosses layers (e.g., UI says "stuck", graph says "retrying"), fix the miscommunication, not just one side.
- Two retry counters are load-bearing: `searchRetries` (no-results, max 8) vs `errorRetries` (exceptions, max 3). Preserve the distinction.

## Resource Strategy

- Use `agent_runs.log` as the primary artifact — add new log entries via `AgentLogEntry` rather than `console.log` inside nodes.
- Create a throwaway `scripts/debug-<topic>.ts` when a bug needs reproduction in isolation; delete it after the fix or promote it to a fixture if reused.
- Add a row to `rejected_leads` / `rejected_companies` when the bug is a data-quality issue, so the cross-run dedup absorbs it.
