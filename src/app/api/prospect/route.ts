import { createClient } from "@/lib/supabase/server";
import { prospectRequestSchema } from "@/lib/validations/schemas";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { getDailyUsage } from "@/lib/linkedin-playwright";
import { registerRun } from "@/lib/agent/active-runs";
import { runProspectGraph } from "@/lib/agent/run-prospect";

export const dynamic = "force-dynamic";

function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export async function GET(_request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });
  const usage = await getDailyUsage(user.id);
  return Response.json(usage);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  const { allowed } = checkRateLimit(user.id);
  if (!allowed) {
    return new Response("Rate limit exceeded", {
      status: 429,
      headers: { "Retry-After": "60", "X-RateLimit-Remaining": "0" },
    });
  }

  const body = await request.json();
  const parsed = prospectRequestSchema.safeParse(body);
  if (!parsed.success) return new Response("Invalid input", { status: 400 });

  const { data: companyProfile } = await supabase
    .from("company_profiles")
    .select("name, sector, value_proposition, icp")
    .eq("user_id", user.id)
    .single();

  const { data: selectedCompanies } = await supabase
    .from("prospect_companies")
    .select("id, name, website, linkedin_url")
    .eq("user_id", user.id)
    .eq("status", "approved")
    .in("id", parsed.data.company_ids);

  const targetCompanies = shuffle(
    (selectedCompanies ?? []).map((c: { id: string; name: string; website: string | null; linkedin_url: string | null }) => ({
      id: c.id,
      name: c.name,
      website: c.website,
      linkedinUrl: c.linkedin_url,
    }))
  );

  const { data: run, error: insertError } = await supabase
    .from("agent_runs")
    .insert({
      user_id: user.id,
      region: "empresas-alvo",
      quantity: parsed.data.quantity,
      status: "running",
    })
    .select()
    .single();

  if (insertError) {
    if (insertError.code === '23505') {
      return new Response("Já existe uma run em andamento. Aguarde ou cancele.", { status: 409 });
    }
    console.error('[Prospect] insert failed', insertError);
    return new Response("DB error", { status: 500 });
  }

  const runId = run!.id;
  const signal = registerRun(runId);

  // Fire-and-forget with explicit .catch — never let promise rejection escape the request handler
  void runProspectGraph({
    runId,
    userId: user.id,
    signal,
    params: parsed.data,
    companyProfile: companyProfile ?? null,
    targetCompanies,
  }).catch((err) => console.error('[run-prospect/fatal]', runId, err));

  return Response.json({ runId }, { status: 202 });
}
