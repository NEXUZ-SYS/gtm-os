// src/lib/agent/run-linkedin.ts
//
// LinkedIn lead-creation pipeline (single-shot scrape + score per URL).
// Ported from /api/leads/from-linkedin/route.ts: SSE writes are replaced with
// appendLog calls, and summary is persisted on agent_runs at completion.
//
// IMPORTANT: this pipeline does NOT insert leads into the `leads` table.
// The current modal flow scrapes + scores, then the user calls a separate
// endpoint (saveLinkedinLeadsSchema) to persist accepted leads. We mirror the
// existing semantics — `summary.leadsCreated` reports the count of URLs that
// produced a successful (scrape + score) result.
import { createClient } from '@/lib/supabase/server';
import {
  closeBrowser,
  getProfile,
  LinkedInAuthError,
  LinkedInLimitError,
} from '@/lib/linkedin-playwright';
import { callClaudeJSON } from '@/lib/claude-cli';
import { z } from 'zod';
import { appendLog } from './run-logger';
import { sanitizeErrorMessage } from './sanitize-error';
import type { RunSummary } from '@/lib/types/run-summary';

const scoreResultSchema = z.object({
  score: z.object({
    total: z.number().min(0).max(100),
    dimensions: z.object({
      company_fit: z.number().min(0).max(30),
      role_fit: z.number().min(0).max(30),
      seniority: z.number().min(0).max(20),
      activity: z.number().min(0).max(20),
    }),
    justification: z.string(),
  }),
  message: z.string(),
});

/** Map raw 0-100 score to letter grade bucket (matches legacy SSE route). */
function totalToGrade(total: number): string {
  if (total >= 80) return 'A+';
  if (total >= 65) return 'A';
  if (total >= 50) return 'B';
  if (total >= 35) return 'C';
  return 'D';
}

export interface RunLinkedinInput {
  runId: string;
  userId: string;
  signal: AbortSignal;
  /** List of LinkedIn profile URLs to process (1-10). Mirrors HTTP schema. */
  params: { urls: string[]; min_score_threshold?: number };
  companyProfile: {
    name: string;
    sector: string;
    value_proposition: string;
    icp: string;
    default_target_roles?: string[];
  } | null;
}

export async function runLinkedinPipeline(input: RunLinkedinInput): Promise<void> {
  const { runId, userId, signal, params, companyProfile } = input;
  const supabase = await createClient();

  let lastStep = 'init';
  let leadsCreated = 0;

  try {
    const targetRoles: string[] =
      companyProfile?.default_target_roles ?? ['CEO', 'CTO', 'Founder'];

    // Service-role client for cross-RLS dedup checks (matches current route).
    const { createClient: createServiceClient } = await import('@supabase/supabase-js');
    const serviceClient = createServiceClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );

    await appendLog(runId, [{
      step: 'start',
      message: `Processando ${params.urls.length} URL(s) do LinkedIn`,
      timestamp: new Date().toISOString(),
    }]);

    for (let i = 0; i < params.urls.length; i++) {
      if (signal.aborted) break;
      const url = params.urls[i];

      lastStep = 'dedup-check';
      await appendLog(runId, [{
        step: 'processing',
        message: `Processando ${i + 1}/${params.urls.length}: ${url}`,
        timestamp: new Date().toISOString(),
        // index/url so the modal can mark the matching row as "processing"
        data: { index: i, url },
      }]);

      // --- Dedup: existing lead ---
      const { data: existingLead } = await serviceClient
        .from('leads')
        .select('id')
        .eq('user_id', userId)
        .eq('linkedin_url', url)
        .maybeSingle();
      if (existingLead) {
        await appendLog(runId, [{
          step: 'duplicate',
          message: 'Lead já existe na base',
          timestamp: new Date().toISOString(),
          data: { index: i, url, error: 'Lead já existe na base' },
        }]);
        continue;
      }

      // --- Dedup: previously rejected ---
      const { data: rejectedLead } = await serviceClient
        .from('rejected_leads')
        .select('id')
        .eq('user_id', userId)
        .eq('linkedin_url', url)
        .maybeSingle();
      if (rejectedLead) {
        await appendLog(runId, [{
          step: 'duplicate',
          message: 'Lead já foi rejeitado anteriormente',
          timestamp: new Date().toISOString(),
          data: { index: i, url, error: 'Lead já foi rejeitado anteriormente' },
        }]);
        continue;
      }

      // --- Scrape ---
      lastStep = 'scrape';
      let profile;
      try {
        profile = await getProfile(url, userId, targetRoles);
      } catch (err) {
        if (err instanceof LinkedInAuthError) {
          await appendLog(runId, [{
            step: 'auth-error',
            message: 'LinkedIn session expired - faça login novamente',
            timestamp: new Date().toISOString(),
            data: { index: i, url, error: 'LinkedIn session expired - faça login novamente' },
          }]);
          // Auth wall: stop processing additional URLs in this run.
          break;
        }
        if (err instanceof LinkedInLimitError) {
          await appendLog(runId, [{
            step: 'rate-limit',
            message: err.message,
            timestamp: new Date().toISOString(),
            data: { index: i, url, error: err.message },
          }]);
          break;
        }
        const errorMsg = err instanceof Error ? err.message : 'Erro ao acessar perfil';
        await appendLog(runId, [{
          step: 'scrape-error',
          message: errorMsg,
          timestamp: new Date().toISOString(),
          data: { index: i, url, error: errorMsg },
        }]);
        continue;
      }

      if (!profile) {
        await appendLog(runId, [{
          step: 'scrape-empty',
          message: 'Perfil não encontrado ou sem dados',
          timestamp: new Date().toISOString(),
          data: { index: i, url, error: 'Perfil não encontrado ou sem dados' },
        }]);
        continue;
      }

      // --- Score with Claude ---
      lastStep = 'score';
      try {
        const companyContext = companyProfile
          ? `Empresa do usuário: ${companyProfile.name}\nSetor: ${companyProfile.sector}\nProposta de valor: ${companyProfile.value_proposition}\nICP: ${companyProfile.icp}`
          : 'Sem perfil de empresa configurado.';

        const scoringPrompt = `Você é um especialista em qualificação de leads B2B.

${companyContext}

Roles alvo: ${targetRoles.join(', ')}

Dados do lead:
- Nome: ${profile.name}
- Cargo: ${profile.role}
- Empresa: ${profile.company}
- Conexões: ${profile.connections}
- Sobre: ${profile.about || 'N/A'}
- Ativo recentemente: ${profile.isRecentlyActive ? 'Sim' : 'Não'}
- Experiência atual: ${profile.currentExperience || 'N/A'}

Avalie este lead com as seguintes dimensões:
- company_fit (0-30): Quanto a empresa do lead se alinha com o ICP
- role_fit (0-30): Quanto o cargo se alinha com os roles alvo
- seniority (0-20): Nível de senioridade e poder de decisão
- activity (0-20): Atividade recente e engajamento no LinkedIn

Também crie uma mensagem de prospecção personalizada:
- Máximo 300 caracteres
- Português do Brasil
- Tom profissional mas humano
- Seja específico (mencione algo do perfil)
- Inclua um gancho de valor baseado na proposta de valor

Retorne JSON: { "score": { "total": number, "dimensions": { "company_fit": number, "role_fit": number, "seniority": number, "activity": number }, "justification": string }, "message": string }`;

        const result = await callClaudeJSON(scoringPrompt, scoreResultSchema, {
          model: 'sonnet',
        });

        // Structured payload mirrors the legacy SSE `result` event shape so
        // the modal can rebuild lead previews from Realtime events without
        // re-fetching profile data.
        const grade = totalToGrade(result.score.total);
        await appendLog(runId, [{
          step: 'score-success',
          message: `${profile.name} pontuou ${result.score.total}`,
          timestamp: new Date().toISOString(),
          data: {
            index: i,
            url,
            name: profile.name,
            role: profile.role,
            company_name: profile.company,
            linkedin_url: url,
            score: grade,
            score_total: result.score.total,
            score_dimensions: result.score.dimensions,
            score_justification: result.score.justification,
            email: profile.contactEmail,
            phone: profile.contactPhone,
            connections: profile.connections,
            about: profile.about,
            message: result.message,
            is_recently_active: profile.isRecentlyActive,
            experience_matches_icp: profile.experienceMatchesICP,
          },
        }]);
        leadsCreated += 1;
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : 'Erro ao pontuar lead';
        console.error(`[run-linkedin] Score error for ${url}:`, errorMsg);
        await appendLog(runId, [{
          step: 'score-error',
          message: errorMsg,
          timestamp: new Date().toISOString(),
          data: { index: i, url, error: errorMsg },
        }]);
      }
    }

    lastStep = 'finalize';
    const summary: RunSummary = { kind: 'linkedin', leadsCreated };

    const { data: current } = await supabase
      .from('agent_runs')
      .select('status')
      .eq('id', runId)
      .single();
    if (current?.status === 'running') {
      await supabase.from('agent_runs').update({
        status: signal.aborted ? 'cancelled' : 'completed',
        finished_at: new Date().toISOString(),
        summary,
      }).eq('id', runId);
    }
  } catch (error) {
    console.error('[run-linkedin]', runId, error);
    await supabase.from('agent_runs').update({
      status: 'failed',
      finished_at: new Date().toISOString(),
      summary: {
        kind: 'error',
        errorMessage: sanitizeErrorMessage(error),
        lastStep,
      } satisfies RunSummary,
    }).eq('id', runId);
  } finally {
    await closeBrowser().catch(() => undefined);
  }
}
