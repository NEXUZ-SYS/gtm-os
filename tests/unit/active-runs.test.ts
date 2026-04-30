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
