// tests/unit/finalize-discovery.test.ts
import { describe, it, expect } from 'vitest';
import { finalizeDiscovery } from '@/lib/agent/company-discovery/nodes/finalize-discovery';

describe('finalizeDiscovery', () => {
  it('produces RunSummary with kind=discovery', () => {
    const result = finalizeDiscovery({
      runId: 'r1',
      companiesSaved: 5,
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
