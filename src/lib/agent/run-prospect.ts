// src/lib/agent/run-prospect.ts
import { createClient } from '@/lib/supabase/server';
import { closeBrowser } from '@/lib/linkedin-playwright';
import { appendLog, type LogEntry } from './run-logger';
import { sanitizeErrorMessage } from './sanitize-error';

export interface RunProspectInput {
  runId: string;
  userId: string;
  signal: AbortSignal;
  params: {
    quantity: number;
    target_roles: string[];
    min_score_threshold?: number;
    method: 'full' | 'linkedin_direct';
  };
  companyProfile: unknown;
  targetCompanies: unknown[];
}

export async function runProspectGraph(input: RunProspectInput): Promise<void> {
  const { runId, userId, signal, params, companyProfile, targetCompanies } = input;
  const supabase = await createClient();

  let lastStep = 'unknown';
  try {
    const { buildProspectingGraph } = await import('./graph');
    const graph = buildProspectingGraph();

    const eventStream = await graph.stream(
      {
        quantity: params.quantity,
        targetRoles: params.target_roles,
        minScoreThreshold: params.min_score_threshold ?? 70,
        // Casts: caller (HTTP layer) is responsible for shaping these correctly;
        // graph state types are enforced at the input boundary.
        companyProfile: companyProfile as never,
        targetCompanies: targetCompanies as never,
        linkedinOnly: params.method === 'linkedin_direct',
        runId,
        userId,
      },
      { recursionLimit: 300, streamMode: 'updates' },
    );

    for await (const event of eventStream) {
      if (signal.aborted) break;
      for (const [nodeName, nodeData] of Object.entries(event)) {
        lastStep = nodeName;
        const nd = nodeData as { log?: LogEntry[] };
        if (nd?.log && Array.isArray(nd.log)) {
          await appendLog(runId, nd.log);
        }
      }
    }

    const { data: current } = await supabase
      .from('agent_runs').select('status').eq('id', runId).single();
    if (current?.status === 'running') {
      await supabase.from('agent_runs').update({
        status: signal.aborted ? 'cancelled' : 'completed',
        finished_at: new Date().toISOString(),
      }).eq('id', runId);
    }
  } catch (error) {
    console.error('[run-prospect]', runId, error);
    await supabase.from('agent_runs').update({
      status: 'failed',
      finished_at: new Date().toISOString(),
      summary: {
        kind: 'error',
        errorMessage: sanitizeErrorMessage(error),
        lastStep,
      },
    }).eq('id', runId);
  } finally {
    await closeBrowser().catch(() => undefined);
  }
}
