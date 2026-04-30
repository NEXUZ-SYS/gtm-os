-- 021_add_interrupted_status.sql
-- Add 'interrupted' to agent_runs.status CHECK constraint to distinguish
-- env restarts ('app reiniciado mid-run') from genuine failures.

ALTER TABLE agent_runs DROP CONSTRAINT IF EXISTS agent_runs_status_check;

ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_status_check
  CHECK (status IN ('running', 'completed', 'failed', 'cancelled', 'interrupted'));
