import { createClient } from "@/lib/supabase/server";
import { companyDiscoveryRequestSchema } from "@/lib/validations/schemas";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { registerRun } from "@/lib/agent/active-runs";
import { runDiscoveryGraph } from "@/lib/agent/run-discovery";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { allowed } = checkRateLimit(user.id);
  if (!allowed) {
    return new Response("Rate limit exceeded", { status: 429 });
  }

  const body = await request.json();
  const parsed = companyDiscoveryRequestSchema.safeParse(body);
  if (!parsed.success) return new Response("Invalid input", { status: 400 });

  const { data: companyProfile } = await supabase
    .from("company_profiles")
    .select("name, sector, value_proposition, icp")
    .eq("user_id", user.id)
    .single();

  // INSERT with throttle: fails if user already has running run (partial unique index 023)
  const { data: run, error: insertError } = await supabase
    .from("agent_runs")
    .insert({
      user_id: user.id,
      region: parsed.data.region,
      quantity: parsed.data.quantity,
      status: "running",
    })
    .select()
    .single();

  if (insertError) {
    if (insertError.code === '23505') {
      return new Response("Já existe uma run em andamento. Aguarde ou cancele.", { status: 409 });
    }
    console.error('[Discover] insert failed', insertError);
    return new Response("DB error", { status: 500 });
  }

  const runId = run!.id;
  const signal = registerRun(runId);

  // Fire-and-forget with explicit .catch — never let promise rejection escape the request handler
  void runDiscoveryGraph({
    runId,
    userId: user.id,
    signal,
    params: {
      sector: parsed.data.sector,
      region: parsed.data.region,
      sizes: parsed.data.sizes,
      keywords: parsed.data.keywords,
      freeText: parsed.data.freeText,
      quantity: parsed.data.quantity,
    },
    companyProfile: companyProfile ?? null,
  }).catch((err) => console.error('[run-discovery/fatal]', runId, err));

  return Response.json({ runId }, { status: 202 });
}
