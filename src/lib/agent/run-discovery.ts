// src/lib/agent/run-discovery.ts
import { createClient } from '@/lib/supabase/server';
import { appendLog, type LogEntry } from './run-logger';
import { sanitizeErrorMessage } from './sanitize-error';

export interface RunDiscoveryInput {
  runId: string;
  userId: string;
  signal: AbortSignal;
  params: {
    sector: string;
    region: string;
    sizes: string[];
    keywords: string[];
    freeText: string;
    quantity: number;
  };
  companyProfile: unknown;
}

export async function runDiscoveryGraph(input: RunDiscoveryInput): Promise<void> {
  const { runId, userId, signal, params, companyProfile } = input;
  const supabase = await createClient();

  let lastStep = 'unknown';
  try {
    const { buildCompanyDiscoveryGraph } = await import('./company-discovery/graph');
    const graph = buildCompanyDiscoveryGraph();

    const eventStream = await graph.stream(
      {
        runId,
        userId,
        sector: params.sector,
        region: params.region,
        sizes: params.sizes,
        keywords: params.keywords,
        freeText: params.freeText,
        quantity: params.quantity,
        // Cast: caller (HTTP layer) is responsible for shaping `companyProfile`
        // correctly; graph state types are enforced at the input boundary.
        companyProfile: companyProfile as never,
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
    console.error('[run-discovery]', runId, error);
    await supabase.from('agent_runs').update({
      status: 'failed',
      finished_at: new Date().toISOString(),
      summary: {
        kind: 'error',
        errorMessage: sanitizeErrorMessage(error),
        lastStep,
      },
    }).eq('id', runId);
  }
}
