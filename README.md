# Kognal

**Self-hosted, agent-first web analytics powered by ClickHouse and PostgreSQL.**

[English](./README.md) · [简体中文](./README.zh-CN.md) · [Self-Hosting & Operations Guide](./docs/self-hosting.md) · [Architecture](./docs/architecture.md) · [Agent Skill](./skills/kognal/SKILL.md)

Kognal gives product teams a fast, cookie-free analytics dashboard—and gives AI coding agents (Claude Code, Cursor, Codex, etc.) structured production telemetry right from your repository: live tracking diagnostics, agent-readable session timelines, CI release diffs, and read-only ClickHouse SQL.

---

## Why Kognal

- **Agent-First Loop**: Bind a repository once with `.kognal.json` so your AI agent can verify new tracking (`diagnostics`), inspect text-transcript session replays (`sessions timeline`), compare releases across `app_version` (`releases compare`), and query raw ClickHouse SQL safely.
- **Full-Stack Product Analytics**: Real-time traffic, UTM & first/last-touch attribution, 2–8 step conversion funnels, click paths, cohort retention, and full ZIP/CSV exports + password-protected read-only shares.
- **Performance, Errors, Heatmaps & Replays**: Real-user Core Web Vitals (`LCP`, `INP` with element attribution, `CLS`, `FCP`, `TTFB`), grouped browser JS errors, click/scroll heatmaps, and opt-in `rrweb` session replays with sensitive inputs masked by default.
- **AI Traffic & Connected Sources**: Separate human visits from bot noise, track ChatGPT/Perplexity referrals and verified AI crawlers, and natively pull **Google Search Console**, **Cloudflare**, and **Google AdSense** metrics alongside site traffic.
- **Fast & Privacy-Friendly**: ~5 KB gzipped Lite SDK (`tracker.lite.js`), cookie-free by default, offline DB-IP geolocation, English & Simplified Chinese UI, single Docker Compose deployment.

---

## Quick Start (Docker Compose)

Prerequisites: Docker & Docker Compose.

```sh
git clone https://github.com/withoctober/kognal.git
cd kognal
cp .env.example .env

# Generate strong PostgreSQL and ClickHouse passwords
umask 077
sed -i.bak \
  -e "s/POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 32)/" \
  -e "s/CLICKHOUSE_PASSWORD=.*/CLICKHOUSE_PASSWORD=$(openssl rand -hex 32)/" \
  .env && rm -f .env.bak

# Pull prebuilt image (or add --build to build locally) and start
docker compose up -d

# Create the initial administrator account
docker compose exec app node scripts/create-admin.mjs
```

Open `http://127.0.0.1:3000`, sign in with the generated password, add your domain, and paste the tracking snippet into `<head>`:

```html
<script
  defer
  src="https://analytics.example.com/sdk/tracker.lite.js?v=4"
  data-site="your-site-key"
  data-app-version="1.0.0"
  data-environment="production"
></script>
```

> Put Kognal behind an HTTPS reverse proxy in production and set `TRUST_PROXY=1`, `PUBLIC_URL`, and `SUPPORT_EMAIL` in `.env`. See the [Self-Hosting & Operations Guide](./docs/self-hosting.md) for proxy setup, backups, upgrades, Google/Cloudflare OAuth, and enabling read-only SQL.

---

## Connect Your AI Agent (Skill & CLI)

Kognal ships with a zero-dependency Python 3.9+ CLI and Agent Skill in [`skills/kognal`](./skills/kognal/SKILL.md).

```sh
# Install the skill locally for your coding agent
mkdir -p ~/.agents/skills && cp -R skills/kognal ~/.agents/skills/

# Configure your Kognal URL and Bearer token
python3 ~/.agents/skills/kognal/scripts/config.py init
python3 ~/.agents/skills/kognal/scripts/config.py test

# Bind your repository once (.kognal.json)
python3 ~/.agents/skills/kognal/scripts/kognal.py project init \
  --site example.com --environment production

# Verify live tracking, inspect releases, or query ClickHouse
python3 ~/.agents/skills/kognal/scripts/kognal.py diagnostics --event signup_success --minutes 15
python3 ~/.agents/skills/kognal/scripts/kognal.py releases compare --from-version 1.9.0 --to-version 2.0.0
python3 ~/.agents/skills/kognal/scripts/kognal.py stats overview --period 7d --compare previous
```

---

## Tech Stack

- **App & SSR**: TanStack Start, React 19, Vite, Tailwind CSS v4, shadcn/ui
- **Metadata & Auth**: PostgreSQL 16 (`postgres.js`)
- **Analytics Engine**: ClickHouse 26.8 (6 monthly-partitioned wide tables + `page_vitals_latest` view)
- **Browser SDK**: Lightweight Lite (~5 KB gzip) & Full (`web-vitals`, `rrweb`, heatmaps, error capture)

---

## Local Development

Requires Node.js 24+, PostgreSQL 16+, and ClickHouse 26.8+:

```sh
cp .env.example .env
npm ci
npm run migrate
npm run admin
npm run dev
```

Seed a synthetic demo site (with visits and sample session replays):

```sh
node scripts/seed-demo.mjs
```

Run checks and tests:

```sh
npm run check
npm test
npm run build
```

---

## Documentation

- [Self-Hosting, Upgrades & Operations](./docs/self-hosting.md) — Docker Compose, ClickHouse migrations, integrations (Cloudflare / GSC / AdSense), replay storage, and load benchmarking
- [Architecture Overview](./docs/architecture.md) — Data flow, PostgreSQL + ClickHouse split, and reporting model
- [Agent Skill & CLI Reference](./skills/kognal/references/api.md) — Full CLI commands, read-only SQL, diagnostics, and release workflows
- [Contributing](./CONTRIBUTING.md) · [Security Policy](./SECURITY.md)

---

## License & Attribution

Kognal is licensed under the **GNU Affero General Public License v3.0** ([LICENSE](./LICENSE)).

IP geolocation data is provided by [DB-IP](https://db-ip.com) under [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/). See [NOTICE](./NOTICE) for attribution details.
