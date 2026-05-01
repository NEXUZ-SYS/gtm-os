import { createClient } from '@/lib/supabase/server';

export type LogEntry = {
  step: string;
  message: string;
  timestamp: string;
  /**
   * Optional structured payload for entries that need to carry data beyond
   * step/message (e.g. linkedin pipeline emits `{ profile, score, message }`
   * on `score-success` so the UI modal can rebuild the lead preview from
   * Realtime events).
   *
   * Keep payloads small — Realtime broadcasts the entire log array on each
   * UPDATE (~256KB ceiling).
   */
  data?: Record<string, unknown>;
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
