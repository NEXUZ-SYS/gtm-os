import { CompanyDiscoveryStateType } from "../state";
import { createClient } from "@supabase/supabase-js";
import { withCancellation } from "../../with-cancellation";

const FIRECRAWL_URL = process.env.FIRECRAWL_URL ?? "https://api.firecrawl.dev";
const FIRECRAWL_API_KEY = process.env.FIRECRAWL_API_KEY ?? "";

function extractDomain(url: string): string {
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

async function isRejectedCompany(userId: string, domain: string, title: string): Promise<boolean> {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!
  );

  // Check rejected_companies by name
  const { data: rejectedByName } = await supabase
    .from("rejected_companies")
    .select("id")
    .eq("user_id", userId)
    .ilike("name", `%${title.trim()}%`)
    .limit(1)
    .single();

  if (rejectedByName) return true;

  // Check prospect_companies with status=rejected by domain
  const { data: rejectedProspect } = await supabase
    .from("prospect_companies")
    .select("id")
    .eq("user_id", userId)
    .eq("status", "rejected")
    .ilike("website", `%${domain}%`)
    .limit(1)
    .single();

  return !!rejectedProspect;
}

async function scrapeCompanyInner(
  state: CompanyDiscoveryStateType
): Promise<Partial<CompanyDiscoveryStateType>> {
  const log = { step: "scrape_company", message: "", timestamp: new Date().toISOString() };

  const next = state.triageApprovedUrls[0];
  if (!next) {
    return {
      currentUrl: null,
      currentMarkdown: null,
      log: [{ ...log, message: "Nenhuma URL pendente para scraping" }],
    };
  }
  const url = next.url;
  const domain = extractDomain(url);

  // Check if company was previously rejected — skip before wasting Firecrawl credits
  try {
    const rejected = await isRejectedCompany(state.userId, domain, next.title || domain);
    if (rejected) {
      return {
        currentUrl: null,
        currentMarkdown: null,
        triageApprovedUrls: state.triageApprovedUrls.slice(1),
        companiesProcessed: [domain],
        log: [{ ...log, message: `${domain} já foi rejeitada anteriormente — pulando` }],
      };
    }
  } catch (err) {
    // Fail open — don't block scraping if rejection check fails
    console.error("[scrape-company] Rejection check error:", err);
  }

  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (FIRECRAWL_API_KEY) headers["Authorization"] = `Bearer ${FIRECRAWL_API_KEY}`;

    const response = await fetch(`${FIRECRAWL_URL}/v1/scrape`, {
      signal: AbortSignal.timeout(30_000),
      method: "POST",
      headers,
      body: JSON.stringify({
        url,
        formats: ["markdown"],
        onlyMainContent: true,
        timeout: 30000,
      }),
    });

    if (!response.ok) {
      console.error(`[scrape-company] Firecrawl error: ${response.status} for ${url}`);
      const domain = extractDomain(url);
      return {
        currentUrl: null,
        currentMarkdown: null,
        triageApprovedUrls: state.triageApprovedUrls.slice(1),
        companiesProcessed: [domain],
        log: [{ ...log, message: `Falha ao scraping de ${domain} (HTTP ${response.status})` }],
      };
    }

    const data = await response.json();
    const markdown: string | null = data?.data?.markdown ?? null;

    if (!markdown || markdown.trim().length < 100) {
      const domain = extractDomain(url);
      return {
        currentUrl: null,
        currentMarkdown: null,
        triageApprovedUrls: state.triageApprovedUrls.slice(1),
        companiesProcessed: [domain],
        log: [{ ...log, message: `Conteúdo insuficiente de ${domain}` }],
      };
    }

    return {
      currentUrl: url,
      currentMarkdown: markdown,
      triageApprovedUrls: state.triageApprovedUrls.slice(1),
      companiesProcessed: [extractDomain(url)],
      log: [{ ...log, message: `Scraping concluído: ${extractDomain(url)} (${markdown.length} chars)` }],
    };
  } catch (err) {
    console.error("[scrape-company] Error:", err);
    const domain = extractDomain(url);
    return {
      currentUrl: null,
      currentMarkdown: null,
      triageApprovedUrls: state.triageApprovedUrls.slice(1),
      companiesProcessed: [domain],
      errorRetries: state.errorRetries + 1,
      log: [{ ...log, message: `Erro no scraping de ${domain}: ${err instanceof Error ? err.message : "unknown"}` }],
    };
  }
}

export const scrapeCompany = withCancellation("scrape_company", scrapeCompanyInner);
