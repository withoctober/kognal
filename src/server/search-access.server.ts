import { sql } from '../../scripts/database.mjs'
import { seal } from './credentials.server'
import { googleAuthorization, MissingLinkedResources } from './google.server'

export async function authorize(siteId: string, host: string, code: string) {
  const auth = await googleAuthorization(code)
  const properties = auth.resources
    .filter((r) => r.host === host)
    .map((r) => r.key)
  if (!properties.length) return false
  const token = seal('gsc:' + siteId, auth.token)
  await sql.begin(async (tx) => {
    const [existing] = await tx`SELECT resource FROM integration_connections
      WHERE site_id=${siteId} AND provider='google' FOR UPDATE`
    if (existing?.resource && !properties.includes(existing.resource))
      throw new MissingLinkedResources('Missing linked property')
    await tx`INSERT INTO integration_connections(site_id,provider,token,config)
      VALUES(${siteId},'google',${token},${tx.json({ properties })})
      ON CONFLICT(site_id,provider) DO UPDATE SET account_id=NULL,token=excluded.token,config=excluded.config`
  })
  return true
}

export async function selectProperty(siteId: string, property: string) {
  await sql.begin(async (tx) => {
    const [c] =
      await tx`SELECT * FROM integration_connections WHERE site_id=${siteId} AND provider='google' FOR UPDATE`
    if (!c?.token || !c.config.properties.includes(property))
      throw Error('无权访问该资源')
    if (c.resource === property) return
    await tx`DELETE FROM integration_connections WHERE id=${c.id}`
    await tx`INSERT INTO integration_connections(site_id,provider,token,config,resource)
      VALUES(${siteId},'google',${c.token},${tx.json(c.config)},${property})`
  })
}
