/**
 * Discriminated union persisted in agent_runs.summary (JSONB).
 * Populated by graph END nodes before status transition (Tasks 14, 15, 19a)
 * or by the error path in run-prospect/run-discovery/run-linkedin (Tasks 17a-19a).
 *
 * IMPORTANT: any new variant or field added here must be safe to broadcast via
 * Supabase Realtime (REPLICA IDENTITY FULL on agent_runs — see migration 025).
 * Either contains no PII OR passes through sanitizeErrorMessage-equivalent
 * sanitization before persistence.
 */
export type RunSummary =
  | { kind: "prospect"; leadsCreated: number; rejected: number; companiesProcessed: number }
  | { kind: "discovery"; companiesApproved: number; companiesRejected: number }
  | { kind: "linkedin"; leadsCreated: number }
  | { kind: "error"; errorMessage: string; lastStep: string };
