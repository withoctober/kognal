import { createFileRoute } from '@tanstack/react-router'
import { query } from '../../scripts/clickhouse.mjs'
import { sql } from '../../scripts/database.mjs'
import { logError } from '../server/logger.server'

const READY_TIMEOUT_MS = 3000

async function check(name: string, fn: () => Promise<unknown>) {
  try {
    await fn()
    return { name, ok: true as const }
  } catch (error) {
    logError('readyz.check_failed', error, { check: name })
    return { name, ok: false as const }
  }
}

export const Route = createFileRoute('/readyz')({
  server: {
    handlers: {
      GET: async () => {
        const results = await Promise.all([
          check('postgres.sites', () => sql`SELECT 1 FROM sites LIMIT 1`),
          ...['pageviews','events','page_engagements','page_signals','replay_chunks','bot_requests'].map(table=>
            check('clickhouse.'+table,()=>query(`SELECT 1 FROM ${table} LIMIT 1`,{},READY_TIMEOUT_MS))),
        ])
        const failed = results.filter((r) => !r.ok).map((r) => r.name)
        if (failed.length) {
          return Response.json(
            { ok: false, failed },
            { status: 503, headers: { 'Cache-Control': 'no-store' } },
          )
        }
        return new Response('ok', {
          headers: { 'Cache-Control': 'no-store' },
        })
      },
    },
  },
})
