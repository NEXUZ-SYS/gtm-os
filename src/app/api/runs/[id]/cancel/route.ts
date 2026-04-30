// src/app/api/runs/[id]/cancel/route.ts
//
// Order matters: validate ID → auth → rate-limit → DB UPDATE with ownership filter
// → only after DB confirms ownership do we touch the in-memory abort controller.
// This prevents an attacker from aborting another user's run via guessed ID.

import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { abortRun, isRunRegistered } from '@/lib/agent/active-runs';

export const dynamic = 'force-dynamic';

const ParamsSchema = z.object({ id: z.string().uuid() });

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const raw = await params;
  const parsed = ParamsSchema.safeParse(raw);
  if (!parsed.success) return new Response('Invalid run id', { status: 400 });
  const { id } = parsed.data;

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response('Unauthorized', { status: 401 });

  // Per-endpoint key prefix isolates this bucket.
  // Existing checkRateLimit is hardcoded at 5/min — granular limit (10/min) deferred.
  const { allowed } = checkRateLimit(`runs-cancel:${user.id}`);
  if (!allowed) return new Response('Rate limit exceeded', { status: 429 });

  const { data, error } = await supabase
    .from('agent_runs')
    .update({
      status: 'cancelled',
      finished_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('user_id', user.id)
    .eq('status', 'running')
    .select('id');

  if (error) return new Response('DB error', { status: 500 });
  if (!data || data.length === 0) return new Response('Not found', { status: 404 });

  // Abort in-memory only after DB ownership gate succeeded
  if (isRunRegistered(id)) abortRun(id);

  return Response.json({ cancelled: true });
}
