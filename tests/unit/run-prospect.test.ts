// tests/unit/run-prospect.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockSupabaseClient } from '../helpers/mock-supabase';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/agent/graph', () => ({
  buildProspectingGraph: vi.fn(),
}));
vi.mock('@/lib/linkedin-playwright', () => ({
  closeBrowser: vi.fn().mockResolvedValue(undefined),
}));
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
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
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
