import { randomUUID } from 'node:crypto'
import {
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
  readdir,
} from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'

export interface ReplayBlobStore {
  put(key: string, data: Buffer): Promise<void>
  get(key: string): Promise<Buffer | null>
  deleteKeys(keys: string[]): Promise<void>
  deleteSite(site: string): Promise<void>
  pruneSiteBefore(site: string, day: string): Promise<void>
}

export const root =
  process.env.REPLAY_DATA_DIR ||
  (process.env.NODE_ENV === 'production'
    ? '/var/lib/kognal/replays'
    : '.replays')

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

export function safeBlobPath(baseDir: string, ...segments: string[]) {
  const base = resolve(baseDir)
  const target = resolve(base, ...segments)
  if (target !== base && !target.startsWith(base + sep))
    throw Error('非法的回放存储路径')
  if (target === base) throw Error('回放存储路径不能为空')
  return target
}

class LocalReplayBlobStore implements ReplayBlobStore {
  async put(key: string, data: Buffer) {
    const path = safeBlobPath(root, key)
    await mkdir(dirname(path), { recursive: true })
    const tmp = path + '.' + randomUUID() + '.tmp'
    await writeFile(tmp, data)
    await rename(tmp, path)
  }
  async get(key: string) {
    try {
      return await readFile(safeBlobPath(root, key))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw e
    }
  }
  async deleteKeys(keys: string[]) {
    for (const key of keys)
      await rm(safeBlobPath(root, key), { force: true })
  }
  async deleteSite(site: string) {
    await rm(safeBlobPath(root, site), { recursive: true, force: true })
  }
  async pruneSiteBefore(site: string, day: string) {
    if (!ISO_DATE.test(day)) throw Error('非法日期格式')
    const path = safeBlobPath(root, site)
    for (const date of await readdir(path).catch((e) => {
      if (e.code === 'ENOENT') return []
      throw e
    })) {
      if (ISO_DATE.test(date) && date < day)
        await rm(safeBlobPath(root, site, date), {
          recursive: true,
          force: true,
        })
    }
  }
}

export const blobs: ReplayBlobStore = new LocalReplayBlobStore()
