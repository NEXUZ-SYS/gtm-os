import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

describe('POST /api/runs/reconcile', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let supabase: any;
  let updateMock: ReturnType<typeof vi.fn>;
  let secondEq: ReturnType<typeof vi.fn>;
  let lt: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    const select = vi.fn().mockResolvedValue({ data: [{ id: 'r1' }, { id: 'r2' }], error: null });
    lt = vi.fn().mockReturnValue({ select });
    secondEq = vi.fn().mockReturnValue({ lt });
    const firstEq = vi.fn().mockReturnValue({ eq: secondEq });
    updateMock = vi.fn().mockReturnValue({ eq: firstEq });
    supabase = {
      auth: { getUser: vi.fn() },
      from: vi.fn().mockReturnValue({ update: updateMock }),
    };
    const mod = await import('@/lib/supabase/server');
    (mod.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
  });

  it('returns 401 when unauthenticated', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: null } });
    const { POST } = await import('@/app/api/runs/reconcile/route');
    const res = await POST();
    expect(res.status).toBe(401);
  });

  it('marks orphan running runs as interrupted', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    const { POST } = await import('@/app/api/runs/reconcile/route');
    const res = await POST();
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'interrupted' })
    );
    expect(await res.json()).toEqual({ reconciled: 2 });
  });
});
