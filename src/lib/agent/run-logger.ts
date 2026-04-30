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
