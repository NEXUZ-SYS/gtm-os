-- 024_add_append_run_log_function.sql
-- Atomic append to agent_runs.log (column type: JSONB[]).
-- Called from src/lib/agent/run-logger.ts via supabase.rpc('append_run_log', {...}).
--
-- NOTE: agent_runs.log is JSONB[] (PG array of jsonb), not a single jsonb value.
-- p_entries arrives as jsonb (a JSON array) and is unnested into a jsonb[] before concat.

CREATE OR REPLACE FUNCTION append_run_log(p_run_id uuid, p_entries jsonb)
RETURNS void
LANGUAGE sql
SECURITY INVOKER  -- respects RLS of caller
AS $$
  UPDATE agent_runs
     SET log = COALESCE(log, ARRAY[]::jsonb[])
            || ARRAY(SELECT jsonb_array_elements(p_entries))::jsonb[]
   WHERE id = p_run_id;
$$;

COMMENT ON FUNCTION append_run_log IS
  'Atomically appends log entries to agent_runs.log (jsonb[]). p_entries is a jsonb array; unnested before concat. RLS-respecting (SECURITY INVOKER).';

-- Allow authenticated users to call it (RLS on UPDATE still applies)
GRANT EXECUTE ON FUNCTION append_run_log(uuid, jsonb) TO authenticated;
