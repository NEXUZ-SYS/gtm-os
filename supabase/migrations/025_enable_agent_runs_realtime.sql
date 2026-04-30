-- 025_enable_agent_runs_realtime.sql
-- Enable Supabase Realtime on agent_runs so the UI can consume postgres_changes.
-- RLS still applies — clients only see rows they're allowed to read.

ALTER PUBLICATION supabase_realtime ADD TABLE agent_runs;

-- Replica identity FULL so UPDATE payloads include the previous row state
-- (needed by agent-feed.tsx diff logic to compute new log entries).
ALTER TABLE agent_runs REPLICA IDENTITY FULL;
