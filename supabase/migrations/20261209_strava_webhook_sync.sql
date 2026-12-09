-- Strava OAuth & Webhook Cloud Auto-Sync Enhancements
-- Enables fast lookup by Strava athlete ID on incoming webhook events
-- and tracks whether cloud-synced XP has been applied to local/client progress.

ALTER TABLE wearable_connections
  ADD COLUMN IF NOT EXISTS athlete_name VARCHAR(150);

ALTER TABLE synced_wearable_activities
  ADD COLUMN IF NOT EXISTS xp_applied BOOLEAN DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_wearable_conn_provider_athlete
  ON wearable_connections(provider, provider_athlete_id);
