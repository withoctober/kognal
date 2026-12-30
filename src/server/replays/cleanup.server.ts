import { Temporal } from '@js-temporal/polyfill'
import { sql } from '../../../scripts/database.mjs'
import { execute, query } from '../../../scripts/clickhouse.mjs'
import { optionsSchema } from '../../lib/collection'
import { blobs, root } from './blob.server'
import { readdir } from 'node:fs/promises'
import { z } from 'zod'
import { logError } from '../logger.server'

export async function pruneSite(site: string, zone: string, days: number) {
  const day = Temporal.Now.plainDateISO(zone)
    .subtract({ days: days - 1 })
    .toString()
  await blobs.pruneSiteBefore(site, day)
  const where = 'site_id={site:UUID} AND event_date<=toDate({day:Date}) AND local_date<{day:Date}'
  const params = { site, day }
  if (
    (
      await query(
        'SELECT 1 FROM replay_chunks WHERE ' + where + ' LIMIT 1',
        params,
      )
    ).length
  )
    await execute(
      'ALTER TABLE replay_chunks DELETE WHERE ' +
        where +
        ' SETTINGS mutations_sync=1',
      params,
    )
}
export async function cleanup() {
  const sites = await sql`SELECT id,timezone,options FROM sites`
  for (const s of sites)
    await pruneSite(
      s.id,
      s.timezone,
      optionsSchema.parse(s.options).replay.retentionDays,
    )
  const folders = await readdir(root).catch((e) => {
    if (e.code === 'ENOENT') return []
    throw e
  })
  for (const id of folders) {
    if (!z.uuid().safeParse(id).success || sites.some((s) => s.id === id))
      continue
    if ((await sql`SELECT id FROM sites WHERE id=${id}`).length) continue
    await execute(
      'ALTER TABLE replay_chunks DELETE WHERE site_id={site:UUID} SETTINGS mutations_sync=1',
      { site: id },
    )
    await blobs.deleteSite(id)
  }
  await sql`DELETE FROM deleted_replays WHERE deleted_at<now()-interval '1 day'`
}
export default function schedule() {
  const run = () =>
    cleanup().catch((error) => logError('replay.cleanup_failed', error))
  void run()
  setInterval(run, 86400000).unref()
}
