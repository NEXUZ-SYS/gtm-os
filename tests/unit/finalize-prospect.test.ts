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
