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
