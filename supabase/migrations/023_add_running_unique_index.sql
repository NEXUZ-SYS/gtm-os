-- 023_add_running_unique_index.sql
-- Enforce throttle of 1 running run per user at the DB level (race-free).
-- INSERT will fail with code 23505 if user already has a running run;
-- endpoints catch and return 409.

CREATE UNIQUE INDEX IF NOT EXISTS one_running_run_per_user
ON agent_runs (user_id)
WHERE status = 'running';
