import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

export function keyReady() {
  return /^[a-f0-9]{64}$/i.test(process.env.INTEGRATION_KEY ?? '')
}
function key() {
  if (!keyReady()) throw Error('请配置 INTEGRATION_KEY')
  return Buffer.from(process.env.INTEGRATION_KEY!, 'hex')
}
export function seal(name: string, token: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key(), iv)
  cipher.setAAD(Buffer.from(name))
  const encrypted = Buffer.concat([cipher.update(token), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64')
}
export function unseal(name: string, data: string) {
  const bytes = Buffer.from(data, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', key(), bytes.subarray(0, 12))
  decipher.setAAD(Buffer.from(name))
  decipher.setAuthTag(bytes.subarray(12, 28))
  return Buffer.concat([
    decipher.update(bytes.subarray(28)),
    decipher.final(),
  ]).toString()
}
