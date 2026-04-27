---
type: skill
name: Test Generation
description: Generate comprehensive test cases for code
skillSlug: test-generation
phases: [E, V]
generated: 2026-04-22
status: filled
scaffoldVersion: "2.0.0"
---

# Test Generation

## Workflow

1. Acknowledge the state of testing: the repo currently has **no unit/integration test framework** configured (empty `testFrameworks` in the codebase map). Type-check + lint + manual dev-server verification is the current safety net. New test infrastructure is a deliberate decision, not an assumption.
2. Choose the lightest workable approach:
   - **For pure functions** (Zod schemas, dork builders, `shouldRetryOrStop`, helpers in `src/lib/utils.ts`): add Vitest when the first test lands. Single `npm install -D vitest`; config in `vitest.config.ts` mirroring `tsconfig`.
   - **For LangGraph nodes**: exercise them in isolation via a throwaway `scripts/test-<node>.ts` + `npx tsx` until we commit to a framework. Nodes are pure `(state) => Partial<state>`, which makes this cheap.
   - **For API routes**: the SSE nature makes them awkward for unit tests; prefer a `scripts/probe-<route>.ts` that drives a real request and asserts the event stream.
   - **For UI**: Playwright is already a dev dependency (used for LinkedIn scraping). A smoke test at `scripts/e2e-<flow>.ts` is fine until dedicated E2E emerges.
3. Start with contract tests: given a Zod schema, assert the accept/reject boundary for each required field. Cheap, catches schema regressions.
4. For agent nodes, cover the branching edges of the graph — `shouldRetryOrStop`, `hasCandidate`, `isValid`, `meetsThreshold`, `shouldContinue` in `src/lib/agent/graph.ts`. These are pure functions that decide pipeline flow.
5. Mock external calls (Apify, Firecrawl, Serper, Claude CLI) at the module boundary, not inside the node. Keep mocks colocated with the test.
6. When a bug is fixed, add a regression test or a `scripts/repro-<bug>.ts` so the fix doesn't silently regress.

## Examples

```ts
// Contract test for a Zod schema (vitest)
// tests/validations/schemas.test.ts
import { describe, it, expect } from "vitest";
import { ProspectRequestInputSchema } from "@/lib/validations/schemas";

describe("ProspectRequestInputSchema", () => {
  it("requires at least one target role", () => {
    const r = ProspectRequestInputSchema.safeParse({ targetRoles: [] });
    expect(r.success).toBe(false);
  });
  it("accepts minimal valid payload", () => {
    const r = ProspectRequestInputSchema.safeParse({
      targetRoles: ["CTO"],
      scope: "companies",
    });
    expect(r.success).toBe(true);
  });
});
```

```ts
// Graph branch test for a pure decision helper
import { shouldRetryOrStop } from "@/lib/agent/graph";

it("stops after searchRetries hits 8", () => {
  expect(shouldRetryOrStop({ searchRetries: 8, errorRetries: 0 })).toBe("stop");
});
it("continues on recoverable error", () => {
  expect(shouldRetryOrStop({ searchRetries: 2, errorRetries: 1 })).toBe("retry");
});
```

```ts
// Probe script for an SSE route (no framework required)
// scripts/probe-prospect.ts
import { EventSource } from "eventsource";
const es = new EventSource("http://localhost:3000/api/prospect?...");
es.onmessage = (e) => console.log(JSON.parse(e.data));
```

## Quality Bar

- Tests run on every commit (once CI exists) or before push (until then).
- No test depends on live external APIs; mock at the module boundary.
- Fixture data uses realistic but anonymized values — never real leads.
- A failing test points to a specific behavior, not "something changed".
- Regression tests reference the bug's symptom in their name.

## Resource Strategy

- Don't introduce a test framework just to write one test. Batch it with a planned initiative, documented in a `docs/plans/YYYY-MM-DD-testing-foundation.md` if you're starting it.
- Keep `scripts/` flat; delete one-off repro scripts after the fix lands unless they codify a recurring smoke test.
- For pipeline coverage, prefer testing the `graph.ts` decision functions first — high ROI per line.
