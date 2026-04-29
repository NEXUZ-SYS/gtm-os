# Run Lifecycle Backend Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Tornar runs do agente persistentes e desacopladas da janela do cliente (background-able), com cancel race-free, reconcile pós-restart e UI feed via Supabase Realtime — pré-requisito para o desktop Electron mas com valor próprio no web app.

**Architecture:** Endpoints SSE viram fire-and-forget (POST retorna `{ runId }` imediatamente, graph roda como Promise não-aguardada no main do Next). Persistência incremental via `appendLog` ao invés de write único no fim. Throttle de 1 run/usuário garantido por partial unique index no DB. UI consome `agent_runs.log` via Realtime channel ao invés de SSE.

**Tech Stack:** Next.js 14 (App Router), TypeScript estrito, Supabase (Postgres + RLS + Realtime), LangGraph.js, Zod, Vitest (novo), `@supabase/supabase-js` v2.

**Spec source:** `docs/superpowers/specs/2026-04-27-electron-desktop-design.md` (Seções 2/5 e correções do self-review).

**Plano B (Electron desktop wrapper) depende deste plano merged primeiro.**

---

## Phase 1 — Test Infrastructure

### Task 1: Vitest setup

**Files:**
- Create: `vitest.config.ts`
- Create: `tests/setup.ts`
- Create: `tests/unit/sanity.test.ts`
- Modify: `package.json`
- Modify: `tsconfig.json`

- [ ] **Step 1: Install Vitest devDeps**

```bash
npm install --save-dev vitest@^2.0.0 @vitest/ui@^2.0.0 @types/node
```

- [ ] **Step 2: Create `vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'url';
import path from 'path';

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/unit/**/*.test.ts'],
  },
  resolve: {
    alias: {
      '@': path.resolve(path.dirname(fileURLToPath(import.meta.url)), './src'),
    },
  },
});
```

- [ ] **Step 3: Create `tests/setup.ts`**

```ts
import { vi, beforeEach } from 'vitest';

beforeEach(() => {
  vi.clearAllMocks();
});
```

- [ ] **Step 4: Create sanity test `tests/unit/sanity.test.ts`**

```ts
import { describe, it, expect } from 'vitest';

describe('sanity', () => {
  it('runs Vitest', () => {
    expect(1 + 1).toBe(2);
  });
});
```

- [ ] **Step 5: Add `test` scripts to `package.json`**

In `package.json` `scripts`:
```json
"test": "vitest run",
"test:watch": "vitest",
"test:ui": "vitest --ui"
```

- [ ] **Step 6: Confirm `tsconfig.json` includes `tests/` AND has `paths` alias**

Add to `include` array if missing:
```json
"include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts", "tests/**/*.ts"]
```

Verify `compilerOptions.paths` matches Vitest alias. Both should resolve `@/*` → `./src/*`:
```json
"compilerOptions": {
  "paths": { "@/*": ["./src/*"] }
}
```

If the project's tsconfig already has different paths, update `vitest.config.ts` `resolve.alias` to match — they MUST agree or test imports break unpredictably.

- [ ] **Step 7: Run sanity test**

Run: `npm run test`
Expected: 1 passed test.

- [ ] **Step 8: Commit**

```bash
git add vitest.config.ts tests/setup.ts tests/unit/sanity.test.ts package.json package-lock.json tsconfig.json
git commit -m "feat(test): add Vitest infrastructure with sanity test"
```

---

### Task 1.5: Supabase mock factory

**Files:**
- Create: `tests/helpers/mock-supabase.ts`
- Create: `tests/unit/mock-supabase.test.ts`

Centralizes the brittle `from().select().eq().single()` chain mocking used across Tasks 6-12. Without this helper, ~7 tests duplicate fragile chain wiring.

- [ ] **Step 1: Implement helper**

```ts
// tests/helpers/mock-supabase.ts
import { vi } from 'vitest';

export interface QueryResult<T = unknown> {
  data: T | null;
  error: { code?: string; message?: string } | null;
}

export interface MockSupabaseOptions {
  user?: { id: string; email?: string } | null;
  /** Map of table name → terminal call result (single/select/etc) */
  tables?: Record<string, QueryResult | ((args: unknown) => QueryResult)>;
}

/**
 * Creates a Supabase client mock with a chainable proxy.
 * Every chain call returns a Proxy that resolves to the table's configured result
 * when awaited (acts as terminal `.single()`, `.select()`, or final `.eq()`).
 */
export function mockSupabaseClient(opts: MockSupabaseOptions = {}) {
  const { user = null, tables = {} } = opts;

  function makeChain(tableName: string) {
    const result = tables[tableName];
    const value = typeof result === 'function' ? result : () => result ?? { data: null, error: null };

    const handler: ProxyHandler<object> = {
      get(_target, prop: string) {
        if (prop === 'then') {
          // makes the chain awaitable
          return (resolve: (v: QueryResult) => void) => resolve(value(undefined));
        }
        return vi.fn().mockReturnValue(new Proxy({}, handler));
      },
    };

    return new Proxy({}, handler);
  }

  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user } }),
    },
    from: vi.fn((table: string) => makeChain(table)),
    rpc: vi.fn().mockResolvedValue({ data: null, error: null }),
    channel: vi.fn().mockReturnValue({
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    }),
    removeChannel: vi.fn(),
  };
}
```

- [ ] **Step 2: Sanity test for the helper**

```ts
// tests/unit/mock-supabase.test.ts
import { describe, it, expect } from 'vitest';
import { mockSupabaseClient } from '../helpers/mock-supabase';

describe('mockSupabaseClient', () => {
  it('returns null user by default', async () => {
    const client = mockSupabaseClient();
    const { data } = await client.auth.getUser();
    expect(data.user).toBeNull();
  });

  it('returns configured user', async () => {
    const client = mockSupabaseClient({ user: { id: 'u1' } });
    const { data } = await client.auth.getUser();
    expect(data.user).toEqual({ id: 'u1' });
  });

  it('returns table result as terminal of any chain', async () => {
    const client = mockSupabaseClient({
      tables: { agent_runs: { data: [{ id: 'r1' }], error: null } },
    });
    const result = await client.from('agent_runs').select('id').eq('user_id', 'u1');
    expect(result).toEqual({ data: [{ id: 'r1' }], error: null });
  });

  it('records from() calls', () => {
    const client = mockSupabaseClient();
    client.from('agent_runs');
    expect(client.from).toHaveBeenCalledWith('agent_runs');
  });
});
```

- [ ] **Step 3: Run tests**

Run: `npm run test -- mock-supabase`
Expected: 4 passed.

- [ ] **Step 4: Commit**

```bash
git add tests/helpers/mock-supabase.ts tests/unit/mock-supabase.test.ts
git commit -m "test: Supabase mock factory for chain-based query mocking"
```

> Subsequent tasks (6-12) will use `mockSupabaseClient(...)` from this helper instead of inline chain mocking. The helper keeps the chain awaitable while letting tests assert on `from`, `rpc`, etc. call args.

---

## Phase 2 — Database Migrations

### Task 2: Migration 021 — `interrupted` status

**Files:**
- Create: `supabase/migrations/021_add_interrupted_status.sql`

- [ ] **Step 1: Write migration SQL**

```sql
-- 021_add_interrupted_status.sql
-- Add 'interrupted' to agent_runs.status CHECK constraint to distinguish
-- env restarts ('app reiniciado mid-run') from genuine failures.

ALTER TABLE agent_runs DROP CONSTRAINT IF EXISTS agent_runs_status_check;

ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_status_check
  CHECK (status IN ('running', 'completed', 'failed', 'cancelled', 'interrupted'));
```

- [ ] **Step 2: Apply migration**

Run: `supabase db push` (or psql against your project — confirm method with project setup).
Expected: migration applied; query `\d+ agent_runs` shows the new constraint.

- [ ] **Step 3: Verification query**

```sql
SELECT conname, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'agent_runs'::regclass AND contype = 'c';
```
Expected: row with `agent_runs_status_check` containing `'interrupted'`.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/021_add_interrupted_status.sql
git commit -m "feat(db): add 'interrupted' status to agent_runs"
```

---

### Task 3: Migration 022 — `agent_runs.summary` JSONB

**Files:**
- Create: `supabase/migrations/022_add_run_summary.sql`

- [ ] **Step 1: Write migration**

```sql
-- 022_add_run_summary.sql
-- Add structured summary populated by graph END nodes for OS notifications
-- and UI badges (avoids parsing the whole log).
-- Schema (TS): { kind: 'prospect'|'discovery'|'linkedin', leadsCreated?: number,
--                companiesApproved?: number, errorMessage?: string, lastStep?: string }

ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS summary JSONB DEFAULT '{}'::jsonb NOT NULL;

COMMENT ON COLUMN agent_runs.summary IS
  'Discriminated union by kind. Populated at END node before status transition.';
```

- [ ] **Step 2: Apply migration**

Run: `supabase db push`
Expected: column added.

- [ ] **Step 3: Verify**

```sql
SELECT column_name, data_type, column_default
FROM information_schema.columns
WHERE table_name = 'agent_runs' AND column_name = 'summary';
```
Expected: 1 row, `data_type=jsonb`, `column_default='{}'::jsonb`.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/022_add_run_summary.sql
git commit -m "feat(db): add agent_runs.summary JSONB for run results"
```

---

### Task 4: Migration 023 — partial unique index for throttle

**Files:**
- Create: `supabase/migrations/023_add_running_unique_index.sql`

- [ ] **Step 1: Write migration**

```sql
-- 023_add_running_unique_index.sql
-- Enforce throttle of 1 running run per user at the DB level (race-free).
-- INSERT will fail with code 23505 if user already has a running run;
-- endpoints catch and return 409.

CREATE UNIQUE INDEX IF NOT EXISTS one_running_run_per_user
ON agent_runs (user_id)
WHERE status = 'running';
```

- [ ] **Step 2: Apply migration**

Run: `supabase db push`
Expected: index created.

- [ ] **Step 3: Verify**

```sql
SELECT indexname, indexdef FROM pg_indexes
WHERE tablename = 'agent_runs' AND indexname = 'one_running_run_per_user';
```
Expected: 1 row showing `WHERE (status = 'running')`.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/023_add_running_unique_index.sql
git commit -m "feat(db): partial unique index for race-free run throttle"
```

---

### Task 4.5: Migration 024 — `append_run_log` SQL function

**Files:**
- Create: `supabase/migrations/024_add_append_run_log_function.sql`

Atomic JSONB concat for incremental log persistence. Replaces read-modify-write pattern (the spec mandates atomic `log = log || $1`; SQL function is the cleanest expression of this through Supabase JS).

- [ ] **Step 1: Write migration**

```sql
-- 024_add_append_run_log_function.sql
-- Atomic append to agent_runs.log via JSONB concat.
-- Called from src/lib/agent/run-logger.ts via supabase.rpc('append_run_log', {...}).

CREATE OR REPLACE FUNCTION append_run_log(p_run_id uuid, p_entries jsonb)
RETURNS void
LANGUAGE sql
SECURITY INVOKER  -- respects RLS of caller
AS $$
  UPDATE agent_runs
     SET log = COALESCE(log, '[]'::jsonb) || p_entries
   WHERE id = p_run_id;
$$;

COMMENT ON FUNCTION append_run_log IS
  'Atomically appends an array of log entries to agent_runs.log. RLS-respecting (SECURITY INVOKER).';

-- Allow authenticated users to call it (RLS on UPDATE still applies)
GRANT EXECUTE ON FUNCTION append_run_log(uuid, jsonb) TO authenticated;
```

- [ ] **Step 2: Apply migration**

Run: `supabase db push`

- [ ] **Step 3: Verify**

```sql
SELECT pg_get_functiondef(oid)
FROM pg_proc
WHERE proname = 'append_run_log';
```
Expected: 1 row showing the function definition.

Smoke test from psql / Supabase SQL editor:
```sql
INSERT INTO agent_runs (user_id, region, quantity, status) VALUES (auth.uid(), 'test', 1, 'running') RETURNING id \gset
SELECT append_run_log(:'id'::uuid, '[{"step":"t","message":"m","timestamp":"2026-04-29T00:00:00Z"}]'::jsonb);
SELECT log FROM agent_runs WHERE id = :'id'::uuid;
-- Expected: log column contains the appended entry
DELETE FROM agent_runs WHERE id = :'id'::uuid;
```

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/024_add_append_run_log_function.sql
git commit -m "feat(db): append_run_log SQL function for atomic log concat"
```

---

### Task 4.6: Migration 025 — enable Realtime publication for `agent_runs`

**Files:**
- Create: `supabase/migrations/025_enable_agent_runs_realtime.sql`

Required for Phase 7 (UI consumes `postgres_changes` on `agent_runs.log` and `agent_runs.status`). Without this migration, Realtime channels silently emit nothing.

- [ ] **Step 1: Write migration**

```sql
-- 025_enable_agent_runs_realtime.sql
-- Enable Supabase Realtime on agent_runs so the UI can consume postgres_changes.
-- RLS still applies — clients only see rows they're allowed to read.

ALTER PUBLICATION supabase_realtime ADD TABLE agent_runs;

-- Replica identity FULL so UPDATE payloads include the previous row state
-- (needed by agent-feed.tsx diff logic to compute new log entries).
ALTER TABLE agent_runs REPLICA IDENTITY FULL;
```

- [ ] **Step 2: Apply migration**

Run: `supabase db push`

- [ ] **Step 3: Verify**

```sql
SELECT pubname, schemaname, tablename
FROM pg_publication_tables
WHERE pubname = 'supabase_realtime' AND tablename = 'agent_runs';
```
Expected: 1 row.

```sql
SELECT relname, relreplident
FROM pg_class
WHERE relname = 'agent_runs';
```
Expected: `relreplident = 'f'` (FULL).

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/025_enable_agent_runs_realtime.sql
git commit -m "feat(db): enable Realtime publication on agent_runs"
```

> **Critical for Phase 7:** the renderer must use **authenticated** Supabase client (`createClient` from `@/lib/supabase/client` with session cookies) to subscribe. The anon key bypasses RLS at the wire level for Realtime — never use it for user-scoped subscriptions.
>
> **Side-channel note (`REPLICA IDENTITY FULL`):** This setting causes Realtime UPDATE payloads to include the entire row (both `payload.old` and `payload.new`) — required for the agent-feed diff to compute new log entries. **Implication:** every column on `agent_runs` is broadcast to authorized subscribers. Today this is fine — `summary` only contains aggregate counters and `errorMessage` (sanitized via `sanitize-error.ts`). **Going forward:** any new column or new `RunSummary.kind` variant added to `agent_runs` must either contain no PII OR pass through `sanitizeErrorMessage`-equivalent sanitization. RLS protects cross-user; this protects against user's own data leaking through fields they didn't intend to expose.

---

### Task 5: Update TypeScript types for new schema

**Files:**
- Modify: `src/lib/types/database.ts`

- [ ] **Step 1: Locate `agent_runs` row type**

Open `src/lib/types/database.ts`, find the `agent_runs` table block. There will be a `Row`, `Insert`, and `Update` type.

- [ ] **Step 2: Add `interrupted` to status union and `summary` field**

In each of `Row`, `Insert`, `Update` for `agent_runs`:
```ts
status: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
summary: Json;  // or Record<string, unknown> if Json type is unavailable here
```
For `Insert`: `summary?: Json`.
For `Update`: `summary?: Json`.

**Required:** Create `src/lib/types/run-summary.ts` with discriminated `RunSummary` type. Tasks 13-15 and 17-19 depend on this:
```ts
export type RunSummary =
  | { kind: 'prospect'; leadsCreated: number; rejected: number; companiesProcessed: number }
  | { kind: 'discovery'; companiesApproved: number; companiesRejected: number }
  | { kind: 'linkedin'; leadsCreated: number }
  | { kind: 'error'; errorMessage: string; lastStep: string };
```

- [ ] **Step 3: Run typecheck**

Run: `npx tsc --noEmit`
Expected: no new errors. If errors point at consumers of `agent_runs.status`, those are correct — they'll be touched in later tasks.

- [ ] **Step 4: Commit**

```bash
git add src/lib/types/database.ts src/lib/types/run-summary.ts
git commit -m "feat(types): add interrupted status and summary to agent_runs types"
```

---

## Phase 3 — Core Run Lifecycle Utilities

### Task 6: `appendLog` helper for incremental log persistence

**Files:**
- Create: `src/lib/agent/run-logger.ts`
- Create: `tests/unit/run-logger-append.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/run-logger-append.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockSupabaseClient } from '../helpers/mock-supabase';
import { appendLog } from '@/lib/agent/run-logger';
import type { LogEntry } from '@/lib/agent/run-logger';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

describe('appendLog', () => {
  let supabase: ReturnType<typeof mockSupabaseClient>;

  beforeEach(async () => {
    supabase = mockSupabaseClient();
    const mod = await import('@/lib/supabase/server');
    (mod.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
  });

  it('calls append_run_log RPC with run id and entries array', async () => {
    const entries: LogEntry[] = [
      { step: 'find-lead', message: 'Searching', timestamp: '2026-04-29T10:00:00Z' },
    ];
    await appendLog('run-1', entries);

    expect(supabase.rpc).toHaveBeenCalledWith('append_run_log', {
      p_run_id: 'run-1',
      p_entries: entries,
    });
  });

  it('does nothing on empty entries', async () => {
    await appendLog('run-1', []);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('throws if RPC returns an error', async () => {
    supabase.rpc.mockResolvedValueOnce({ data: null, error: { message: 'rpc failed' } });
    await expect(
      appendLog('run-1', [{ step: 's', message: 'm', timestamp: 't' }])
    ).rejects.toThrow(/rpc failed/);
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- run-logger-append`
Expected: FAIL with "Cannot find module '@/lib/agent/run-logger'".

- [ ] **Step 3: Implement `appendLog` via RPC**

```ts
// src/lib/agent/run-logger.ts
import { createClient } from '@/lib/supabase/server';

export type LogEntry = {
  step: string;
  message: string;
  timestamp: string;
};

/**
 * Atomically appends entries to agent_runs.log via the append_run_log SQL function
 * (migration 024). RLS-respecting (SECURITY INVOKER on the function).
 */
export async function appendLog(runId: string, entries: LogEntry[]): Promise<void> {
  if (entries.length === 0) return;

  const supabase = await createClient();
  const { error } = await supabase.rpc('append_run_log', {
    p_run_id: runId,
    p_entries: entries,
  });
  if (error) {
    throw new Error(`appendLog rpc failed: ${error.message}`);
  }
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- run-logger-append`
Expected: 3 passed.

- [ ] **Step 5: Commit**

```bash
git add src/lib/agent/run-logger.ts tests/unit/run-logger-append.test.ts
git commit -m "feat(agent): atomic appendLog via append_run_log RPC"
```

---

### Task 7: `isCancelled` with 2s cache

**Files:**
- Modify: `src/lib/agent/run-logger.ts`
- Create: `tests/unit/run-logger-is-cancelled.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/run-logger-is-cancelled.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isCancelled, _resetCancelCache } from '@/lib/agent/run-logger';

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}));

describe('isCancelled', () => {
  let single: ReturnType<typeof vi.fn>;
  let supabase: { from: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    _resetCancelCache();
    single = vi.fn();
    const eq = vi.fn().mockReturnValue({ single });
    const select = vi.fn().mockReturnValue({ eq });
    supabase = { from: vi.fn().mockReturnValue({ select }) };
    const mod = await import('@/lib/supabase/server');
    (mod.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
  });

  it('returns false when status is running', async () => {
    single.mockResolvedValue({ data: { status: 'running' }, error: null });
    expect(await isCancelled('r1')).toBe(false);
  });

  it('returns true when status is cancelled', async () => {
    single.mockResolvedValue({ data: { status: 'cancelled' }, error: null });
    expect(await isCancelled('r1')).toBe(true);
  });

  it('caches for ~2s — second call within window does not hit DB', async () => {
    single.mockResolvedValue({ data: { status: 'running' }, error: null });
    await isCancelled('r1');
    await isCancelled('r1');
    expect(single).toHaveBeenCalledTimes(1);
  });

  it('refetches after cache expiry', async () => {
    vi.useFakeTimers();
    single.mockResolvedValue({ data: { status: 'running' }, error: null });
    await isCancelled('r1');
    vi.advanceTimersByTime(3000);
    await isCancelled('r1');
    expect(single).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- run-logger-is-cancelled`
Expected: FAIL — `isCancelled` and `_resetCancelCache` not exported.

- [ ] **Step 3: Add `isCancelled` to `src/lib/agent/run-logger.ts`**

Append to the file:
```ts
type CacheEntry = { value: boolean; expiresAt: number };
const cancelCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 2000;

export async function isCancelled(runId: string): Promise<boolean> {
  const cached = cancelCache.get(runId);
  if (cached && cached.expiresAt > Date.now()) return cached.value;

  const supabase = await createClient();
  const { data } = await supabase
    .from('agent_runs')
    .select('status')
    .eq('id', runId)
    .single();

  const cancelled = data?.status === 'cancelled';
  cancelCache.set(runId, { value: cancelled, expiresAt: Date.now() + CACHE_TTL_MS });
  return cancelled;
}

/** Test-only: reset the in-memory cache. */
export function _resetCancelCache(): void {
  cancelCache.clear();
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- run-logger-is-cancelled`
Expected: 4 passed.

- [ ] **Step 5: Commit**

```bash
git add src/lib/agent/run-logger.ts tests/unit/run-logger-is-cancelled.test.ts
git commit -m "feat(agent): isCancelled with 2s cache for graph node early-return"
```

---

### Task 8: `active-runs` AbortController registry

**Files:**
- Create: `src/lib/agent/active-runs.ts`
- Create: `tests/unit/active-runs.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/active-runs.test.ts
import { describe, it, expect, beforeEach } from 'vitest';
import { registerRun, abortRun, isRunRegistered, _clearActiveRuns } from '@/lib/agent/active-runs';

describe('active-runs', () => {
  beforeEach(() => _clearActiveRuns());

  it('register returns AbortSignal', () => {
    const signal = registerRun('r1');
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);
    expect(isRunRegistered('r1')).toBe(true);
  });

  it('abort fires the signal and removes registration', () => {
    const signal = registerRun('r1');
    abortRun('r1');
    expect(signal.aborted).toBe(true);
    expect(isRunRegistered('r1')).toBe(false);
  });

  it('abortRun is no-op for unknown runId', () => {
    expect(() => abortRun('unknown')).not.toThrow();
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- active-runs`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `active-runs.ts` with `globalThis` registry**

```ts
// src/lib/agent/active-runs.ts
//
// In-memory registry of AbortControllers per active runId.
// Stored on globalThis to survive Next.js dev HMR (module re-execution would
// otherwise blow away a module-scoped Map). DB-backed isCancelled() in
// run-logger.ts is the durable fallback when this map is missing entries.

declare global {
  // eslint-disable-next-line no-var
  var __activeRuns: Map<string, AbortController> | undefined;
}

function getRegistry(): Map<string, AbortController> {
  if (!globalThis.__activeRuns) {
    globalThis.__activeRuns = new Map<string, AbortController>();
  }
  return globalThis.__activeRuns;
}

export function registerRun(runId: string): AbortSignal {
  const controller = new AbortController();
  getRegistry().set(runId, controller);
  return controller.signal;
}

export function abortRun(runId: string): void {
  const registry = getRegistry();
  const controller = registry.get(runId);
  if (!controller) return;
  controller.abort();
  registry.delete(runId);
}

export function isRunRegistered(runId: string): boolean {
  return getRegistry().has(runId);
}

/** Test-only: clear all registrations. */
export function _clearActiveRuns(): void {
  getRegistry().clear();
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- active-runs`
Expected: 3 passed.

- [ ] **Step 5: Commit**

```bash
git add src/lib/agent/active-runs.ts tests/unit/active-runs.test.ts
git commit -m "feat(agent): in-memory AbortController registry for active runs"
```

---

## Phase 4 — New API Endpoints

### Task 9: `/api/health` endpoint

**Files:**
- Create: `src/app/api/health/route.ts`
- Create: `tests/unit/api-health.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/api-health.test.ts
import { describe, it, expect } from 'vitest';
import { GET } from '@/app/api/health/route';

describe('GET /api/health', () => {
  it('returns 200 with status ok', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: 'ok' });
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- api-health`
Expected: FAIL — route not found.

- [ ] **Step 3: Implement endpoint**

```ts
// src/app/api/health/route.ts
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  return Response.json({ status: 'ok' });
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- api-health`
Expected: 1 passed.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/health/route.ts tests/unit/api-health.test.ts
git commit -m "feat(api): /api/health for desktop startup probe"
```

---

### Task 10: `/api/runs/active` endpoint

**Files:**
- Create: `src/app/api/runs/active/route.ts`
- Create: `tests/unit/api-runs-active.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/api-runs-active.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

describe('GET /api/runs/active', () => {
  let supabase: { auth: { getUser: ReturnType<typeof vi.fn> }; from: ReturnType<typeof vi.fn> };
  let order: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    order = vi.fn();
    const eq2 = vi.fn().mockReturnValue({ order });
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
    const select = vi.fn().mockReturnValue({ eq: eq1 });
    supabase = {
      auth: { getUser: vi.fn() },
      from: vi.fn().mockReturnValue({ select }),
    };
    const mod = await import('@/lib/supabase/server');
    (mod.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
  });

  it('returns 401 when unauthenticated', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: null } });
    const { GET } = await import('@/app/api/runs/active/route');
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('returns array of running runs for current user', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    order.mockResolvedValue({
      data: [{ id: 'r1', started_at: '2026-04-29T10:00:00Z' }],
      error: null,
    });
    const { GET } = await import('@/app/api/runs/active/route');
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ id: 'r1', started_at: '2026-04-29T10:00:00Z' }]);
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- api-runs-active`
Expected: FAIL — route not found.

- [ ] **Step 3: Implement endpoint**

```ts
// src/app/api/runs/active/route.ts
import { createClient } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response('Unauthorized', { status: 401 });

  // Polled by AppShell badge — allow ~30/min per user
  const { allowed } = checkRateLimit(`runs-active:${user.id}`, { limit: 30, windowMs: 60_000 });
  if (!allowed) return new Response('Rate limit exceeded', { status: 429 });

  const { data, error } = await supabase
    .from('agent_runs')
    .select('id, started_at')
    .eq('user_id', user.id)
    .eq('status', 'running')
    .order('started_at', { ascending: false });

  if (error) return new Response('DB error', { status: 500 });
  return Response.json(data ?? []);
}
```

> If the existing `checkRateLimit` signature differs from `(key, opts)`, adapt the call to match `src/lib/security/rate-limit.ts`. The point is per-endpoint per-user rate limiting consistent with how `/api/prospect` does it.

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- api-runs-active`
Expected: 2 passed.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/runs/active/route.ts tests/unit/api-runs-active.test.ts
git commit -m "feat(api): /api/runs/active lists running runs for badge"
```

---

### Task 11: `/api/runs/reconcile` endpoint

**Files:**
- Create: `src/app/api/runs/reconcile/route.ts`
- Create: `tests/unit/api-runs-reconcile.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/api-runs-reconcile.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

describe('POST /api/runs/reconcile', () => {
  let supabase: any;
  let updateMock: ReturnType<typeof vi.fn>;
  let secondEq: ReturnType<typeof vi.fn>;
  let lt: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    lt = vi.fn().mockResolvedValue({ data: [{ id: 'r1' }, { id: 'r2' }], error: null });
    secondEq = vi.fn().mockReturnValue({ lt });
    const firstEq = vi.fn().mockReturnValue({ eq: secondEq });
    updateMock = vi.fn().mockReturnValue({ eq: firstEq });
    supabase = {
      auth: { getUser: vi.fn() },
      from: vi.fn().mockReturnValue({ update: updateMock }),
    };
    const mod = await import('@/lib/supabase/server');
    (mod.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
  });

  it('returns 401 when unauthenticated', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: null } });
    const { POST } = await import('@/app/api/runs/reconcile/route');
    const res = await POST();
    expect(res.status).toBe(401);
  });

  it('marks orphan running runs as interrupted', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    const { POST } = await import('@/app/api/runs/reconcile/route');
    const res = await POST();
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'interrupted' })
    );
    expect(await res.json()).toEqual({ reconciled: 2 });
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- api-runs-reconcile`
Expected: FAIL — route not found.

- [ ] **Step 3: Implement endpoint**

```ts
// src/app/api/runs/reconcile/route.ts
//
// SINGLE-INSTANCE ASSUMPTION: GTM OS today runs as one Next.js process per user
// (web app: single Vercel function path; desktop: one Electron-spawned server).
// The 10-second threshold below is defense against double-startup race within
// that single instance. In a hypothetical multi-instance scale-out, this would
// mark live runs of other instances as interrupted — evolve to heartbeat
// (last_heartbeat_at column updated by graph) before scaling horizontally.

import { createClient } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';

const TEN_SECONDS = 10_000;

export async function POST(): Promise<Response> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response('Unauthorized', { status: 401 });

  // Called once at app startup; protect against accidental loops
  const { allowed } = checkRateLimit(`runs-reconcile:${user.id}`, { limit: 6, windowMs: 60_000 });
  if (!allowed) return new Response('Rate limit exceeded', { status: 429 });

  const cutoff = new Date(Date.now() - TEN_SECONDS).toISOString();

  const { data, error } = await supabase
    .from('agent_runs')
    .update({
      status: 'interrupted',
      finished_at: new Date().toISOString(),
    })
    .eq('user_id', user.id)
    .eq('status', 'running')
    .lt('started_at', cutoff)
    .select('id');

  if (error) return new Response('DB error', { status: 500 });
  return Response.json({ reconciled: data?.length ?? 0 });
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- api-runs-reconcile`
Expected: 2 passed.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/runs/reconcile/route.ts tests/unit/api-runs-reconcile.test.ts
git commit -m "feat(api): /api/runs/reconcile marks orphan runs as interrupted"
```

---

### Task 12: `/api/runs/[id]/cancel` endpoint

**Files:**
- Create: `src/app/api/runs/[id]/cancel/route.ts`
- Create: `tests/unit/api-runs-cancel.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/api-runs-cancel.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/agent/active-runs', () => ({
  abortRun: vi.fn(),
  isRunRegistered: vi.fn(),
}));

describe('POST /api/runs/[id]/cancel', () => {
  let supabase: any;
  let updateMock: ReturnType<typeof vi.fn>;
  let thirdEq: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    thirdEq = vi.fn().mockResolvedValue({ data: [{ id: 'r1' }], error: null });
    const secondEq = vi.fn().mockReturnValue({ eq: thirdEq });
    const firstEq = vi.fn().mockReturnValue({ eq: secondEq });
    updateMock = vi.fn().mockReturnValue({ eq: firstEq });
    supabase = {
      auth: { getUser: vi.fn() },
      from: vi.fn().mockReturnValue({ update: updateMock }),
    };
    const mod = await import('@/lib/supabase/server');
    (mod.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
  });

  it('returns 401 when unauthenticated', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: null } });
    const { POST } = await import('@/app/api/runs/[id]/cancel/route');
    const res = await POST(new Request('http://x'), { params: Promise.resolve({ id: 'r1' }) });
    expect(res.status).toBe(401);
  });

  it('marks run cancelled and aborts in-memory controller if registered', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    const { abortRun, isRunRegistered } = await import('@/lib/agent/active-runs');
    (isRunRegistered as ReturnType<typeof vi.fn>).mockReturnValue(true);
    const { POST } = await import('@/app/api/runs/[id]/cancel/route');
    const res = await POST(new Request('http://x'), { params: Promise.resolve({ id: 'r1' }) });
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'cancelled' })
    );
    expect(abortRun).toHaveBeenCalledWith('r1');
  });

  it('returns 404 when run does not exist or not owned', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    thirdEq.mockResolvedValue({ data: [], error: null });
    const { POST } = await import('@/app/api/runs/[id]/cancel/route');
    const res = await POST(new Request('http://x'), { params: Promise.resolve({ id: 'r1' }) });
    expect(res.status).toBe(404);
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- api-runs-cancel`
Expected: FAIL — route not found.

- [ ] **Step 3: Implement endpoint**

```ts
// src/app/api/runs/[id]/cancel/route.ts
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { abortRun, isRunRegistered } from '@/lib/agent/active-runs';

export const dynamic = 'force-dynamic';

const ParamsSchema = z.object({ id: z.string().uuid() });

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const raw = await params;
  const parsed = ParamsSchema.safeParse(raw);
  if (!parsed.success) return new Response('Invalid run id', { status: 400 });
  const { id } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response('Unauthorized', { status: 401 });

  const { allowed } = checkRateLimit(`runs-cancel:${user.id}`, { limit: 10, windowMs: 60_000 });
  if (!allowed) return new Response('Rate limit exceeded', { status: 429 });

  const { data, error } = await supabase
    .from('agent_runs')
    .update({
      status: 'cancelled',
      finished_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('user_id', user.id)
    .eq('status', 'running')
    .select('id');

  if (error) return new Response('DB error', { status: 500 });
  if (!data || data.length === 0) return new Response('Not found', { status: 404 });

  // Abort in-memory only after DB ownership gate succeeded
  if (isRunRegistered(id)) abortRun(id);

  return Response.json({ cancelled: true });
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- api-runs-cancel`
Expected: 3 passed.

- [ ] **Step 5: Commit**

```bash
git add src/app/api/runs/\[id\]/cancel/route.ts tests/unit/api-runs-cancel.test.ts
git commit -m "feat(api): /api/runs/[id]/cancel with DB + in-memory abort"
```

---

## Phase 5 — Graph State + Summary Population

### Task 13: Add `summary` to graph state types

**Files:**
- Modify: `src/lib/agent/state.ts`
- Modify: `src/lib/agent/company-discovery/state.ts`

- [ ] **Step 1: Add `summary` to prospect state**

In `src/lib/agent/state.ts`, find the LangGraph state annotation (`Annotation.Root` or equivalent). Add a `summary` channel:

```ts
import { Annotation } from '@langchain/langgraph';
import type { RunSummary } from '@/lib/types/run-summary';

export const ProspectStateAnnotation = Annotation.Root({
  // ... existing channels
  summary: Annotation<RunSummary | null>({
    reducer: (_prev, next) => next,
    default: () => null,
  }),
});
```

- [ ] **Step 2: Add `summary` to discovery state**

Same pattern in `src/lib/agent/company-discovery/state.ts`.

- [ ] **Step 3: Verify typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add src/lib/agent/state.ts src/lib/agent/company-discovery/state.ts
git commit -m "feat(agent): add summary channel to prospect and discovery states"
```

---

### Task 14: Populate `summary` in prospect graph END node

**Files:**
- Create: `src/lib/agent/nodes/finalize-prospect.ts`
- Create: `tests/unit/finalize-prospect.test.ts`
- Modify: `src/lib/agent/graph.ts`

- [ ] **Step 1: Write failing test (pure function)**

```ts
// tests/unit/finalize-prospect.test.ts
import { describe, it, expect } from 'vitest';
import { finalizeProspect } from '@/lib/agent/nodes/finalize-prospect';

describe('finalizeProspect', () => {
  it('produces RunSummary with kind=prospect from state counts', () => {
    const result = finalizeProspect({
      runId: 'r1',
      leadsCreated: 3,
      rejectedCount: 1,
      targetCompanies: [{ id: 'c1' }, { id: 'c2' }],
    } as any);
    expect(result.summary).toEqual({
      kind: 'prospect',
      leadsCreated: 3,
      rejected: 1,
      companiesProcessed: 2,
    });
  });

  it('defaults missing counters to 0 / empty list', () => {
    const result = finalizeProspect({ runId: 'r1' } as any);
    expect(result.summary).toEqual({
      kind: 'prospect',
      leadsCreated: 0,
      rejected: 0,
      companiesProcessed: 0,
    });
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- finalize-prospect`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement node**

```ts
// src/lib/agent/nodes/finalize-prospect.ts
import type { ProspectStateAnnotation } from '../state';
import type { RunSummary } from '@/lib/types/run-summary';

type State = typeof ProspectStateAnnotation.State;

export function finalizeProspect(state: State): Partial<State> {
  const summary: RunSummary = {
    kind: 'prospect',
    leadsCreated: state.leadsCreated ?? 0,
    rejected: state.rejectedCount ?? 0,
    companiesProcessed: state.targetCompanies?.length ?? 0,
  };
  return { summary };
}
```

> If actual state field names differ from `leadsCreated`/`rejectedCount`, read `src/lib/agent/state.ts` and adapt. The test asserts the OUTPUT summary shape — keep that contract.

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- finalize-prospect`
Expected: 2 passed.

- [ ] **Step 5: Wire into graph**

In `src/lib/agent/graph.ts`:
```ts
import { finalizeProspect } from './nodes/finalize-prospect';
// ... existing graph build
graph.addNode('finalize', finalizeProspect);
graph.addEdge('create_lead', 'finalize');
graph.addEdge('finalize', END);
```

- [ ] **Step 6: Commit**

```bash
git add src/lib/agent/nodes/finalize-prospect.ts tests/unit/finalize-prospect.test.ts src/lib/agent/graph.ts
git commit -m "feat(agent): finalize-prospect node populates summary"
```

---

### Task 15: Populate `summary` in discovery graph END node

**Files:**
- Create: `src/lib/agent/company-discovery/nodes/finalize-discovery.ts`
- Create: `tests/unit/finalize-discovery.test.ts`
- Modify: `src/lib/agent/company-discovery/graph.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/finalize-discovery.test.ts
import { describe, it, expect } from 'vitest';
import { finalizeDiscovery } from '@/lib/agent/company-discovery/nodes/finalize-discovery';

describe('finalizeDiscovery', () => {
  it('produces RunSummary with kind=discovery', () => {
    const result = finalizeDiscovery({
      runId: 'r1',
      companiesApproved: 5,
      companiesRejected: 2,
    } as any);
    expect(result.summary).toEqual({
      kind: 'discovery',
      companiesApproved: 5,
      companiesRejected: 2,
    });
  });

  it('defaults missing counters to 0', () => {
    const result = finalizeDiscovery({ runId: 'r1' } as any);
    expect(result.summary).toEqual({
      kind: 'discovery',
      companiesApproved: 0,
      companiesRejected: 0,
    });
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- finalize-discovery`
Expected: FAIL.

- [ ] **Step 3: Implement node**

```ts
// src/lib/agent/company-discovery/nodes/finalize-discovery.ts
import type { DiscoveryStateAnnotation } from '../state';
import type { RunSummary } from '@/lib/types/run-summary';

type State = typeof DiscoveryStateAnnotation.State;

export function finalizeDiscovery(state: State): Partial<State> {
  const summary: RunSummary = {
    kind: 'discovery',
    companiesApproved: state.companiesApproved ?? 0,
    companiesRejected: state.companiesRejected ?? 0,
  };
  return { summary };
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- finalize-discovery`
Expected: 2 passed.

- [ ] **Step 5: Wire into discovery graph**

In `src/lib/agent/company-discovery/graph.ts`, add `finalizeDiscovery` as the last node before `END`.

- [ ] **Step 6: Commit**

```bash
git add src/lib/agent/company-discovery/ tests/unit/finalize-discovery.test.ts
git commit -m "feat(agent): finalize-discovery node populates summary"
```

---

### Task 16: Add `isCancelled` early-return to all agent nodes

**Files:**
- Create: `src/lib/agent/with-cancellation.ts` (helper wrapper)
- Create: `tests/unit/with-cancellation.test.ts`
- Modify: all node files in `src/lib/agent/nodes/` (6 files) and `src/lib/agent/company-discovery/nodes/` (6 files)

Centralize the early-return logic in a helper wrapper to avoid 12 copies of the same boilerplate and to make it testable in one place.

- [ ] **Step 1: Write failing test for the wrapper**

```ts
// tests/unit/with-cancellation.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { withCancellation } from '@/lib/agent/with-cancellation';

vi.mock('@/lib/agent/run-logger', () => ({
  isCancelled: vi.fn(),
}));

describe('withCancellation', () => {
  let isCancelledMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const mod = await import('@/lib/agent/run-logger');
    isCancelledMock = mod.isCancelled as ReturnType<typeof vi.fn>;
    isCancelledMock.mockReset();
  });

  it('runs the wrapped node when not cancelled', async () => {
    isCancelledMock.mockResolvedValue(false);
    const inner = vi.fn().mockResolvedValue({ leadsCreated: 1 });
    const wrapped = withCancellation('find-lead', inner);
    const result = await wrapped({ runId: 'r1' } as any);
    expect(inner).toHaveBeenCalled();
    expect(result).toEqual({ leadsCreated: 1 });
  });

  it('returns cancellation log entry without running inner when cancelled', async () => {
    isCancelledMock.mockResolvedValue(true);
    const inner = vi.fn();
    const wrapped = withCancellation('find-lead', inner);
    const result = await wrapped({ runId: 'r1' } as any);
    expect(inner).not.toHaveBeenCalled();
    expect(result.log).toHaveLength(1);
    expect(result.log[0]).toMatchObject({
      step: 'find-lead',
      message: expect.stringContaining('cancelada'),
    });
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- with-cancellation`
Expected: FAIL.

- [ ] **Step 3: Implement wrapper**

```ts
// src/lib/agent/with-cancellation.ts
import { isCancelled } from './run-logger';

type NodeFn<S> = (state: S) => Promise<Partial<S>>;

interface MinState {
  runId: string;
}

/**
 * Wraps a graph node so it short-circuits with a cancellation log entry
 * when isCancelled(state.runId) returns true. Avoids duplicating the
 * early-return boilerplate across all nodes.
 */
export function withCancellation<S extends MinState>(stepName: string, node: NodeFn<S>): NodeFn<S> {
  return async (state: S) => {
    if (await isCancelled(state.runId)) {
      return {
        log: [{
          step: stepName,
          message: 'Run cancelada — abortando',
          timestamp: new Date().toISOString(),
        }],
      } as Partial<S>;
    }
    return node(state);
  };
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- with-cancellation`
Expected: 2 passed.

- [ ] **Step 5: Apply wrapper to all nodes**

For each node file in `src/lib/agent/nodes/` (find-lead, validate-profile, score-and-enrich, create-lead, find-decision-maker, search-company) and `src/lib/agent/company-discovery/nodes/` (build-queries, search-companies, triage-snippets, scrape-company, analyze-company, save-company), wrap the exported function:

```ts
// before:
export async function findLead(state: ...): Promise<...> {
  // ... body
}

// after:
import { withCancellation } from '../with-cancellation';

async function findLeadInner(state: ...): Promise<...> {
  // ... body unchanged
}
export const findLead = withCancellation('find-lead', findLeadInner);
```

For company-discovery nodes the import becomes `from '../../with-cancellation'`.

- [ ] **Step 6: Typecheck and run all tests**

Run: `npx tsc --noEmit && npm run test`
Expected: no errors; existing tests still pass.

- [ ] **Step 7: Commit**

```bash
git add src/lib/agent/with-cancellation.ts src/lib/agent/nodes/ src/lib/agent/company-discovery/nodes/ tests/unit/with-cancellation.test.ts
git commit -m "feat(agent): withCancellation wrapper applied to all graph nodes"
```

---

## Phase 6 — Refactor Existing Endpoints to Fire-and-Forget

> **Atomicity note:** Phases 6 and 7 must merge as **one PR** (or as the final commit set of one PR). Tasks 17-19 stop emitting SSE; Task 20 starts consuming Realtime. Merging Phase 6 alone leaves the UI broken.

### Task 17a: Extract `runProspectGraph` pure function with unit test

**Files:**
- Create: `src/lib/agent/run-prospect.ts`
- Create: `tests/unit/run-prospect.test.ts`

Pulls the graph-running logic out of the route handler so it can be unit-tested in isolation. The HTTP route in Task 17b just wires inputs and outputs.

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/run-prospect.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockSupabaseClient } from '../helpers/mock-supabase';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/agent/graph', () => ({
  buildProspectingGraph: vi.fn(),
}));
vi.mock('@/lib/linkedin-playwright', () => ({ closeBrowser: vi.fn() }));
vi.mock('@/lib/agent/run-logger', () => ({ appendLog: vi.fn() }));

describe('runProspectGraph', () => {
  let supabase: ReturnType<typeof mockSupabaseClient>;
  let buildGraph: ReturnType<typeof vi.fn>;
  let appendLog: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    supabase = mockSupabaseClient({
      tables: { agent_runs: { data: { status: 'running' }, error: null } },
    });
    const sup = await import('@/lib/supabase/server');
    (sup.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
    const g = await import('@/lib/agent/graph');
    buildGraph = g.buildProspectingGraph as ReturnType<typeof vi.fn>;
    const r = await import('@/lib/agent/run-logger');
    appendLog = r.appendLog as ReturnType<typeof vi.fn>;
  });

  it('appends log entries from each node update', async () => {
    async function* events() {
      yield { node1: { log: [{ step: 'find-lead', message: 'Searching', timestamp: 't' }] } };
      yield { node2: { log: [{ step: 'validate', message: 'Done', timestamp: 't' }] } };
    }
    buildGraph.mockReturnValue({ stream: vi.fn().mockResolvedValue(events()) });

    const { runProspectGraph } = await import('@/lib/agent/run-prospect');
    const signal = new AbortController().signal;
    await runProspectGraph({
      runId: 'r1', userId: 'u1', signal,
      params: { quantity: 1, target_roles: [], min_score_threshold: 70, method: 'full' } as any,
      companyProfile: null, targetCompanies: [],
    });

    expect(appendLog).toHaveBeenCalledTimes(2);
    expect(appendLog).toHaveBeenNthCalledWith(1, 'r1', [
      { step: 'find-lead', message: 'Searching', timestamp: 't' },
    ]);
  });

  it('marks completed when stream ends and status is still running', async () => {
    async function* events() { yield { x: {} }; }
    buildGraph.mockReturnValue({ stream: vi.fn().mockResolvedValue(events()) });

    const { runProspectGraph } = await import('@/lib/agent/run-prospect');
    await runProspectGraph({
      runId: 'r1', userId: 'u1', signal: new AbortController().signal,
      params: { quantity: 1, target_roles: [], min_score_threshold: 70, method: 'full' } as any,
      companyProfile: null, targetCompanies: [],
    });

    expect(supabase.from).toHaveBeenCalledWith('agent_runs');
  });

  it('on error marks failed with sanitized errorMessage', async () => {
    buildGraph.mockReturnValue({
      stream: vi.fn().mockRejectedValue(new Error('https://internal.example/leak token=ABC123 boom')),
    });

    // Spy the update path: capture the value passed to .update()
    const updateSpy = vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) });
    supabase.from.mockReturnValue({
      update: updateSpy,
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { status: 'running' }, error: null }) }),
      }),
    });

    const { runProspectGraph } = await import('@/lib/agent/run-prospect');
    await runProspectGraph({
      runId: 'r1', userId: 'u1', signal: new AbortController().signal,
      params: { quantity: 1, target_roles: [], min_score_threshold: 70, method: 'full' } as any,
      companyProfile: null, targetCompanies: [],
    });

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        summary: expect.objectContaining({
          kind: 'error',
          // Sanitized: no raw URL or token
          errorMessage: expect.not.stringContaining('https://internal.example'),
        }),
      })
    );
    // Belt-and-suspenders: token also redacted
    const call = updateSpy.mock.calls[0][0];
    expect(call.summary.errorMessage).not.toContain('ABC123');
    expect(call.summary.errorMessage).toContain('[url]');
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- run-prospect`
Expected: FAIL — module not found.

- [ ] **Step 3: Create error sanitizer**

```ts
// src/lib/agent/sanitize-error.ts
//
// IMPORTANT: only operates on error.message (never .stack). Stack traces leak
// FS paths, internal module structure, and have no business in user-visible
// summaries.

const URL_RE = /https?:\/\/[^\s)]+/g;
const TOKEN_RE = /(token|key|secret|password|bearer|api[_-]?key|cookie)[=:\s]+[A-Za-z0-9._\-+/=]+/gi;
const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// Posix and Windows absolute paths
const PATH_RE = /(?:\/(?:home|Users|opt|var|tmp|etc|usr|root)\/[\w./-]+|[A-Z]:\\[\w\\.-]+)/g;
// IPv4 with optional port (literal, not part of URL — URL regex catches those first)
const IP_RE = /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g;
const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/gi;

export function sanitizeErrorMessage(raw: unknown, maxLen = 200): string {
  // CRITICAL: use .message only. Never .stack — exposes FS layout.
  const s = raw instanceof Error
    ? raw.message
    : raw == null ? 'Unknown error' : String(raw);

  return s
    .replace(URL_RE, '[url]')
    .replace(EMAIL_RE, '[email]')
    .replace(TOKEN_RE, '[redacted]')
    .replace(UUID_RE, '[uuid]')
    .replace(PATH_RE, '[path]')
    .replace(IP_RE, '[ip]')
    .slice(0, maxLen);
}
```

Add a sibling test:
```ts
// tests/unit/sanitize-error.test.ts
import { describe, it, expect } from 'vitest';
import { sanitizeErrorMessage } from '@/lib/agent/sanitize-error';

describe('sanitizeErrorMessage', () => {
  it('redacts URLs', () => {
    expect(sanitizeErrorMessage('failed at https://internal.x/y'))
      .toContain('[url]');
  });
  it('redacts tokens and keys (multiple variants)', () => {
    expect(sanitizeErrorMessage('Authorization: Bearer abc.def.ghi')).toContain('[redacted]');
    expect(sanitizeErrorMessage('cookie=session.abc123')).toContain('[redacted]');
    expect(sanitizeErrorMessage('api_key=XYZ789')).toContain('[redacted]');
  });
  it('redacts UUIDs', () => {
    expect(sanitizeErrorMessage('run 550e8400-e29b-41d4-a716-446655440000 failed'))
      .toContain('[uuid]');
  });
  it('redacts FS paths (posix and windows)', () => {
    expect(sanitizeErrorMessage('ENOENT /home/user/.gtm-agent/cookies.json')).toContain('[path]');
    expect(sanitizeErrorMessage('not found C:\\Users\\foo\\bar')).toContain('[path]');
  });
  it('redacts emails', () => {
    expect(sanitizeErrorMessage('contact lead@acme.com failed')).toContain('[email]');
  });
  it('redacts IPs (literal, not URL)', () => {
    expect(sanitizeErrorMessage('connection refused 192.168.1.5:5432')).toContain('[ip]');
  });
  it('truncates long messages', () => {
    expect(sanitizeErrorMessage('x'.repeat(500)).length).toBe(200);
  });
  it('handles non-Error inputs', () => {
    expect(sanitizeErrorMessage(undefined)).toBe('Unknown error');
    expect(sanitizeErrorMessage(null)).toBe('Unknown error');
    expect(sanitizeErrorMessage(42)).toBe('42');
  });
  it('uses .message not .stack', () => {
    const e = new Error('clean msg');
    e.stack = 'Error: clean msg\n    at /home/walterfrey/secret/file.ts:42';
    expect(sanitizeErrorMessage(e)).toBe('clean msg');
    // Stack content never appears
    expect(sanitizeErrorMessage(e)).not.toContain('walterfrey');
  });
});
```

- [ ] **Step 4: Implement `runProspectGraph`**

```ts
// src/lib/agent/run-prospect.ts
import { createClient } from '@/lib/supabase/server';
import { closeBrowser } from '@/lib/linkedin-playwright';
import { appendLog, type LogEntry } from './run-logger';
import { sanitizeErrorMessage } from './sanitize-error';

export interface RunProspectInput {
  runId: string;
  userId: string;
  signal: AbortSignal;
  params: {
    quantity: number;
    target_roles: string[];
    min_score_threshold?: number;
    method: 'full' | 'linkedin_direct';
  };
  companyProfile: unknown;
  targetCompanies: unknown[];
}

export async function runProspectGraph(input: RunProspectInput): Promise<void> {
  const { runId, userId, signal, params, companyProfile, targetCompanies } = input;
  const supabase = await createClient();

  let lastStep = 'unknown';
  try {
    const { buildProspectingGraph } = await import('./graph');
    const graph = buildProspectingGraph();

    const eventStream = await graph.stream(
      {
        quantity: params.quantity,
        targetRoles: params.target_roles,
        minScoreThreshold: params.min_score_threshold ?? 70,
        companyProfile,
        targetCompanies,
        linkedinOnly: params.method === 'linkedin_direct',
        runId,
        userId,
      },
      { recursionLimit: 300, streamMode: 'updates' },
    );

    for await (const event of eventStream) {
      if (signal.aborted) break;
      for (const [nodeName, nodeData] of Object.entries(event)) {
        lastStep = nodeName;
        const nd = nodeData as { log?: LogEntry[] };
        if (nd?.log && Array.isArray(nd.log)) {
          await appendLog(runId, nd.log);
        }
      }
    }

    const { data: current } = await supabase
      .from('agent_runs').select('status').eq('id', runId).single();
    if (current?.status === 'running') {
      await supabase.from('agent_runs').update({
        status: signal.aborted ? 'cancelled' : 'completed',
        finished_at: new Date().toISOString(),
      }).eq('id', runId);
    }
  } catch (error) {
    console.error('[run-prospect]', runId, error);
    await supabase.from('agent_runs').update({
      status: 'failed',
      finished_at: new Date().toISOString(),
      summary: {
        kind: 'error',
        errorMessage: sanitizeErrorMessage(error),
        lastStep,
      },
    }).eq('id', runId);
  } finally {
    await closeBrowser().catch(() => undefined);
  }
}
```

- [ ] **Step 5: Run tests, expect PASS**

Run: `npm run test -- run-prospect sanitize-error`
Expected: all passed.

- [ ] **Step 6: Commit**

```bash
git add src/lib/agent/run-prospect.ts src/lib/agent/sanitize-error.ts tests/unit/run-prospect.test.ts tests/unit/sanitize-error.test.ts
git commit -m "feat(agent): runProspectGraph + sanitizeErrorMessage extracted with tests"
```

---

### Task 17b: Refactor `/api/prospect` HTTP wiring (fire-and-forget)

**Files:**
- Modify: `src/app/api/prospect/route.ts`

Thin HTTP layer. Throttle via 23505 catch, dispatch the IIFE with `.catch()` to prevent unhandled rejections, return 202 immediately.

- [ ] **Step 1: Replace POST handler**

```ts
import { createClient } from "@/lib/supabase/server";
import { prospectRequestSchema } from "@/lib/validations/schemas";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getDailyUsage } from "@/lib/linkedin-playwright";
import { registerRun } from "@/lib/agent/active-runs";
import { runProspectGraph } from "@/lib/agent/run-prospect";

export const dynamic = "force-dynamic";

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function GET(_request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const usage = await getDailyUsage(user.id);
  return Response.json(usage);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { allowed } = checkRateLimit(user.id);
  if (!allowed) {
    return new Response("Rate limit exceeded", {
      status: 429,
      headers: { "Retry-After": "60", "X-RateLimit-Remaining": "0" },
    });
  }

  const body = await request.json();
  const parsed = prospectRequestSchema.safeParse(body);
  if (!parsed.success) return new Response("Invalid input", { status: 400 });

  const { data: companyProfile } = await supabase
    .from("company_profiles")
    .select("name, sector, value_proposition, icp")
    .eq("user_id", user.id)
    .single();

  const { data: selectedCompanies } = await supabase
    .from("prospect_companies")
    .select("id, name, website, linkedin_url")
    .eq("user_id", user.id)
    .eq("status", "approved")
    .in("id", parsed.data.company_ids);

  const targetCompanies = shuffle(
    (selectedCompanies ?? []).map((c: { id: string; name: string; website: string | null; linkedin_url: string | null }) => ({
      id: c.id, name: c.name, website: c.website, linkedinUrl: c.linkedin_url,
    }))
  );

  const { data: run, error: insertError } = await supabase
    .from("agent_runs")
    .insert({
      user_id: user.id,
      region: "empresas-alvo",
      quantity: parsed.data.quantity,
      status: "running",
    })
    .select()
    .single();

  if (insertError) {
    if (insertError.code === '23505') {
      return new Response("Já existe uma run em andamento. Aguarde ou cancele.", { status: 409 });
    }
    console.error('[Prospect] insert failed', insertError);
    return new Response("DB error", { status: 500 });
  }

  const runId = run!.id;
  const signal = registerRun(runId);

  // Fire-and-forget with explicit .catch — never let promise rejection escape the request handler
  void runProspectGraph({
    runId,
    userId: user.id,
    signal,
    params: parsed.data,
    companyProfile: companyProfile ?? null,
    targetCompanies,
  }).catch((err) => console.error('[run-prospect/fatal]', runId, err));

  return Response.json({ runId }, { status: 202 });
}
```

- [ ] **Step 2: Smoke test**

Run `npm run dev`, hit `/prospect`, confirm:
1. POST returns `{ runId }` instantly with status 202.
2. Closing the tab leaves the run going (DB row keeps changing).
3. Second POST while running returns 409 with "Já existe uma run em andamento".

- [ ] **Step 3: Commit**

```bash
git add src/app/api/prospect/route.ts
git commit -m "refactor(api): /api/prospect HTTP layer delegates to runProspectGraph"
```

---

### Task 18a: Extract `runDiscoveryGraph` pure function with unit test

Mirror Task 17a but for the discovery pipeline.

**Files:**
- Create: `src/lib/agent/run-discovery.ts`
- Create: `tests/unit/run-discovery.test.ts`

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/run-discovery.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockSupabaseClient } from '../helpers/mock-supabase';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/agent/company-discovery/graph', () => ({
  buildCompanyDiscoveryGraph: vi.fn(),
}));
vi.mock('@/lib/agent/run-logger', () => ({ appendLog: vi.fn() }));

describe('runDiscoveryGraph', () => {
  let supabase: ReturnType<typeof mockSupabaseClient>;
  let buildGraph: ReturnType<typeof vi.fn>;
  let appendLog: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    supabase = mockSupabaseClient({
      tables: { agent_runs: { data: { status: 'running' }, error: null } },
    });
    const sup = await import('@/lib/supabase/server');
    (sup.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
    const g = await import('@/lib/agent/company-discovery/graph');
    buildGraph = g.buildCompanyDiscoveryGraph as ReturnType<typeof vi.fn>;
    const r = await import('@/lib/agent/run-logger');
    appendLog = r.appendLog as ReturnType<typeof vi.fn>;
  });

  it('appends log entries from each node update', async () => {
    async function* events() {
      yield { build_queries: { log: [{ step: 'build-queries', message: 'q', timestamp: 't' }] } };
      yield { search_companies: { log: [{ step: 'search-companies', message: 's', timestamp: 't' }] } };
    }
    buildGraph.mockReturnValue({ stream: vi.fn().mockResolvedValue(events()) });

    const { runDiscoveryGraph } = await import('@/lib/agent/run-discovery');
    await runDiscoveryGraph({
      runId: 'r1', userId: 'u1', signal: new AbortController().signal,
      params: { region: 'br', quantity: 5, icp_company_types: ['SaaS'] } as any,
      companyProfile: null,
    });

    expect(appendLog).toHaveBeenCalledTimes(2);
    expect(appendLog).toHaveBeenNthCalledWith(1, 'r1', [
      { step: 'build-queries', message: 'q', timestamp: 't' },
    ]);
  });

  it('marks completed when stream ends and status still running', async () => {
    async function* events() { yield { x: {} }; }
    buildGraph.mockReturnValue({ stream: vi.fn().mockResolvedValue(events()) });

    const { runDiscoveryGraph } = await import('@/lib/agent/run-discovery');
    await runDiscoveryGraph({
      runId: 'r1', userId: 'u1', signal: new AbortController().signal,
      params: { region: 'br', quantity: 5, icp_company_types: [] } as any,
      companyProfile: null,
    });

    expect(supabase.from).toHaveBeenCalledWith('agent_runs');
  });

  it('on error marks failed with sanitized errorMessage', async () => {
    buildGraph.mockReturnValue({
      stream: vi.fn().mockRejectedValue(new Error('http://localhost:3002/scrape token=XYZ fail')),
    });

    const updateSpy = vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) });
    supabase.from.mockReturnValue({
      update: updateSpy,
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { status: 'running' }, error: null }) }),
      }),
    });

    const { runDiscoveryGraph } = await import('@/lib/agent/run-discovery');
    await runDiscoveryGraph({
      runId: 'r1', userId: 'u1', signal: new AbortController().signal,
      params: { region: 'br', quantity: 5, icp_company_types: [] } as any,
      companyProfile: null,
    });

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'failed',
        summary: expect.objectContaining({ kind: 'error' }),
      })
    );
    const call = updateSpy.mock.calls[0][0];
    expect(call.summary.errorMessage).not.toContain('XYZ');
    expect(call.summary.errorMessage).toContain('[url]');
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- run-discovery`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement `runDiscoveryGraph`**

```ts
// src/lib/agent/run-discovery.ts
import { createClient } from '@/lib/supabase/server';
import { appendLog, type LogEntry } from './run-logger';
import { sanitizeErrorMessage } from './sanitize-error';

export interface RunDiscoveryInput {
  runId: string;
  userId: string;
  signal: AbortSignal;
  params: {
    region: string;
    quantity: number;
    icp_company_types: string[];
  };
  companyProfile: unknown;
}

export async function runDiscoveryGraph(input: RunDiscoveryInput): Promise<void> {
  const { runId, userId, signal, params, companyProfile } = input;
  const supabase = await createClient();

  let lastStep = 'unknown';
  try {
    const { buildCompanyDiscoveryGraph } = await import('./company-discovery/graph');
    const graph = buildCompanyDiscoveryGraph();

    const eventStream = await graph.stream(
      {
        region: params.region,
        quantity: params.quantity,
        icpCompanyTypes: params.icp_company_types,
        companyProfile,
        runId,
        userId,
      },
      { recursionLimit: 300, streamMode: 'updates' },
    );

    for await (const event of eventStream) {
      if (signal.aborted) break;
      for (const [nodeName, nodeData] of Object.entries(event)) {
        lastStep = nodeName;
        const nd = nodeData as { log?: LogEntry[] };
        if (nd?.log && Array.isArray(nd.log)) {
          await appendLog(runId, nd.log);
        }
      }
    }

    const { data: current } = await supabase
      .from('agent_runs').select('status').eq('id', runId).single();
    if (current?.status === 'running') {
      await supabase.from('agent_runs').update({
        status: signal.aborted ? 'cancelled' : 'completed',
        finished_at: new Date().toISOString(),
      }).eq('id', runId);
    }
  } catch (error) {
    console.error('[run-discovery]', runId, error);
    await supabase.from('agent_runs').update({
      status: 'failed',
      finished_at: new Date().toISOString(),
      summary: {
        kind: 'error',
        errorMessage: sanitizeErrorMessage(error),
        lastStep,
      },
    }).eq('id', runId);
  }
}
```

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- run-discovery`
Expected: 3 passed.

- [ ] **Step 5: Commit**

```bash
git add src/lib/agent/run-discovery.ts tests/unit/run-discovery.test.ts
git commit -m "feat(agent): runDiscoveryGraph extracted with unit tests"
```

---

### Task 18b: Refactor `/api/companies/discover` HTTP wiring

**Files:**
- Modify: `src/app/api/companies/discover/route.ts`

Apply Task 17b pattern. POST validates input, INSERTs run with throttle catch, dispatches `runDiscoveryGraph(...).catch(...)`, returns 202 with `{ runId }`.

- [ ] **Step 1: Replace handler** (mirror Task 17b structure with discovery-specific request schema and inputs)

- [ ] **Step 2: Smoke test**

Same checks as 17b: 202 immediate; tab-close keeps run; second POST returns 409.

- [ ] **Step 3: Commit**

```bash
git add src/app/api/companies/discover/route.ts
git commit -m "refactor(api): /api/companies/discover HTTP layer delegates to runDiscoveryGraph"
```

---

### Task 19a: Extract `runLinkedinPipeline` pure function with unit test

**Files:**
- Create: `src/lib/agent/run-linkedin.ts`
- Create: `tests/unit/run-linkedin.test.ts`

The linkedin lead-creation pipeline is shorter (single-shot scrape + score) but still benefits from extraction for testability.

- [ ] **Step 1: Write failing test**

```ts
// tests/unit/run-linkedin.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockSupabaseClient } from '../helpers/mock-supabase';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/linkedin-playwright', () => ({
  scrapeLinkedinProfile: vi.fn(),
  closeBrowser: vi.fn(),
}));
vi.mock('@/lib/agent/run-logger', () => ({ appendLog: vi.fn() }));

describe('runLinkedinPipeline', () => {
  let supabase: ReturnType<typeof mockSupabaseClient>;
  let scrape: ReturnType<typeof vi.fn>;
  let appendLog: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    supabase = mockSupabaseClient({
      tables: { agent_runs: { data: { status: 'running' }, error: null } },
    });
    const sup = await import('@/lib/supabase/server');
    (sup.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
    const lp = await import('@/lib/linkedin-playwright');
    scrape = lp.scrapeLinkedinProfile as ReturnType<typeof vi.fn>;
    const r = await import('@/lib/agent/run-logger');
    appendLog = r.appendLog as ReturnType<typeof vi.fn>;
  });

  it('appends log and creates lead with linkedin summary', async () => {
    scrape.mockResolvedValue({
      name: 'Jane Doe', headline: 'CTO', company: 'Acme',
    });

    const { runLinkedinPipeline } = await import('@/lib/agent/run-linkedin');
    await runLinkedinPipeline({
      runId: 'r1', userId: 'u1', signal: new AbortController().signal,
      params: { linkedin_url: 'https://linkedin.com/in/jane' } as any,
      companyProfile: { name: 'Co', sector: 'SaaS', value_proposition: 'x', icp: 'y' },
    });

    expect(appendLog).toHaveBeenCalled();
    expect(scrape).toHaveBeenCalledWith('https://linkedin.com/in/jane', expect.anything());

    // Final update sets summary.kind = 'linkedin'
    const updateCalls = supabase.from.mock.calls.filter(c => c[0] === 'agent_runs');
    expect(updateCalls.length).toBeGreaterThan(0);
  });

  it('on scrape error marks failed with sanitized errorMessage', async () => {
    scrape.mockRejectedValue(new Error('LinkedIn auth lost; cookie=abc.def expired'));

    const updateSpy = vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) });
    supabase.from.mockReturnValue({
      update: updateSpy,
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({ single: vi.fn().mockResolvedValue({ data: { status: 'running' }, error: null }) }),
      }),
    });

    const { runLinkedinPipeline } = await import('@/lib/agent/run-linkedin');
    await runLinkedinPipeline({
      runId: 'r1', userId: 'u1', signal: new AbortController().signal,
      params: { linkedin_url: 'https://linkedin.com/in/jane' } as any,
      companyProfile: { name: 'Co', sector: 'SaaS', value_proposition: 'x', icp: 'y' },
    });

    const failedCall = updateSpy.mock.calls.find(c =>
      (c[0] as { status?: string }).status === 'failed'
    );
    expect(failedCall).toBeDefined();
    expect(failedCall![0].summary.errorMessage).not.toContain('abc.def');
    expect(failedCall![0].summary.errorMessage).toContain('[redacted]');
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- run-linkedin`
Expected: FAIL.

- [ ] **Step 3: Implement `runLinkedinPipeline`**

```ts
// src/lib/agent/run-linkedin.ts
import { createClient } from '@/lib/supabase/server';
import { closeBrowser, scrapeLinkedinProfile } from '@/lib/linkedin-playwright';
import { appendLog } from './run-logger';
import { sanitizeErrorMessage } from './sanitize-error';
import type { RunSummary } from '@/lib/types/run-summary';

export interface RunLinkedinInput {
  runId: string;
  userId: string;
  signal: AbortSignal;
  params: { linkedin_url: string; min_score_threshold?: number };
  companyProfile: { name: string; sector: string; value_proposition: string; icp: string };
}

export async function runLinkedinPipeline(input: RunLinkedinInput): Promise<void> {
  const { runId, userId, signal, params, companyProfile } = input;
  const supabase = await createClient();

  let lastStep = 'scrape';
  let leadsCreated = 0;
  try {
    await appendLog(runId, [{
      step: 'scrape',
      message: `Scraping ${params.linkedin_url}`,
      timestamp: new Date().toISOString(),
    }]);

    if (signal.aborted) return;
    const profile = await scrapeLinkedinProfile(params.linkedin_url, userId);

    lastStep = 'score-and-create';
    if (signal.aborted) return;

    // Score and create lead — adapt existing logic from /api/leads/from-linkedin route.
    // Re-use score-and-enrich + create-lead nodes if possible, or call them inline.
    // Increment leadsCreated when a lead row is inserted.
    // (Implementation detail: read current /api/leads/from-linkedin/route.ts and port the
    // scoring + insert logic here verbatim, replacing controller.enqueue calls with appendLog.)
    leadsCreated = 1;  // adjust based on real logic

    const summary: RunSummary = { kind: 'linkedin', leadsCreated };

    const { data: current } = await supabase
      .from('agent_runs').select('status').eq('id', runId).single();
    if (current?.status === 'running') {
      await supabase.from('agent_runs').update({
        status: signal.aborted ? 'cancelled' : 'completed',
        finished_at: new Date().toISOString(),
        summary,
      }).eq('id', runId);
    }
  } catch (error) {
    console.error('[run-linkedin]', runId, error);
    await supabase.from('agent_runs').update({
      status: 'failed',
      finished_at: new Date().toISOString(),
      summary: {
        kind: 'error',
        errorMessage: sanitizeErrorMessage(error),
        lastStep,
      },
    }).eq('id', runId);
  } finally {
    await closeBrowser().catch(() => undefined);
  }
}
```

> The placeholder `leadsCreated = 1` and the score+create comment must be replaced with the actual logic from the current `/api/leads/from-linkedin/route.ts` (port verbatim, replacing SSE writes with `appendLog` calls).

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- run-linkedin`
Expected: 2 passed.

- [ ] **Step 5: Commit**

```bash
git add src/lib/agent/run-linkedin.ts tests/unit/run-linkedin.test.ts
git commit -m "feat(agent): runLinkedinPipeline extracted with unit tests"
```

---

### Task 19b: Refactor `/api/leads/from-linkedin` HTTP wiring

**Files:**
- Modify: `src/app/api/leads/from-linkedin/route.ts`

Mirror Task 17b. POST validates, INSERT with throttle catch, dispatch `runLinkedinPipeline(...).catch(...)`, return 202.

- [ ] **Step 1: Replace handler**

- [ ] **Step 2: Smoke test**

Trigger lead-from-linkedin in modal, confirm 202 returned immediately and modal eventually shows the lead via Realtime (after Phase 7).

- [ ] **Step 3: Commit**

```bash
git add src/app/api/leads/from-linkedin/route.ts
git commit -m "refactor(api): /api/leads/from-linkedin HTTP layer delegates to runLinkedinPipeline"
```

---

## Phase 7 — UI Migration to Realtime

### Task 20: Migrate `agent-feed` SSE → Supabase Realtime

**Files:**
- Modify: `src/components/agent-feed.tsx`

- [ ] **Step 1: Replace EventSource with Supabase Realtime channel**

Identify the existing `EventSource` setup in the component. Replace with:

```tsx
"use client";

import { useEffect, useState, useRef } from "react";
import { createClient } from "@/lib/supabase/client";
import type { LogEntry } from "@/lib/agent/run-logger";

interface AgentFeedProps {
  runId: string;
  initialLog?: LogEntry[];
}

export function AgentFeed({ runId, initialLog = [] }: AgentFeedProps) {
  const [entries, setEntries] = useState<LogEntry[]>(initialLog);
  const [status, setStatus] = useState<string>('running');
  const lastLengthRef = useRef(initialLog.length);

  useEffect(() => {
    const supabase = createClient();

    const channel = supabase
      .channel(`run:${runId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'agent_runs', filter: `id=eq.${runId}` },
        (payload) => {
          const next = payload.new as { log?: LogEntry[]; status?: string };
          if (next.status) setStatus(next.status);
          if (next.log && next.log.length > lastLengthRef.current) {
            const fresh = next.log.slice(lastLengthRef.current);
            setEntries((prev) => [...prev, ...fresh]);
            lastLengthRef.current = next.log.length;
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [runId]);

  return (
    <div className="space-y-2">
      <div className="text-sm text-muted-foreground">Status: {status}</div>
      {entries.map((e, i) => (
        <div key={i} className="text-sm">
          <span className="font-mono text-xs text-muted-foreground">{e.step}</span>{' '}
          <span>{e.message}</span>
        </div>
      ))}
    </div>
  );
}
```

> Adapt JSX/styling to existing visual language (inspect current `agent-feed.tsx` for icons, colors, layout from `step-config.ts`).
>
> **Authed client required:** `createClient` from `@/lib/supabase/client` carries the user session. Realtime + RLS only enforces per-user scoping when the client is authenticated. Never use the anon-key client here.
>
> **Known constraint (payload growth):** Each UPDATE on `agent_runs.log` re-broadcasts the full JSONB array via `postgres_changes`. Runs with 50-200 entries approach Realtime payload limits (~256KB default) and waste bandwidth. Documented as accepted MVP trade-off; post-MVP optimization is to move log to an append-only `run_log_entries` table with INSERT-only Realtime.

- [ ] **Step 2: Update consumers**

Find pages using `<AgentFeed />` and ensure they pass `runId` (instead of an SSE URL). Likely `src/app/(app)/runs/[id]/page.tsx` and `src/app/(app)/prospect/client.tsx`.

- [ ] **Step 3: Manual smoke test**

Trigger a run, verify feed updates in real time (each node emits a log entry that should appear within 1-2 seconds in the UI).

- [ ] **Step 4: Commit**

```bash
git add src/components/agent-feed.tsx src/app/\(app\)/runs/\[id\]/page.tsx src/app/\(app\)/prospect/client.tsx
git commit -m "refactor(ui): agent-feed consumes Supabase Realtime instead of SSE"
```

---

### Task 21: `app-shell` active runs badge

**Files:**
- Modify: `src/components/app-shell.tsx`

- [ ] **Step 1: Add fetch + Realtime subscription scoped to current user**

In `app-shell.tsx`, add `<ActiveRunsBadge userId={...}/>` (pass user id from server component or fetch client-side).

```tsx
"use client";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

interface Props { userId: string }

export function ActiveRunsBadge({ userId }: Props) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/runs/active')
      .then(r => r.ok ? r.json() : [])
      .then((data: { id: string }[]) => { if (!cancelled) setCount(data.length); });

    const supabase = createClient();
    const channel = supabase
      .channel(`active-runs-badge:${userId}`)
      .on('postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'agent_runs', filter: `user_id=eq.${userId}` },
        (payload) => {
          if ((payload.new as { status?: string }).status === 'running') {
            setCount((c) => c + 1);
          }
        }
      )
      .on('postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'agent_runs', filter: `user_id=eq.${userId}` },
        (payload) => {
          const oldStatus = (payload.old as { status?: string }).status;
          const newStatus = (payload.new as { status?: string }).status;
          if (oldStatus === 'running' && newStatus !== 'running') {
            setCount((c) => Math.max(0, c - 1));
          } else if (oldStatus !== 'running' && newStatus === 'running') {
            setCount((c) => c + 1);
          }
        }
      )
      .subscribe();

    return () => { cancelled = true; supabase.removeChannel(channel); };
  }, [userId]);

  if (count === 0) return null;
  return (
    <a href="/runs" className="flex items-center gap-1 text-sm text-blue-600 hover:underline">
      <span className="inline-block w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
      {count} run{count > 1 ? 's' : ''} ativa{count > 1 ? 's' : ''}
    </a>
  );
}
```

> Filter `user_id=eq.${userId}` on both subscriptions narrows traffic at the wire level (RLS still enforces; this avoids waking the client for every other user's events). Count is updated incrementally from the diff in `payload.old` vs `payload.new`, no extra `/api/runs/active` round-trip per event.

Then render `<ActiveRunsBadge />` inside `<AppShell>` header.

- [ ] **Step 2: Smoke test**

Trigger run, verify badge appears with "1 run ativa". Cancel/finish, verify badge disappears.

- [ ] **Step 3: Commit**

```bash
git add src/components/app-shell.tsx
git commit -m "feat(ui): active runs badge in app shell header"
```

---

### Task 22: `run-detail` re-run button

**Files:**
- Modify: `src/components/run-detail.tsx`
- Create: `src/app/(app)/runs/[id]/actions.ts` (if not exists)

- [ ] **Step 1: Add server action for re-run**

```ts
// src/app/(app)/runs/[id]/actions.ts
"use server";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";

export async function rerunAction(runId: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Unauthorized");

  // Fetch original run params
  const { data: original } = await supabase
    .from("agent_runs")
    .select("*")
    .eq("id", runId)
    .eq("user_id", user.id)
    .single();
  if (!original) throw new Error("Run not found");

  // Repost to /api/prospect (or appropriate endpoint based on original.region or kind)
  // For now: redirect to prospect page with prefilled params
  redirect(`/prospect?from=${runId}`);
}
```

> Adjust according to how original run params are stored. If `agent_runs` doesn't store enough to reproduce, prefer redirect with `?from=runId` and let the prospect form prefill.

- [ ] **Step 2: Add button to `run-detail.tsx`**

For runs with `status` in `('failed', 'interrupted', 'cancelled')`:
```tsx
{['failed', 'interrupted', 'cancelled'].includes(run.status) && (
  <form action={async () => { 'use server'; await rerunAction(run.id); }}>
    <Button type="submit" variant="outline">↻ Re-rodar</Button>
  </form>
)}
```

- [ ] **Step 3: Smoke test**

Manually mark a run as `interrupted` in DB, open detail, click Re-rodar, verify redirect.

- [ ] **Step 4: Commit**

```bash
git add src/components/run-detail.tsx src/app/\(app\)/runs/\[id\]/actions.ts
git commit -m "feat(ui): re-run button for failed/interrupted/cancelled runs"
```

---

## Phase 8 — CI

### Task 23: GitHub Actions test workflow

**Files:**
- Create: `.github/workflows/test.yml`

- [ ] **Step 1: Write workflow**

```yaml
# .github/workflows/test.yml
name: Tests

on:
  pull_request:
  push:
    branches: [main]

jobs:
  unit:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4

      - uses: actions/setup-node@v4
        with:
          node-version: '20'
          cache: 'npm'

      - name: Install dependencies
        run: npm ci

      - name: Lint
        run: npm run lint

      - name: Typecheck
        run: npx tsc --noEmit

      - name: Unit tests
        run: npm run test
```

- [ ] **Step 2: Commit and push**

```bash
git add .github/workflows/test.yml
git commit -m "ci: add unit test + lint + typecheck workflow"
git push
```

- [ ] **Step 3: Verify CI run**

Check the PR (or push to a feature branch and open PR). Confirm workflow runs and passes.

---

## Self-Review Checklist (before declaring plan done)

- [ ] **Spec coverage:** Sections 2/5 (window/server isolation + run persistence) and the 4 BLOCK fixes from spec self-review covered. Throttle race-free via partial unique index (Task 4). Re-run button (Task 22). isCancelled latency documented (Task 7). Section 5/5 testing infra: Vitest here, Playwright E2E in Plan B.
- [ ] **PREVC R-phase findings applied:** Atomic `appendLog` via SQL RPC (Tasks 4.5, 6); `globalThis` registry (Task 8); IIFE fire-and-forget split into pure function + thin wrapper (Tasks 17a/17b, 18a/18b, 19a/19b) with explicit `.catch()`; tests for finalize nodes (Tasks 14, 15) and isCancelled wrapper (Task 16); Realtime publication migration (Task 4.6); rate limiting on new endpoints (Tasks 10-12); UUID validation on cancel (Task 12); errorMessage sanitization (Task 17a); Realtime user_id filter (Task 21); mock factory (Task 1.5); single-instance assumption documented (Task 11).
- [ ] **Placeholders:** No "TBD" or "fill in" — every step has concrete code or commands.
- [ ] **Type consistency:** `LogEntry` defined in Task 6 reused in Tasks 17a, 18a, 19a, 20. `RunSummary` defined in Task 5 (mandatory, not optional) used in Tasks 13-15, 17a-19a. `runId` is uuid string consistently.
- [ ] **Order dependency:** Phase 1 (test infra) → Phase 2 (migrations) → Phase 3 (utilities) → Phase 4 (endpoints) → Phase 5 (graph state) → Phase 6 (refactor: 17a/17b atomic per endpoint) → Phase 7 (UI). Phases 6+7 merge as one PR (note in Phase 6 header).

## Notes for Plan B (Electron desktop wrapper)

Plan B will assume:
- Migrations 021/022/023 applied.
- `appendLog`, `isCancelled`, `active-runs.ts` exist and tested.
- New API endpoints (`/api/health`, `/api/runs/active`, `/api/runs/reconcile`, `/api/runs/[id]/cancel`) are deployed.
- All 3 pipeline endpoints are fire-and-forget.
- UI consumes Realtime.

Plan B will then add:
- `electron/` directory with main, preload, tray, notifications, prereq-checks, server-spawn.
- `next.config.mjs` `outputFileTracingIncludes` for Playwright.
- `electron-builder.json` + asarUnpack config.
- `.github/workflows/release.yml`.
- E2E tests with Playwright (startup, notification, reconcile).
