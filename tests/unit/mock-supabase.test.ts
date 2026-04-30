// tests/unit/mock-supabase.test.ts
import { describe, it, expect } from 'vitest';
import { mockSupabaseClient } from '../helpers/mock-supabase';

describe('mockSupabaseClient', () => {
  it('returns null user by default', async () => {
    const client = mockSupabaseClient();
    const { data } = await client.auth.getUser();
    expect(data.user).toBeNull();
  });

  it('returns configured user', async () => {
    const client = mockSupabaseClient({ user: { id: 'u1' } });
    const { data } = await client.auth.getUser();
    expect(data.user).toEqual({ id: 'u1' });
  });

  it('returns table result as terminal of any chain', async () => {
    const client = mockSupabaseClient({
      tables: { agent_runs: { data: [{ id: 'r1' }], error: null } },
    });
    const result = await client.from('agent_runs').select('id').eq('user_id', 'u1');
    expect(result).toEqual({ data: [{ id: 'r1' }], error: null });
  });

  it('records from() calls', () => {
    const client = mockSupabaseClient();
    client.from('agent_runs');
    expect(client.from).toHaveBeenCalledWith('agent_runs');
  });
});
