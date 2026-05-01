import { createClient } from "@/lib/supabase/server";
import { linkedinLeadRequestSchema } from "@/lib/validations/schemas";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { registerRun } from "@/lib/agent/active-runs";
import { runLinkedinPipeline } from "@/lib/agent/run-linkedin";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { allowed } = checkRateLimit(user.id);
  if (!allowed) {
    return new Response("Rate limit exceeded", {
      status: 429,
      headers: { "Retry-After": "60", "X-RateLimit-Remaining": "0" },
    });
  }

  const body = await request.json();
  const parsed = linkedinLeadRequestSchema.safeParse(body);
  if (!parsed.success) return new Response("Invalid input", { status: 400 });

  // Fetch company profile (used by the pipeline for scoring context).
  const { data: companyProfile } = await supabase
    .from("company_profiles")
    .select("name, sector, value_proposition, icp, default_target_roles")
    .eq("user_id", user.id)
    .single();

  // INSERT with throttle: fails if user already has running run (partial unique index 023)
  const { data: run, error: insertError } = await supabase
    .from("agent_runs")
    .insert({
      user_id: user.id,
      region: "linkedin-direct",
      quantity: parsed.data.urls.length,
      status: "running",
    })
    .select()
    .single();

  if (insertError) {
    if (insertError.code === '23505') {
      return new Response("Já existe uma run em andamento. Aguarde ou cancele.", { status: 409 });
    }
    console.error('[from-linkedin] insert failed', insertError);
    return new Response("DB error", { status: 500 });
  }

  const runId = run!.id;
  const signal = registerRun(runId);

  // Fire-and-forget with explicit .catch — never let promise rejection escape the request handler
  void runLinkedinPipeline({
    runId,
    userId: user.id,
    signal,
    params: { urls: parsed.data.urls },
    companyProfile: companyProfile ?? null,
  }).catch((err) => console.error('[run-linkedin/fatal]', runId, err));

  return Response.json({ runId }, { status: 202 });
}
