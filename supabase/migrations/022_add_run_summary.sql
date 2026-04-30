-- 022_add_run_summary.sql
-- Add structured summary populated by graph END nodes for OS notifications
-- and UI badges (avoids parsing the whole log).
-- Schema (TS): { kind: 'prospect'|'discovery'|'linkedin', leadsCreated?: number,
--                companiesApproved?: number, errorMessage?: string, lastStep?: string }

ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS summary JSONB DEFAULT '{}'::jsonb NOT NULL;

COMMENT ON COLUMN agent_runs.summary IS
  'Discriminated union by kind. Populated at END node before status transition.';
