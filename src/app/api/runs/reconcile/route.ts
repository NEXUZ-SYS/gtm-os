// src/app/api/runs/reconcile/route.ts
//
// SINGLE-INSTANCE ASSUMPTION: GTM OS today runs as one Next.js process per user
// (web app: single Vercel function path; desktop: one Electron-spawned server).
// The 10-second threshold below is defense against double-startup race within
// that single instance. In a hypothetical multi-instance scale-out, this would
// mark live runs of other instances as interrupted — evolve to heartbeat
// (last_heartbeat_at column updated by graph) before scaling horizontally.

import { createClient } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';

const TEN_SECONDS = 10_000;

export async function POST(): Promise<Response> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response('Unauthorized', { status: 401 });

  // Called once at app startup; per-endpoint key prefix isolates this bucket.
  // Existing checkRateLimit is hardcoded at 5/min — granular limit (6/min) deferred.
  const { allowed } = checkRateLimit(`runs-reconcile:${user.id}`);
  if (!allowed) return new Response('Rate limit exceeded', { status: 429 });

  const cutoff = new Date(Date.now() - TEN_SECONDS).toISOString();

  const { data, error } = await supabase
    .from('agent_runs')
    .update({
      status: 'interrupted',
      finished_at: new Date().toISOString(),
    })
    .eq('user_id', user.id)
    .eq('status', 'running')
    .lt('started_at', cutoff)
    .select('id');

  if (error) return new Response('DB error', { status: 500 });
  return Response.json({ reconciled: data?.length ?? 0 });
}
