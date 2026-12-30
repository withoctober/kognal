import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline/promises'
import { sql } from './database.mjs'
import { hashPassword } from './password.mjs'

const input = createInterface({ input: process.stdin, output: process.stdout })
try {
  const email = (process.argv[2] || (await input.question('管理员邮箱：')))
    .trim()
    .toLowerCase()
  if (!/^\S+@\S+\.\S+$/.test(email)) throw new Error('请填写有效邮箱')
  const password =
    process.env.ADMIN_PASSWORD || randomBytes(18).toString('base64url')
  if (password.length < 12) throw new Error('密码至少 12 位')
  const hash = await hashPassword(password)
  const result = await sql`INSERT INTO admin(email,password_hash,visitor_secret)
    VALUES (${email},${hash},${randomBytes(32).toString('hex')}) ON CONFLICT DO NOTHING`
  if (!result.count) throw new Error('已有管理员')
  console.log('已创建管理员', email)
  if (!process.env.ADMIN_PASSWORD) console.log('请保存登录密码', password)
} finally {
  input.close()
  await sql.end()
}
