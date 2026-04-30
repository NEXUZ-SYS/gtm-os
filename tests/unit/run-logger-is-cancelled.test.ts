// tests/unit/run-logger-is-cancelled.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isCancelled, _resetCancelCache } from '@/lib/agent/run-logger';

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}));

describe('isCancelled', () => {
  let single: ReturnType<typeof vi.fn>;
  let supabase: { from: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    _resetCancelCache();
    single = vi.fn();
    const eq = vi.fn().mockReturnValue({ single });
    const select = vi.fn().mockReturnValue({ eq });
    supabase = { from: vi.fn().mockReturnValue({ select }) };
    const mod = await import('@/lib/supabase/server');
    (mod.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
  });

  it('returns false when status is running', async () => {
    single.mockResolvedValue({ data: { status: 'running' }, error: null });
    expect(await isCancelled('r1')).toBe(false);
  });

  it('returns true when status is cancelled', async () => {
    single.mockResolvedValue({ data: { status: 'cancelled' }, error: null });
    expect(await isCancelled('r1')).toBe(true);
  });

  it('caches for ~2s — second call within window does not hit DB', async () => {
    single.mockResolvedValue({ data: { status: 'running' }, error: null });
    await isCancelled('r1');
    await isCancelled('r1');
    expect(single).toHaveBeenCalledTimes(1);
  });

  it('refetches after cache expiry', async () => {
    vi.useFakeTimers();
    single.mockResolvedValue({ data: { status: 'running' }, error: null });
    await isCancelled('r1');
    vi.advanceTimersByTime(3000);
    await isCancelled('r1');
    expect(single).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
