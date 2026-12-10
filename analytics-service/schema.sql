CREATE TABLE IF NOT EXISTS analytics_visitors (
  visitor_hash text PRIMARY KEY,
  country text NOT NULL,
  first_seen timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS analytics_events (
  event_id uuid PRIMARY KEY,
  visitor_hash text NOT NULL,
  path text NOT NULL,
  device text NOT NULL CHECK (device IN ('desktop','mobile','tablet','other')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS analytics_events_time ON analytics_events(created_at);
CREATE INDEX IF NOT EXISTS analytics_events_path_time ON analytics_events(path, created_at);
CREATE INDEX IF NOT EXISTS analytics_events_visitor_time ON analytics_events(visitor_hash, created_at);
CREATE TABLE IF NOT EXISTS analytics_rate_limits (
  visitor_hash text NOT NULL,
  minute timestamptz NOT NULL,
  hits integer NOT NULL,
  PRIMARY KEY (visitor_hash, minute)
);
