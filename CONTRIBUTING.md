# Contributing to Kognal

Thank you for your interest in contributing to Kognal!

## Local Development

Prerequisites:

- Node.js 24+
- PostgreSQL 16+
- ClickHouse 26.8+

```sh
cp .env.example .env
# Fill in DATABASE_URL and CLICKHOUSE_* values in .env
npm ci
npm run migrate
npm run admin
npm run dev
```

Optional demo dataset (includes synthetic visits and session replays):

```sh
node scripts/seed-demo.mjs
```

## Checks & Tests

Before opening a pull request, please make sure these pass locally:

```sh
npm run check
npm run format:check
npm test
npm run build
```

To run the full PostgreSQL + ClickHouse integration test suite against isolated test databases:

```sh
TEST_ANALYTICS=1 npm test
```

## Pull Request Guidelines

- Keep changes focused and small where possible.
- Update both English (`src/i18n/locales/en/`) and Simplified Chinese (`src/i18n/locales/zh-CN/`) translation files whenever adding or editing user-facing copy. Run `node --test tests/i18n.test.mjs tests/public-pages.test.mjs` to verify key parity.
- Do not commit secrets, `.env` files, personal domains, or production credentials.
- By contributing to Kognal, you agree that your contributions will be licensed under the project's [GNU AGPL-3.0](./LICENSE) license.
