-- Track when a company was last prospected and how many leads were generated
ALTER TABLE prospect_companies
  ADD COLUMN IF NOT EXISTS last_prospected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS leads_generated INTEGER NOT NULL DEFAULT 0;
