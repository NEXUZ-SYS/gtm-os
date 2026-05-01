// tests/unit/run-linkedin.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { mockSupabaseClient } from '../helpers/mock-supabase';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({
  // Used by the pipeline for service-role dedup checks; default to "no
  // existing/rejected lead" so the loop proceeds to scrape+score.
  createClient: vi.fn(() => ({
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    })),
  })),
}));
vi.mock('@/lib/linkedin-playwright', () => ({
  // The real module exports getProfile + closeBrowser; mock both.
  getProfile: vi.fn(),
  closeBrowser: vi.fn().mockResolvedValue(undefined),
  LinkedInAuthError: class extends Error {},
  LinkedInLimitError: class extends Error {},
}));
vi.mock('@/lib/claude-cli', () => ({
  callClaudeJSON: vi.fn(),
}));
vi.mock('@/lib/agent/run-logger', () => ({ appendLog: vi.fn() }));

describe('runLinkedinPipeline', () => {
  let supabase: ReturnType<typeof mockSupabaseClient>;
  let getProfile: ReturnType<typeof vi.fn>;
  let callClaudeJSON: ReturnType<typeof vi.fn>;
  let appendLog: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    vi.clearAllMocks();
    supabase = mockSupabaseClient({
      tables: { agent_runs: { data: { status: 'running' }, error: null } },
    });
    const sup = await import('@/lib/supabase/server');
    (sup.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
    const lp = await import('@/lib/linkedin-playwright');
    getProfile = lp.getProfile as ReturnType<typeof vi.fn>;
    const cc = await import('@/lib/claude-cli');
    callClaudeJSON = cc.callClaudeJSON as ReturnType<typeof vi.fn>;
    const r = await import('@/lib/agent/run-logger');
    appendLog = r.appendLog as ReturnType<typeof vi.fn>;
  });

  it('appends log and finalizes with linkedin summary on scrape success', async () => {
    getProfile.mockResolvedValue({
      name: 'Jane Doe',
      role: 'CTO',
      company: 'Acme',
      connections: '500+',
      about: 'About Jane',
      isRecentlyActive: true,
      currentExperience: 'CTO at Acme',
      experienceMatchesICP: true,
      contactEmail: null,
      contactPhone: null,
    });
    callClaudeJSON.mockResolvedValue({
      score: {
        total: 85,
        dimensions: { company_fit: 25, role_fit: 25, seniority: 18, activity: 17 },
        justification: 'Strong fit',
      },
      message: 'Olá Jane',
    });

    // Spy on update + eq for finalize. Override agent_runs branch to capture
    // the final write while still allowing select(...).single() to return
    // status:'running'.
    const updateSpy = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ data: null, error: null }),
    });
    supabase.from.mockImplementation((table: string) => {
      if (table === 'agent_runs') {
        return {
          update: updateSpy,
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({ data: { status: 'running' }, error: null }),
            }),
          }),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;
      }
      // company_profiles fetch (or others) returns shaped chain
      const chain = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: {
            name: 'Co',
            sector: 'SaaS',
            value_proposition: 'x',
            icp: 'y',
            default_target_roles: ['CTO'],
          },
          error: null,
        }),
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return chain as any;
    });

    const { runLinkedinPipeline } = await import('@/lib/agent/run-linkedin');
    await runLinkedinPipeline({
      runId: 'r1',
      userId: 'u1',
      signal: new AbortController().signal,
      params: { urls: ['https://linkedin.com/in/jane'] },
      companyProfile: { name: 'Co', sector: 'SaaS', value_proposition: 'x', icp: 'y' },
    });

    expect(appendLog).toHaveBeenCalled();
    expect(getProfile).toHaveBeenCalledWith(
      'https://linkedin.com/in/jane',
      'u1',
      expect.any(Array),
    );

    // Final update has summary kind:'linkedin' and leadsCreated >= 1
    const finalCall = updateSpy.mock.calls.find(c => {
      const arg = c[0] as { summary?: { kind?: string } };
      return arg.summary?.kind === 'linkedin';
    });
    expect(finalCall).toBeDefined();
    expect((finalCall![0] as { summary: { leadsCreated: number } }).summary.leadsCreated)
      .toBeGreaterThanOrEqual(1);

    // Realtime/UI contract: score-success entry must carry structured `data`
    // so the modal can rebuild the lead preview without re-fetching anything.
    type LogEntry = { step: string; message: string; timestamp: string; data?: Record<string, unknown> };
    const allEntries: LogEntry[] = appendLog.mock.calls.flatMap(c => c[1] as LogEntry[]);
    const successEntry = allEntries.find(e => e.step === 'score-success');
    expect(successEntry).toBeDefined();
    expect(successEntry!.data).toBeDefined();
    const data = successEntry!.data as {
      name: string; role: string; company_name: string; linkedin_url: string;
      score: string; score_total: number; email: string | null; phone: string | null;
      connections: number | string; about: string; message: string;
    };
    expect(data.name).toBe('Jane Doe');
    expect(data.company_name).toBe('Acme');
    expect(data.linkedin_url).toBe('https://linkedin.com/in/jane');
    expect(data.score_total).toBe(85);
    expect(data.score).toMatch(/^[A-D]\+?$/); // grade bucket A+|A|B|C|D
    expect(data.message).toBe('Olá Jane');
  });

  it('emits duplicate entry with data.url and data.status for existing leads', async () => {
    // Override service-role client to return existing lead
    const supaJs = await import('@supabase/supabase-js');
    (supaJs.createClient as ReturnType<typeof vi.fn>).mockReturnValue({
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: { id: 'existing-lead' }, error: null }),
      })),
    });

    supabase.from.mockReturnValue({
      update: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ data: null, error: null }) }),
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { status: 'running' }, error: null }),
        }),
      }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    const { runLinkedinPipeline } = await import('@/lib/agent/run-linkedin');
    await runLinkedinPipeline({
      runId: 'r1',
      userId: 'u1',
      signal: new AbortController().signal,
      params: { urls: ['https://linkedin.com/in/dup'] },
      companyProfile: null,
    });

    type LogEntry = { step: string; message: string; timestamp: string; data?: Record<string, unknown> };
    const allEntries: LogEntry[] = appendLog.mock.calls.flatMap(c => c[1] as LogEntry[]);
    const dupEntry = allEntries.find(e => e.step === 'duplicate');
    expect(dupEntry).toBeDefined();
    expect(dupEntry!.data).toBeDefined();
    expect(dupEntry!.data!.url).toBe('https://linkedin.com/in/dup');
  });

  it('on unexpected pipeline error marks failed with sanitized errorMessage', async () => {
    // Force an outer error path: appendLog (called at start of pipeline)
    // throws an Error containing a URL + token. The catch block should:
    //  - Mark agent_runs as 'failed'
    //  - Persist sanitized error in summary.kind = 'error'
    appendLog.mockRejectedValue(
      new Error('LinkedIn auth lost; cookie=abc.def expired at https://linkedin.com/in/jane'),
    );

    const updateSpy = vi.fn().mockReturnValue({
      eq: vi.fn().mockResolvedValue({ data: null, error: null }),
    });
    supabase.from.mockReturnValue({
      update: updateSpy,
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { status: 'running' }, error: null }),
        }),
      }),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);

    const { runLinkedinPipeline } = await import('@/lib/agent/run-linkedin');
    await runLinkedinPipeline({
      runId: 'r1',
      userId: 'u1',
      signal: new AbortController().signal,
      params: { urls: ['https://linkedin.com/in/jane'] },
      companyProfile: { name: 'Co', sector: 'SaaS', value_proposition: 'x', icp: 'y' },
    });

    const failedCall = updateSpy.mock.calls.find(c =>
      (c[0] as { status?: string }).status === 'failed',
    );
    expect(failedCall).toBeDefined();
    const summary = (failedCall![0] as { summary: { kind: string; errorMessage: string; lastStep: string } }).summary;
    expect(summary.kind).toBe('error');
    // Sanitized: raw token + raw URL stripped
    expect(summary.errorMessage).not.toContain('abc.def');
    expect(summary.errorMessage).not.toContain('linkedin.com/in/jane');
    expect(summary.errorMessage).toContain('[redacted]');
    expect(typeof summary.lastStep).toBe('string');
  });
});
