import postgres from 'postgres'
import { existsSync } from 'node:fs'

if (existsSync('.env')) process.loadEnvFile()
if (!process.env.DATABASE_URL && !process.env.PGHOST)
  throw new Error('请配置 DATABASE_URL 或 PGHOST')
export const sql = postgres(process.env.DATABASE_URL || '', {
  max: 10,
  idle_timeout: 20,
  onnotice: () => {},
})
