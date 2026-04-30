import { isCancelled } from './run-logger';

type NodeFn<S> = (state: S) => Promise<Partial<S>>;

/**
 * Wraps a graph node so it short-circuits with a cancellation log entry
 * when `isCancelled(state.runId)` returns true. Avoids duplicating the
 * early-return boilerplate across all nodes.
 *
 * The generic parameter `S` is intentionally unconstrained so any state
 * shape is accepted. `runId` is read defensively at runtime via a
 * structural cast — `CompanyDiscoveryState` does NOT currently expose a
 * `runId` channel, so the wrapper degrades to a runtime no-op for
 * discovery nodes until a follow-up task threads `runId` through that
 * state and graph entry point. Prospect nodes (whose `AgentState` has a
 * `runId` annotation) get full cancellation behavior.
 */
export function withCancellation<S>(stepName: string, node: NodeFn<S>): NodeFn<S> {
  return async (state: S) => {
    const runId = (state as { runId?: string }).runId;
    if (runId && await isCancelled(runId)) {
      return {
        log: [{
          step: stepName,
          message: 'Run cancelada — abortando',
          timestamp: new Date().toISOString(),
        }],
      } as unknown as Partial<S>;
    }
    return node(state);
  };
}
