import type { AgentStateType } from "../state";
import type { RunSummary } from "@/lib/types/run-summary";

/**
 * Terminal node for the prospecting graph. Populates `state.summary`
 * with a RunSummary so the API layer can persist it to agent_runs.summary
 * and broadcast via Realtime.
 *
 * Pure function — no I/O, no side effects.
 *
 * NOTE: `rejected` count is read from `state.rejectedCount` defensively.
 * The current AgentState (src/lib/agent/state.ts) does NOT yet expose a
 * `rejectedCount` channel — rejections are persisted to the `rejected_leads`
 * DB table directly inside conditional edges (graph.ts:saveRejectedLead).
 * Until a state-level counter is added, this field will resolve to 0.
 * TODO: hook into rejection accounting when state-level counter exists.
 */
export function finalizeProspect(
  state: AgentStateType & { rejectedCount?: number }
): Partial<AgentStateType> {
  const summary: RunSummary = {
    kind: "prospect",
    leadsCreated: state.leadsCreated ?? 0,
    rejected: state.rejectedCount ?? 0,
    companiesProcessed: state.targetCompanies?.length ?? 0,
  };
  return { summary };
}
