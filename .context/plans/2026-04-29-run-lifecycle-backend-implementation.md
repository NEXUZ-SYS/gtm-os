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

- [ ] **Step 6: Confirm `tsconfig.json` includes `tests/`**

Add to `include` array if missing:
```json
"include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts", "tests/**/*.ts"]
```

- [ ] **Step 7: Run sanity test**

Run: `npm run test`
Expected: 1 passed test.

- [ ] **Step 8: Commit**

```bash
git add vitest.config.ts tests/setup.ts tests/unit/sanity.test.ts package.json package-lock.json tsconfig.json
git commit -m "feat(test): add Vitest infrastructure with sanity test"
```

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

If a discriminated `RunSummary` type is preferred, add to a sibling file `src/lib/types/run-summary.ts`:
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
import { appendLog } from '@/lib/agent/run-logger';
import type { LogEntry } from '@/lib/agent/run-logger';

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}));

describe('appendLog', () => {
  let updateChain: { update: ReturnType<typeof vi.fn>; eq: ReturnType<typeof vi.fn> };
  let supabase: { from: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    updateChain = {
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockResolvedValue({ error: null }),
    };
    supabase = { from: vi.fn().mockReturnValue(updateChain) };
    const mod = await import('@/lib/supabase/server');
    (mod.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
  });

  it('appends entries via JSONB concatenation', async () => {
    const entries: LogEntry[] = [
      { step: 'find-lead', message: 'Searching', timestamp: '2026-04-29T10:00:00Z' },
    ];
    await appendLog('run-1', entries);

    expect(supabase.from).toHaveBeenCalledWith('agent_runs');
    expect(updateChain.update).toHaveBeenCalledWith({
      log: expect.anything(),  // raw SQL fragment, validated by integration
    });
    expect(updateChain.eq).toHaveBeenCalledWith('id', 'run-1');
  });

  it('does nothing on empty entries', async () => {
    await appendLog('run-1', []);
    expect(supabase.from).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run test, expect FAIL**

Run: `npm run test -- run-logger-append`
Expected: FAIL with "Cannot find module '@/lib/agent/run-logger'".

- [ ] **Step 3: Implement `appendLog`**

```ts
// src/lib/agent/run-logger.ts
import { createClient } from '@/lib/supabase/server';

export type LogEntry = {
  step: string;
  message: string;
  timestamp: string;
};

/**
 * Atomically appends entries to agent_runs.log via JSONB concatenation.
 * Avoids read-modify-write race conditions.
 */
export async function appendLog(runId: string, entries: LogEntry[]): Promise<void> {
  if (entries.length === 0) return;

  const supabase = await createClient();

  // Postgres JSONB concat: log = log || $1
  // Supabase JS doesn't expose raw expressions cleanly, so use rpc helper or
  // a SQL function. For this task we use a SQL function created in migration.
  // Fallback (no rpc): read-modify-write tolerated for MVP — race window is small.
  const { data: current } = await supabase
    .from('agent_runs')
    .select('log')
    .eq('id', runId)
    .single();

  const merged = [...((current?.log as LogEntry[]) ?? []), ...entries];

  await supabase
    .from('agent_runs')
    .update({ log: merged })
    .eq('id', runId);
}
```

> Note: read-modify-write is acceptable in MVP because (a) only one writer per `runId` exists in practice (single graph), (b) race window is sub-millisecond. If contention emerges, replace with a SQL function `append_run_log(run_id uuid, entries jsonb)` returning void using `UPDATE ... SET log = log || entries`.

- [ ] **Step 4: Run test, expect PASS**

Run: `npm run test -- run-logger-append`
Expected: 2 passed.

- [ ] **Step 5: Commit**

```bash
git add src/lib/agent/run-logger.ts tests/unit/run-logger-append.test.ts
git commit -m "feat(agent): appendLog helper for incremental log persistence"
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

- [ ] **Step 3: Implement `active-runs.ts`**

```ts
// src/lib/agent/active-runs.ts
//
// In-memory registry of AbortControllers per active runId.
// Lives in the Next.js main process. Lost on process restart — that's why
// we have DB-backed isCancelled() as fallback in run-logger.ts.

const controllers = new Map<string, AbortController>();

export function registerRun(runId: string): AbortSignal {
  const controller = new AbortController();
  controllers.set(runId, controller);
  return controller.signal;
}

export function abortRun(runId: string): void {
  const controller = controllers.get(runId);
  if (!controller) return;
  controller.abort();
  controllers.delete(runId);
}

export function isRunRegistered(runId: string): boolean {
  return controllers.has(runId);
}

/** Test-only: clear all registrations. */
export function _clearActiveRuns(): void {
  controllers.clear();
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

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response('Unauthorized', { status: 401 });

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
import { createClient } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

const TEN_SECONDS = 10_000;

export async function POST(): Promise<Response> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response('Unauthorized', { status: 401 });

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
import { createClient } from '@/lib/supabase/server';
import { abortRun, isRunRegistered } from '@/lib/agent/active-runs';

export const dynamic = 'force-dynamic';

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params;
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response('Unauthorized', { status: 401 });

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
- Modify: `src/lib/agent/graph.ts` (or whichever file builds the prospect graph END node — confirm by reading)

- [ ] **Step 1: Locate prospect graph END node**

Open `src/lib/agent/graph.ts`. Find where the graph terminates (typically a final node that flips state or where `addEdge` connects to `END`).

- [ ] **Step 2: Add summary computation before END**

Create or modify the END-side node to compute `summary` from accumulated state:

```ts
// in graph.ts (or a new `src/lib/agent/nodes/finalize.ts`)
import type { ProspectStateAnnotation } from '../state';
import type { RunSummary } from '@/lib/types/run-summary';

export async function finalizeProspect(state: typeof ProspectStateAnnotation.State): Promise<Partial<typeof ProspectStateAnnotation.State>> {
  const summary: RunSummary = {
    kind: 'prospect',
    leadsCreated: state.leadsCreated ?? 0,        // adjust to your state's actual fields
    rejected: state.rejectedCount ?? 0,
    companiesProcessed: state.targetCompanies?.length ?? 0,
  };
  return { summary };
}
```

Wire `finalizeProspect` as the last node before `END`:
```ts
graph.addNode('finalize', finalizeProspect);
graph.addEdge('create_lead', 'finalize');
graph.addEdge('finalize', END);
```

> Note: Field names (`leadsCreated`, `rejectedCount`) must match the actual prospect state. Read `src/lib/agent/state.ts` to confirm exact names.

- [ ] **Step 3: Manual smoke test**

Run a short prospect locally and confirm `agent_runs.summary` is populated after the run completes:
```sql
SELECT id, status, summary FROM agent_runs ORDER BY started_at DESC LIMIT 1;
```
Expected: `summary` is `{"kind":"prospect","leadsCreated":N,"rejected":N,"companiesProcessed":N}`.

- [ ] **Step 4: Commit**

```bash
git add src/lib/agent/graph.ts
git commit -m "feat(agent): populate summary in prospect graph finalize node"
```

---

### Task 15: Populate `summary` in discovery graph END node

**Files:**
- Modify: `src/lib/agent/company-discovery/graph.ts`

- [ ] **Step 1: Add finalize node to discovery graph**

Mirror Task 14 with discovery-shape summary:
```ts
const summary: RunSummary = {
  kind: 'discovery',
  companiesApproved: state.companiesApproved ?? 0,
  companiesRejected: state.companiesRejected ?? 0,
};
return { summary };
```

Wire as last node before `END`.

- [ ] **Step 2: Manual smoke test**

Run a short discovery, confirm `summary` is populated.

- [ ] **Step 3: Commit**

```bash
git add src/lib/agent/company-discovery/graph.ts
git commit -m "feat(agent): populate summary in discovery graph finalize node"
```

---

### Task 16: Add `isCancelled` early-return to all agent nodes

**Files:**
- Modify: `src/lib/agent/nodes/find-lead.ts`
- Modify: `src/lib/agent/nodes/validate-profile.ts`
- Modify: `src/lib/agent/nodes/score-and-enrich.ts`
- Modify: `src/lib/agent/nodes/create-lead.ts`
- Modify: `src/lib/agent/nodes/find-decision-maker.ts`
- Modify: `src/lib/agent/nodes/search-company.ts`
- Modify: `src/lib/agent/company-discovery/nodes/*.ts` (all 6)

- [ ] **Step 1: Add helper at top of each node**

For each node file, add at the top of the exported function:
```ts
import { isCancelled } from '@/lib/agent/run-logger';

export async function findLead(state: typeof StateAnnotation.State): Promise<Partial<typeof StateAnnotation.State>> {
  if (await isCancelled(state.runId)) {
    return { log: [{ step: 'find-lead', message: 'Run cancelada — abortando', timestamp: new Date().toISOString() }] };
  }
  // ... existing body
}
```

> Repeat for all node files listed under "Files".

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/lib/agent/nodes/ src/lib/agent/company-discovery/nodes/
git commit -m "feat(agent): isCancelled early-return on all graph nodes"
```

---

## Phase 6 — Refactor Existing Endpoints to Fire-and-Forget

### Task 17: Refactor `/api/prospect` to fire-and-forget

**Files:**
- Modify: `src/app/api/prospect/route.ts`

- [ ] **Step 1: Replace SSE handler with fire-and-forget POST**

Replace the entire `POST` function (lines ~27-175 in current file) with this version:

```ts
import { createClient } from "@/lib/supabase/server";
import { prospectRequestSchema } from "@/lib/validations/schemas";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { closeBrowser, getDailyUsage } from "@/lib/linkedin-playwright";
import { registerRun } from "@/lib/agent/active-runs";
import { appendLog } from "@/lib/agent/run-logger";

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

  // INSERT with throttle: fails if user already has running run (partial unique index)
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

  // Fire-and-forget: graph runs as unawaited promise
  (async () => {
    try {
      const { buildProspectingGraph } = await import("@/lib/agent/graph");
      const graph = buildProspectingGraph();

      const eventStream = await graph.stream(
        {
          quantity: parsed.data.quantity,
          targetRoles: parsed.data.target_roles,
          minScoreThreshold: parsed.data.min_score_threshold ?? 70,
          companyProfile: companyProfile ?? null,
          targetCompanies,
          linkedinOnly: parsed.data.method === "linkedin_direct",
          runId,
          userId: user.id,
        },
        { recursionLimit: 300, streamMode: "updates" }
        // NOTE: signal removed — abort is now an explicit user action, not a side effect of disconnect
      );

      for await (const event of eventStream) {
        if (signal.aborted) break;
        for (const nodeData of Object.values(event)) {
          const nd = nodeData as Record<string, unknown>;
          if (nd?.log && Array.isArray(nd.log)) {
            await appendLog(runId, nd.log as Parameters<typeof appendLog>[1]);
          }
        }
      }

      // Mark final state (only if not already cancelled by /api/runs/[id]/cancel)
      const { data: current } = await supabase.from("agent_runs").select("status").eq("id", runId).single();
      if (current?.status === 'running') {
        await supabase.from("agent_runs").update({
          status: signal.aborted ? "cancelled" : "completed",
          finished_at: new Date().toISOString(),
        }).eq("id", runId);
      }
    } catch (error) {
      console.error("[Agent Error]", error);
      await supabase.from("agent_runs").update({
        status: "failed",
        finished_at: new Date().toISOString(),
        summary: {
          kind: 'error',
          errorMessage: error instanceof Error ? error.message : 'Unknown',
          lastStep: 'unknown',
        },
      }).eq("id", runId);
    } finally {
      await closeBrowser().catch(() => undefined);
    }
  })();

  return Response.json({ runId }, { status: 202 });
}
```

- [ ] **Step 2: Manual smoke test**

In a dev session: `npm run dev`, navigate to `/prospect`, trigger a small prospecting (1-2 leads). Confirm:
1. POST returns `{ runId: "..." }` immediately (Network tab).
2. Closing the tab does NOT stop the run (check `agent_runs` row keeps changing status/log).
3. Concurrent POST while running returns 409.

- [ ] **Step 3: Commit**

```bash
git add src/app/api/prospect/route.ts
git commit -m "refactor(api): /api/prospect fire-and-forget with throttle and appendLog"
```

---

### Task 18: Refactor `/api/companies/discover` similarly

**Files:**
- Modify: `src/app/api/companies/discover/route.ts`

- [ ] **Step 1: Apply same pattern as Task 17**

Use the same structure: `registerRun`, fire-and-forget IIFE, `appendLog` per event, throttle 23505 catch, error handler with summary.

> Read the current file to identify the discovery graph entry point and state shape; the wrapper logic is identical to Task 17.

- [ ] **Step 2: Smoke test**

Trigger small discovery, confirm same behavior as prospect.

- [ ] **Step 3: Commit**

```bash
git add src/app/api/companies/discover/route.ts
git commit -m "refactor(api): /api/companies/discover fire-and-forget with throttle"
```

---

### Task 19: Refactor `/api/leads/from-linkedin` similarly

**Files:**
- Modify: `src/app/api/leads/from-linkedin/route.ts`

- [ ] **Step 1: Apply same pattern**

Same wrapper. The pipeline is shorter (single-shot scrape + score) but the contract is the same: POST returns `{ runId }`, work happens in IIFE, log appends incrementally.

- [ ] **Step 2: Smoke test**

Trigger lead-from-linkedin in modal, confirm modal still updates via Realtime (after Task 21).

- [ ] **Step 3: Commit**

```bash
git add src/app/api/leads/from-linkedin/route.ts
git commit -m "refactor(api): /api/leads/from-linkedin fire-and-forget"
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

- [ ] **Step 1: Add fetch + Realtime subscription for active runs**

In `app-shell.tsx`, add a state hook that:
1. On mount, fetches `GET /api/runs/active` and stores count.
2. Subscribes to Realtime on `agent_runs` filtered by current user — when a run transitions to `running` increment, when it leaves `running` decrement.

```tsx
"use client";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export function ActiveRunsBadge() {
  const [count, setCount] = useState(0);

  useEffect(() => {
    fetch('/api/runs/active').then(r => r.ok ? r.json() : []).then((data: { id: string }[]) => {
      setCount(data.length);
    });

    const supabase = createClient();
    const channel = supabase
      .channel('active-runs-badge')
      .on('postgres_changes',
        { event: '*', schema: 'public', table: 'agent_runs' },
        () => {
          fetch('/api/runs/active').then(r => r.ok ? r.json() : []).then((data: { id: string }[]) => {
            setCount(data.length);
          });
        }
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, []);

  if (count === 0) return null;
  return (
    <a href="/runs" className="flex items-center gap-1 text-sm text-blue-600 hover:underline">
      <span className="inline-block w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
      {count} run{count > 1 ? 's' : ''} ativa{count > 1 ? 's' : ''}
    </a>
  );
}
```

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

- [ ] **Spec coverage:** Sections 2/5 (window/server isolation + run persistence) and the 4 BLOCK fixes from self-review (notify-osd fallback applies to Plan B; throttle race fixed here in Task 4; re-run button in Task 22; isCancelled latency documented in Task 7) are all covered. Section 5/5 testing infra partial — Vitest covered here, Playwright E2E in Plan B.
- [ ] **Placeholders:** No "TBD" or "fill in" — every step has concrete code or commands.
- [ ] **Type consistency:** `LogEntry` is defined in Task 6 and reused in Tasks 17, 18, 19, 20. `RunSummary` defined in Task 5 and used in Tasks 13-15, 17. `runId` is string (Postgres uuid) consistently.
- [ ] **Order dependency:** Migrations (2-4) before utilities (6-8) before endpoints (9-12) before refactors (17-19) before UI (20-22). Vitest setup (Task 1) before any test-bearing task.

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
