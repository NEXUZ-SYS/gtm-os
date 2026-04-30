import type { CompanyDiscoveryStateType } from "../state";
import type { RunSummary } from "@/lib/types/run-summary";

/**
 * Terminal node for the company-discovery graph. Populates `state.summary`
 * with a RunSummary so the API layer can persist it to agent_runs.summary
 * and broadcast via Realtime.
 *
 * Pure function — no I/O, no side effects.
 *
 * NOTE: Mapping `state.companiesSaved → companiesApproved` because the
 * discovery state tracks saved (=approved) companies via `companiesSaved`
 * (incremented in save-company.ts). There is no `companiesRejected` channel
 * in CompanyDiscoveryState — rejections are persisted to the
 * `rejected_companies` DB table directly inside the graph. We read
 * `state.companiesRejected` defensively (with a `?? 0` fallback) so the
 * field can be added later without changing this node's signature.
 * TODO: hook into rejection accounting when state-level counter exists.
 */
export function finalizeDiscovery(
  state: CompanyDiscoveryStateType & { companiesRejected?: number }
): Partial<CompanyDiscoveryStateType> {
  const summary: RunSummary = {
    kind: "discovery",
    companiesApproved: state.companiesSaved ?? 0,
    companiesRejected: state.companiesRejected ?? 0,
  };
  return { summary };
}
