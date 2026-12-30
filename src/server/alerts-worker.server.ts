import { sql } from '../../scripts/database.mjs'
import { optionsSchema } from '../lib/collection'
import { checkAlerts } from './collection.server'
import { checkAnomalies } from './anomalies.server'
import { logError } from './logger.server'

const INTERVAL_MS = 60000

export async function runQualityAlerts(checkHistory = true) {
  if (checkHistory)
    await sql`DELETE FROM collection_counts WHERE minute < now()-interval '24 hours'`
  const sites = await sql<{ id: string; timezone: string; options: unknown }[]>`
    SELECT id, timezone, options FROM sites
  `
  for (const site of sites) {
    try {
      const options = optionsSchema.parse(site.options)
      const { alerts } = options
      if (alerts.bots || alerts.suspicious) await checkAlerts(site.id, alerts)
      if (checkHistory && alerts.anomalies)
        await checkAnomalies(site.id, site.timezone, options)
    } catch (error) {
      logError('alerts.check_failed', error, { siteId: site.id })
    }
  }
}

export default function schedule() {
  let lastQuarter = -1
  let running = false
  const tick = async () => {
    if (running) return
    running = true
    const quarter = Math.floor(Date.now() / 900000)
    try {
      await runQualityAlerts(quarter !== lastQuarter)
      lastQuarter = quarter
    } catch (error) {
      logError('alerts.worker_failed', error)
    } finally {
      running = false
    }
  }
  void tick()
  setInterval(tick, INTERVAL_MS).unref()
}
