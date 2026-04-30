-- 024_add_append_run_log_function.sql
-- Atomic append to agent_runs.log via JSONB concat.
-- Called from src/lib/agent/run-logger.ts via supabase.rpc('append_run_log', {...}).

CREATE OR REPLACE FUNCTION append_run_log(p_run_id uuid, p_entries jsonb)
RETURNS void
LANGUAGE sql
SECURITY INVOKER  -- respects RLS of caller
AS $$
  UPDATE agent_runs
     SET log = COALESCE(log, '[]'::jsonb) || p_entries
   WHERE id = p_run_id;
$$;

COMMENT ON FUNCTION append_run_log IS
  'Atomically appends an array of log entries to agent_runs.log. RLS-respecting (SECURITY INVOKER).';

-- Allow authenticated users to call it (RLS on UPDATE still applies)
GRANT EXECUTE ON FUNCTION append_run_log(uuid, jsonb) TO authenticated;
