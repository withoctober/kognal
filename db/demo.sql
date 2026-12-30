-- Seed generator only. Temporary relations disappear when the seed transaction ends.
CREATE TEMP TABLE visits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL,
  local_date date NOT NULL, visitor_key text NOT NULL,
  started_at timestamptz NOT NULL, last_at timestamptz NOT NULL,
  source text NOT NULL, referrer_host text NOT NULL,
  utm_source text NOT NULL, utm_medium text NOT NULL, campaign text NOT NULL,
  country text NOT NULL, device text NOT NULL, browser text NOT NULL, os text NOT NULL,
  entry_path text, exit_path text, pageviews int NOT NULL DEFAULT 0, event_count int NOT NULL DEFAULT 0
) ON COMMIT DROP;
CREATE TEMP TABLE retention_days (
  site_id uuid NOT NULL,
  browser_key text NOT NULL, local_date date NOT NULL,
  visit_id uuid NOT NULL,
  seen_at timestamptz NOT NULL,
  PRIMARY KEY (site_id, browser_key, local_date)
) ON COMMIT DROP;
CREATE TEMP TABLE events (
  site_id uuid NOT NULL,
  event_id uuid NOT NULL, received_at timestamptz NOT NULL,
  visit_id uuid, visit_seq int,
  type text NOT NULL CHECK (type IN ('pageview','event')),
  path text, name text, bot_category text,
  PRIMARY KEY(site_id,event_id)
) ON COMMIT DROP;

ALTER TABLE visits
  ADD COLUMN IF NOT EXISTS utm_term text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS utm_content text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS identity_type text NOT NULL DEFAULT '未知',
  ADD COLUMN IF NOT EXISTS quality_reason text,
  ADD COLUMN IF NOT EXISTS channel text GENERATED ALWAYS AS (
    CASE
      WHEN lower(utm_medium) IN ('cpc','ppc','paid','paid_search','paid_social','display','cpm','cpa','ads') THEN '付费广告'
      WHEN lower(utm_medium) IN ('email','newsletter') OR lower(source) IN ('newsletter','email') THEN '邮件'
      WHEN source IN ('ChatGPT','Claude','Gemini','DeepSeek','Perplexity','Grok','Copilot') THEN 'AI 推荐'
      WHEN source IN ('Google','Bing','DuckDuckGo','Baidu','Yahoo') OR lower(utm_medium)='organic' THEN '自然搜索'
      WHEN source IN ('X','GitHub','YouTube','Reddit','Facebook','Instagram','LinkedIn','TikTok') OR lower(utm_medium)='social' THEN '社交'
      WHEN source='直接或未知' THEN '直接或未知'
      ELSE '引荐'
    END
  ) STORED;

CREATE TEMP TABLE ai_requests (
  site_id uuid NOT NULL,
  request_id uuid NOT NULL, requested_at timestamptz NOT NULL,
  host text NOT NULL, path text NOT NULL, status int NOT NULL,
  agent text NOT NULL, platform text NOT NULL, purpose text NOT NULL,
  verification text NOT NULL,
  PRIMARY KEY (site_id, request_id)
) ON COMMIT DROP;

ALTER TABLE visits
  ADD COLUMN IF NOT EXISTS referrer_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS first_source text NOT NULL DEFAULT '未知',
  ADD COLUMN IF NOT EXISTS first_medium text NOT NULL DEFAULT '未知',
  ADD COLUMN IF NOT EXISTS first_campaign text NOT NULL DEFAULT '未知',
  ADD COLUMN IF NOT EXISTS region text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS city text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS browser_version text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS os_version text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS resolution text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS screen_size text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS language text NOT NULL DEFAULT '';
ALTER TABLE events
  ADD COLUMN IF NOT EXISTS host text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS title text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS visible_ms bigint,
  ADD COLUMN IF NOT EXISTS scroll_pct int,
  ADD COLUMN IF NOT EXISTS status int,
  ADD COLUMN IF NOT EXISTS props jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS automatic boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS page_id uuid;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS first_channel text GENERATED ALWAYS AS (
    CASE WHEN first_source='未知' THEN '未知'
      WHEN lower(first_medium) IN ('cpc','ppc','paid','paid_search','paid_social','display','cpm','cpa','ads') THEN '付费广告'
      WHEN lower(first_medium) IN ('email','newsletter') OR lower(first_source) IN ('newsletter','email') THEN '邮件'
      WHEN first_source IN ('ChatGPT','Claude','Gemini','DeepSeek','Perplexity','Grok','Copilot') THEN 'AI 推荐'
      WHEN first_source IN ('Google','Bing','DuckDuckGo','Baidu','Yahoo') OR lower(first_medium)='organic' THEN '自然搜索'
      WHEN first_source IN ('X','GitHub','YouTube','Reddit','Facebook','Instagram','LinkedIn','TikTok') OR lower(first_medium)='social' THEN '社交'
      WHEN first_source='直接或未知' THEN '直接或未知'
      ELSE '引荐'
    END
  ) STORED;

ALTER TABLE visits
  ADD COLUMN IF NOT EXISTS anonymous_id uuid,
  ADD COLUMN IF NOT EXISTS user_id text,
  ADD COLUMN IF NOT EXISTS first_seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS visit_count int;
ALTER TABLE events
  ADD COLUMN IF NOT EXISTS context jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS common_props jsonb NOT NULL DEFAULT '{}';
