// tests/unit/run-discovery.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockSupabaseClient } from '../helpers/mock-supabase';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/agent/company-discovery/graph', () => ({
  buildCompanyDiscoveryGraph: vi.fn(),
}));
vi.mock('@/lib/agent/run-logger', () => ({ appendLog: vi.fn() }));

const baseParams = {
  sector: 'fintech',
  region: 'br',
  sizes: [],
  keywords: [],
  freeText: '',
  quantity: 5,
};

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
      runId: 'r1',
      userId: 'u1',
      signal: new AbortController().signal,
      params: baseParams,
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
      runId: 'r1',
      userId: 'u1',
      signal: new AbortController().signal,
      params: baseParams,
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
      runId: 'r1',
      userId: 'u1',
      signal: new AbortController().signal,
      params: baseParams,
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
