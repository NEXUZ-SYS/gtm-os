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
