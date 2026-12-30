import { randomBytes, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
const derive = promisify(scrypt)

export async function hashPassword(
  password,
  salt = randomBytes(16).toString('hex'),
) {
  const key = await derive(password, salt, 64)
  return salt + ':' + key.toString('hex')
}
