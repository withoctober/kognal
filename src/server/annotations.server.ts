import { z } from 'zod'
import { sql } from '../../scripts/database.mjs'
import { annotationCategories, type annotationPatch, type annotationSchema } from '../lib/management'

export type AnnotationRecord = {
  id: string
  at: string
  category: (typeof annotationCategories)[number]
  title: string
  description: string
  appVersion: string
  commitSha: string
  environment: string
  createdAt: string
}

type AnnotationRow = {
  id: string
  at: Date | string
  category: (typeof annotationCategories)[number]
  title: string
  description: string
  app_version: string
  commit_sha: string
  environment: string
  created_at: Date | string
}

const filterSchema = z.object({
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  category: z.enum(annotationCategories).optional(),
  appVersion: z.string().trim().min(1).max(64).optional(),
  environment: z.string().trim().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
})

function formatRow(row: AnnotationRow): AnnotationRecord {
  return {
    id: row.id,
    at: new Date(row.at).toISOString(),
    category: row.category,
    title: row.title,
    description: row.description,
    appVersion: row.app_version,
    commitSha: row.commit_sha,
    environment: row.environment,
    createdAt: new Date(row.created_at).toISOString(),
  }
}

export async function listAnnotations(
  siteId: string,
  input: Record<string, unknown> = {},
): Promise<AnnotationRecord[]> {
  const filters = filterSchema.parse(input)
  const limit = filters.limit ?? 100
  const rows = await sql<AnnotationRow[]>`
    SELECT id, at, category, title, description, app_version, commit_sha, environment, created_at
    FROM annotations
    WHERE site_id = ${siteId}
      ${filters.from ? sql`AND at >= ${filters.from}::timestamptz` : sql``}
      ${filters.to ? sql`AND at < ${filters.to}::timestamptz` : sql``}
      ${filters.category ? sql`AND category = ${filters.category}` : sql``}
      ${filters.appVersion ? sql`AND app_version = ${filters.appVersion}` : sql``}
      ${filters.environment ? sql`AND environment = ${filters.environment}` : sql``}
    ORDER BY at DESC, created_at DESC
    LIMIT ${limit}
  `
  return rows.map(formatRow)
}

export async function annotationsForVersions(
  siteId: string,
  versions: string[],
  environment?: string,
): Promise<AnnotationRecord[]> {
  if (!versions.length) return []
  const rows = await sql<AnnotationRow[]>`
    SELECT id, at, category, title, description, app_version, commit_sha, environment, created_at
    FROM annotations
    WHERE site_id = ${siteId} AND app_version = ANY(${versions})
      ${environment ? sql`AND environment = ${environment}` : sql``}
    ORDER BY at DESC, created_at DESC
    LIMIT 100
  `
  return rows.map(formatRow)
}

export async function updateAnnotation(
  siteId: string,
  data: z.infer<typeof annotationPatch>,
  id: string,
): Promise<AnnotationRecord | undefined> {
  const [row] = await sql<AnnotationRow[]>`
    UPDATE annotations
    SET at = COALESCE(${data.at ?? null}::timestamptz, at),
        category = COALESCE(${data.category ?? null}, category),
        title = COALESCE(${data.title ?? null}, title),
        description = COALESCE(${data.description ?? null}, description),
        app_version = COALESCE(${data.appVersion ?? null}, app_version),
        commit_sha = COALESCE(${data.commitSha ?? null}, commit_sha),
        environment = COALESCE(${data.environment ?? null}, environment)
    WHERE site_id = ${siteId} AND id = ${id}
    RETURNING id, at, category, title, description, app_version, commit_sha, environment, created_at
  `
  return row ? formatRow(row) : undefined
}

export async function createAnnotation(
  siteId: string,
  data: z.infer<typeof annotationSchema>,
): Promise<AnnotationRecord> {
  const [row] = await sql<AnnotationRow[]>`
    INSERT INTO annotations(site_id, at, category, title, description, app_version, commit_sha, environment)
    VALUES (${siteId}, ${data.at ?? new Date().toISOString()}::timestamptz, ${data.category}, ${data.title}, ${data.description}, ${data.appVersion}, ${data.commitSha}, ${data.environment})
    RETURNING id, at, category, title, description, app_version, commit_sha, environment, created_at
  `
  return formatRow(row)
}

export async function removeAnnotation(
  siteId: string,
  id: string,
): Promise<boolean> {
  const deleted = await sql`
    DELETE FROM annotations WHERE site_id = ${siteId} AND id = ${id} RETURNING id
  `
  return deleted.length > 0
}
