import { getApiKeyStatus } from "./actions";
import { IntegrationsClient } from "./client";

export default async function IntegrationsPage() {
  const [serperStatus, firecrawlStatus] = await Promise.all([
    getApiKeyStatus("serper"),
    getApiKeyStatus("firecrawl"),
  ]);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Integrações</h1>
      <IntegrationsClient
        initialSerperStatus={serperStatus}
        initialFirecrawlStatus={firecrawlStatus}
      />
    </div>
  );
}
