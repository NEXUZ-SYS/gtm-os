import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

describe('GET /api/runs/active', () => {
  let supabase: { auth: { getUser: ReturnType<typeof vi.fn> }; from: ReturnType<typeof vi.fn> };
  let order: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    order = vi.fn();
    const eq2 = vi.fn().mockReturnValue({ order });
    const eq1 = vi.fn().mockReturnValue({ eq: eq2 });
    const select = vi.fn().mockReturnValue({ eq: eq1 });
    supabase = {
      auth: { getUser: vi.fn() },
      from: vi.fn().mockReturnValue({ select }),
    };
    const mod = await import('@/lib/supabase/server');
    (mod.createClient as ReturnType<typeof vi.fn>).mockResolvedValue(supabase);
  });

  it('returns 401 when unauthenticated', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: null } });
    const { GET } = await import('@/app/api/runs/active/route');
    const res = await GET();
    expect(res.status).toBe(401);
  });

  it('returns array of running runs for current user', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    order.mockResolvedValue({
      data: [{ id: 'r1', started_at: '2026-04-29T10:00:00Z' }],
      error: null,
    });
    const { GET } = await import('@/app/api/runs/active/route');
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([{ id: 'r1', started_at: '2026-04-29T10:00:00Z' }]);
  });
});
