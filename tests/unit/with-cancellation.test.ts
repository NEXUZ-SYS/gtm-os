// tests/unit/with-cancellation.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { withCancellation } from '@/lib/agent/with-cancellation';

vi.mock('@/lib/agent/run-logger', () => ({
  isCancelled: vi.fn(),
}));

describe('withCancellation', () => {
  let isCancelledMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const mod = await import('@/lib/agent/run-logger');
    isCancelledMock = mod.isCancelled as ReturnType<typeof vi.fn>;
    isCancelledMock.mockReset();
  });

  it('runs the wrapped node when not cancelled', async () => {
    isCancelledMock.mockResolvedValue(false);
    const inner = vi.fn().mockResolvedValue({ leadsCreated: 1 });
    const wrapped = withCancellation('find-lead', inner);
    const result = await wrapped({ runId: 'r1' } as any);
    expect(inner).toHaveBeenCalled();
    expect(result).toEqual({ leadsCreated: 1 });
  });

  it('returns cancellation log entry without running inner when cancelled', async () => {
    isCancelledMock.mockResolvedValue(true);
    const inner = vi.fn();
    const wrapped = withCancellation('find-lead', inner);
    const result = await wrapped({ runId: 'r1' } as any);
    expect(inner).not.toHaveBeenCalled();
    expect(result.log).toHaveLength(1);
    expect(result.log[0]).toMatchObject({
      step: 'find-lead',
      message: expect.stringContaining('cancelada'),
    });
  });
});
