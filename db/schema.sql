CREATE TABLE IF NOT EXISTS admin (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  email text NOT NULL, password_hash text NOT NULL,
  visitor_secret text NOT NULL, last_site uuid
);
ALTER TABLE admin
  ADD COLUMN IF NOT EXISTS display_name text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS home text NOT NULL DEFAULT 'last',
  ADD COLUMN IF NOT EXISTS dashboard_defaults jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS global_ip_hashes text[] NOT NULL DEFAULT '{}';
CREATE TABLE IF NOT EXISTS sessions (
  digest text PRIMARY KEY, expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS sites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  host text NOT NULL UNIQUE, timezone text NOT NULL
);
CREATE TABLE IF NOT EXISTS goals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  label text NOT NULL, kind text NOT NULL CHECK (kind IN ('pageview','event')),
  value text NOT NULL, UNIQUE (site_id, kind, value)
);
ALTER TABLE sites
  ADD COLUMN IF NOT EXISTS bot_key_hash text,
  ADD COLUMN IF NOT EXISTS bot_connected_at timestamptz;
CREATE INDEX IF NOT EXISTS sites_bot_key ON sites(bot_key_hash) WHERE bot_key_hash IS NOT NULL;

ALTER TABLE sites ADD COLUMN IF NOT EXISTS options jsonb NOT NULL DEFAULT '{}';
ALTER TABLE goals ADD COLUMN IF NOT EXISTS props jsonb NOT NULL DEFAULT '{}';
ALTER TABLE goals DROP CONSTRAINT IF EXISTS goals_site_id_kind_value_key;
CREATE UNIQUE INDEX IF NOT EXISTS goal_definition ON goals(site_id,kind,value,props);

CREATE TABLE IF NOT EXISTS segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  label text NOT NULL, conditions jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS segments_site ON segments(site_id);
CREATE TABLE IF NOT EXISTS funnels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  label text NOT NULL, steps jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS funnels_site ON funnels(site_id);
CREATE TABLE IF NOT EXISTS ignored_visits (
  site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  visitor_key text NOT NULL, until_at timestamptz NOT NULL,
  PRIMARY KEY(site_id,visitor_key)
);
CREATE INDEX IF NOT EXISTS ignored_expiry ON ignored_visits(until_at);
CREATE TABLE IF NOT EXISTS quality_alerts (
  site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  kind text NOT NULL, active boolean NOT NULL DEFAULT false, message text,
  sent_at timestamptz, dismissed boolean NOT NULL DEFAULT false,
  PRIMARY KEY(site_id,kind)
);

CREATE TABLE IF NOT EXISTS collection_counts (
  site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  minute timestamptz NOT NULL,
  endpoint text NOT NULL,
  status int NOT NULL,
  requests int NOT NULL,
  excluded int NOT NULL,
  PRIMARY KEY(site_id, minute, endpoint, status)
);

-- One-time conversion of pre-release flat settings.
UPDATE sites SET options = jsonb_build_object(
  'site', (SELECT coalesce(jsonb_object_agg(key,value),'{}') FROM jsonb_each(options)
    WHERE key IN ('hosts','paths','sources','ipHashes')),
  'analytics', (SELECT coalesce(jsonb_object_agg(key,value),'{}') FROM jsonb_each(options)
    WHERE key IN ('queryKeys','keys','retention','first','outbound','download','form','errors','performance')),
  'alerts', (SELECT coalesce(jsonb_object_agg(key,value),'{}') FROM jsonb_each(options)
    WHERE key IN ('suspicious','bots','suspiciousPct','botCount','minimum','cooldown')),
  'replay','{}'::jsonb
) WHERE options <> '{}' AND NOT options ?| array['site','analytics','alerts','replay'];

-- Keep performance analysis enabled if either legacy switch was on.
UPDATE sites SET options = jsonb_set(
  options #- '{analytics,errors}',
  '{analytics,performance}',
  to_jsonb((options->'analytics') @> '{"performance":true}'::jsonb
        OR (options->'analytics') @> '{"errors":true}'::jsonb)
) WHERE (options->'analytics') ? 'errors';

CREATE TABLE IF NOT EXISTS deleted_replays (
  site_id uuid REFERENCES sites(id) ON DELETE CASCADE,
  visit_id uuid NOT NULL,
  deleted_at timestamptz DEFAULT now(),
  PRIMARY KEY(site_id, visit_id)
);
CREATE INDEX IF NOT EXISTS deleted_replays_deleted_at ON deleted_replays(deleted_at);

CREATE TABLE IF NOT EXISTS stats_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  name text NOT NULL, digest text NOT NULL UNIQUE,
  expires_at timestamptz, last_used_at timestamptz
);
ALTER TABLE stats_tokens ALTER COLUMN site_id DROP NOT NULL;
ALTER TABLE stats_tokens ADD COLUMN IF NOT EXISTS scope text NOT NULL DEFAULT 'site';
DO $migration$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'stats_tokens'::regclass AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%scope%'
  LOOP
    EXECUTE format('ALTER TABLE stats_tokens DROP CONSTRAINT %I', c);
  END LOOP;
  ALTER TABLE stats_tokens ADD CONSTRAINT stats_tokens_scope_check
    CHECK ((scope IN ('site', 'annotations') AND site_id IS NOT NULL)
        OR (scope IN ('read', 'manage') AND site_id IS NULL));
END $migration$;
CREATE INDEX IF NOT EXISTS stats_tokens_site ON stats_tokens(site_id);
CREATE TABLE IF NOT EXISTS integration_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL,
  name text NOT NULL, token text NOT NULL, resources jsonb NOT NULL,
  synced_at timestamptz NOT NULL DEFAULT now(), error text,
  UNIQUE (provider, name)
);
ALTER TABLE integration_accounts DROP CONSTRAINT IF EXISTS integration_accounts_provider_check;
ALTER TABLE integration_accounts ADD CONSTRAINT integration_accounts_provider_check
  CHECK (provider IN ('cloudflare','google','adsense'));

CREATE TABLE IF NOT EXISTS integration_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('cloudflare','google','adsense')),
  resource text,
  account_id uuid REFERENCES integration_accounts,
  token text,
  config jsonb NOT NULL DEFAULT '{}',
  UNIQUE (site_id,provider),
  CHECK ((account_id IS NULL) <> (token IS NULL)),
  CHECK (resource IS NOT NULL OR provider='google')
);

-- Existing single-site tokens keep their original encryption context.
-- Preserve the GSC archive and its cascade on disconnect, without creating it on new installs.
DO $migration$
BEGIN
  IF to_regclass('search_connections') IS NOT NULL THEN
    ALTER TABLE search_connections ADD COLUMN IF NOT EXISTS account_id uuid;
    INSERT INTO integration_connections(id,site_id,provider,resource,account_id,token,config)
      SELECT id,site_id,'google',property,account_id,token,jsonb_build_object('properties',properties)
      FROM search_connections;
    IF to_regclass('search_metrics') IS NOT NULL THEN
      ALTER TABLE search_metrics DROP CONSTRAINT search_metrics_connection_id_fkey,
        ADD FOREIGN KEY (connection_id) REFERENCES integration_connections(id) ON DELETE CASCADE;
    END IF;
    DROP TABLE search_connections;
  END IF;
  IF to_regclass('cloudflare_connections') IS NOT NULL THEN
    ALTER TABLE cloudflare_connections ADD COLUMN IF NOT EXISTS account_id uuid;
    INSERT INTO integration_connections(site_id,provider,resource,account_id,token)
      SELECT site_id,'cloudflare',zone,account_id,token FROM cloudflare_connections;
    DROP TABLE cloudflare_connections;
  END IF;
END $migration$;

CREATE TABLE IF NOT EXISTS report_shares (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  label text NOT NULL, reports text[] NOT NULL,
  conditions jsonb NOT NULL, password_hash text,
  expires_at timestamptz, created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_shares_site ON report_shares(site_id);

CREATE TABLE IF NOT EXISTS error_issue_states (
  site_id uuid REFERENCES sites ON DELETE CASCADE,
  issue_key text NOT NULL,
  status text NOT NULL CHECK (status IN ('resolved', 'ignored')),
  last_ms bigint NOT NULL,
  PRIMARY KEY (site_id, issue_key)
);

CREATE TABLE IF NOT EXISTS annotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES sites ON DELETE CASCADE,
  at timestamptz NOT NULL,
  category text NOT NULL DEFAULT 'release'
    CHECK (category IN ('release', 'experiment', 'marketing', 'seo', 'incident', 'other')),
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  app_version text NOT NULL DEFAULT '',
  commit_sha text NOT NULL DEFAULT '',
  environment text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS annotations_site_at ON annotations(site_id, at DESC);
