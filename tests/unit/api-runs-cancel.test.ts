import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/agent/active-runs', () => ({
  abortRun: vi.fn(),
  isRunRegistered: vi.fn(),
}));

describe('POST /api/runs/[id]/cancel', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let supabase: any;
  let updateMock: ReturnType<typeof vi.fn>;
  let selectTerminal: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    selectTerminal = vi.fn().mockResolvedValue({ data: [{ id: 'a3bb189e-8bf9-3888-9912-ace4e6543002' }], error: null });
    const thirdEq = vi.fn().mockReturnValue({ select: selectTerminal });
    const secondEq = vi.fn().mockReturnValue({ eq: thirdEq });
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
    const { POST } = await import('@/app/api/runs/[id]/cancel/route');
    const res = await POST(new Request('http://x'), { params: Promise.resolve({ id: 'a3bb189e-8bf9-3888-9912-ace4e6543002' }) });
    expect(res.status).toBe(401);
  });

  it('marks run cancelled and aborts in-memory controller if registered', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    const { abortRun, isRunRegistered } = await import('@/lib/agent/active-runs');
    (isRunRegistered as ReturnType<typeof vi.fn>).mockReturnValue(true);
    const { POST } = await import('@/app/api/runs/[id]/cancel/route');
    const res = await POST(new Request('http://x'), { params: Promise.resolve({ id: 'a3bb189e-8bf9-3888-9912-ace4e6543002' }) });
    expect(res.status).toBe(200);
    expect(updateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'cancelled' })
    );
    expect(abortRun).toHaveBeenCalledWith('a3bb189e-8bf9-3888-9912-ace4e6543002');
  });

  it('returns 404 when run does not exist or not owned', async () => {
    supabase.auth.getUser.mockResolvedValue({ data: { user: { id: 'u1' } } });
    selectTerminal.mockResolvedValue({ data: [], error: null });
    const { POST } = await import('@/app/api/runs/[id]/cancel/route');
    const res = await POST(new Request('http://x'), { params: Promise.resolve({ id: 'a3bb189e-8bf9-3888-9912-ace4e6543002' }) });
    expect(res.status).toBe(404);
  });
});
