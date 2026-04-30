// src/app/api/runs/active/route.ts
//
// Polled by the AppShell badge to show running runs.
// Rate-limit note: existing checkRateLimit(identifier) is hardcoded at 5/min
// (see src/lib/security/rate-limit.ts). Adapted to use per-endpoint key prefix
// for isolation; granular limits (30/min) deferred until rate-limit module
// gains opts support.

import { createClient } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response('Unauthorized', { status: 401 });

  const { allowed } = checkRateLimit(`runs-active:${user.id}`);
  if (!allowed) return new Response('Rate limit exceeded', { status: 429 });

  const { data, error } = await supabase
    .from('agent_runs')
    .select('id, started_at')
    .eq('user_id', user.id)
    .eq('status', 'running')
    .order('started_at', { ascending: false });

  if (error) return new Response('DB error', { status: 500 });
  return Response.json(data ?? []);
}
