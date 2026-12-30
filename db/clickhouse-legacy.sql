CREATE TABLE IF NOT EXISTS analytics_events (
  site_id UUID,
  event_id UUID,
  event_ms Int64,
  event_date Date MATERIALIZED toDate(fromUnixTimestamp64Milli(event_ms, 'UTC')),
  local_date Date,
  visit_id String,
  visit_seq UInt32,
  visitor_key String,
  anonymous_id String,
  user_id String,
  first_ms Int64,
  visit_count UInt32,
  retain UInt8,
  type LowCardinality(String),
  path String,
  name String,
  host LowCardinality(String),
  title String,
  props String DEFAULT '{}',
  common_props String DEFAULT '{}',
  context String DEFAULT '{}',
  page_id String,
  automatic UInt8,
  bot_category LowCardinality(String),
  quality_reason LowCardinality(String),
  attributes Map(String, String),
  visible_ms Nullable(UInt64),
  last_active_ms Int64 DEFAULT 0,
  scroll_pct Nullable(UInt8),
  status Nullable(UInt16),
  revision UInt64 DEFAULT 1,
  attr_source LowCardinality(String) MATERIALIZED attributes['source'],
  attr_channel LowCardinality(String) MATERIALIZED attributes['channel'],
  attr_country LowCardinality(String) MATERIALIZED attributes['country'],
  attr_device LowCardinality(String) MATERIALIZED attributes['device'],
  attr_browser LowCardinality(String) MATERIALIZED attributes['browser'],
  attr_os LowCardinality(String) MATERIALIZED attributes['os'],
  attr_identity LowCardinality(String) MATERIALIZED attributes['identity_type'],
  INDEX visitor_idx visitor_key TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX visit_idx visit_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX page_idx page_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX event_idx event_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX anon_idx anonymous_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX event_ms_idx event_ms TYPE minmax GRANULARITY 4
) ENGINE = ReplacingMergeTree(revision)
PARTITION BY toYYYYMM(event_date)
ORDER BY (site_id, event_date, event_ms, event_id);

ALTER TABLE analytics_events
  ADD COLUMN IF NOT EXISTS last_active_ms Int64 DEFAULT 0 AFTER visible_ms;

CREATE TABLE IF NOT EXISTS analytics_requests (
  site_id UUID,
  event_id UUID,
  event_ms Int64,
  event_date Date MATERIALIZED toDate(fromUnixTimestamp64Milli(event_ms, 'UTC')),
  host LowCardinality(String),
  path String,
  status UInt16,
  agent LowCardinality(String),
  platform LowCardinality(String),
  purpose LowCardinality(String),
  verification LowCardinality(String),
  INDEX event_idx event_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX event_ms_idx event_ms TYPE minmax GRANULARITY 4
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(event_date)
ORDER BY (site_id, event_date, event_ms, event_id);

CREATE TABLE IF NOT EXISTS replay_chunks (
  site_id UUID,
  page_id String,
  visit_id String,
  seq UInt32,
  event_ms Int64,
  event_date Date MATERIALIZED toDate(fromUnixTimestamp64Milli(event_ms, 'UTC')),
  local_date Date,
  host LowCardinality(String),
  path String,
  started_ms Int64,
  ended_ms Int64,
  event_count UInt32,
  bytes UInt32,
  has_full_snapshot UInt8,
  viewport_width UInt16,
  viewport_height UInt16,
  storage_key String,
  INDEX page_idx page_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX visit_idx visit_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX event_ms_idx event_ms TYPE minmax GRANULARITY 4
) ENGINE = ReplacingMergeTree(event_ms)
PARTITION BY toYYYYMM(event_date)
ORDER BY (site_id, event_date, page_id, seq)
TTL event_date + INTERVAL 90 DAY;

CREATE TABLE IF NOT EXISTS page_signals (
  site_id UUID,
  event_id UUID,
  page_id String,
  event_ms Int64,
  event_date Date MATERIALIZED toDate(fromUnixTimestamp64Milli(event_ms, 'UTC')),
  local_date Date,
  kind LowCardinality(String),
  message String,
  script String,
  line UInt32,
  col UInt32,
  x UInt8,
  y UInt8,
  target String DEFAULT '',
  stack String DEFAULT '[]',
  vital_seq UInt32,
  vital_lcp Nullable(Float64),
  vital_inp Nullable(Float64),
  vital_cls Nullable(Float64),
  vital_fcp Nullable(Float64),
  vital_ttfb Nullable(Float64),
  lcp_parts Array(Float64),
  inp_parts Array(Float64),

  INDEX kind_idx kind TYPE set(4) GRANULARITY 4,
  INDEX page_idx page_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX event_ms_idx event_ms TYPE minmax GRANULARITY 4
) ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(event_date)
ORDER BY (site_id, event_date, kind, page_id, event_id)
TTL event_date + INTERVAL 90 DAY;

ALTER TABLE page_signals
  ADD COLUMN IF NOT EXISTS vital_seq UInt32,
  ADD COLUMN IF NOT EXISTS vital_lcp Nullable(Float64),
  ADD COLUMN IF NOT EXISTS vital_inp Nullable(Float64),
  ADD COLUMN IF NOT EXISTS vital_cls Nullable(Float64),
  ADD COLUMN IF NOT EXISTS vital_fcp Nullable(Float64),
  ADD COLUMN IF NOT EXISTS vital_ttfb Nullable(Float64),
  ADD COLUMN IF NOT EXISTS lcp_parts Array(Float64),
  ADD COLUMN IF NOT EXISTS inp_parts Array(Float64);
