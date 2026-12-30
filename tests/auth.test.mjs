import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { registerHooks } from 'node:module'
import { hashPassword } from '../scripts/password.mjs'

test('password hashing uses per-hash random salt and timing-safe verification', async () => {
  const hash1 = await hashPassword('correct-horse-battery-staple')
  const hash2 = await hashPassword('correct-horse-battery-staple')
  assert.notEqual(hash1, hash2)
  const [salt, digest] = hash1.split(':')
  assert.equal(salt.length, 32)
  assert.equal(digest.length, 128)

  const verified = await hashPassword('correct-horse-battery-staple', salt)
  assert.equal(
    timingSafeEqual(Buffer.from(hash1), Buffer.from(verified)),
    true,
  )
  const wrong = await hashPassword('wrong-password', salt)
  assert.equal(timingSafeEqual(Buffer.from(hash1), Buffer.from(wrong)), false)
})

test('credentials seal/unseal enforces per-site AAD and replay grants reject tampering', async (t) => {
  const hooks = registerHooks({
    resolve(name, ctx, next) {
      if (
        name.startsWith('.') &&
        !/\.(mjs|ts|js)$/.test(name) &&
        ctx.parentURL.includes('/src/')
      )
        return next(name + '.ts', ctx)
      return next(name, ctx)
    },
  })
  t.after(() => hooks.deregister())
  process.env.INTEGRATION_KEY = randomBytes(32).toString('hex')

  const { seal, unseal } = await import('../src/server/credentials.server.ts')
  const { issueGrant, verifyGrant } = await import(
    '../src/server/replays/grant.server.ts'
  )

  const siteA = randomUUID()
  const siteB = randomUUID()
  const ciphertext = seal('cf:' + siteA, 'secret-token-123')
  assert.notEqual(ciphertext, 'secret-token-123')
  assert.equal(unseal('cf:' + siteA, ciphertext), 'secret-token-123')
  // Different site AAD must fail GCM authentication.
  assert.throws(() => unseal('cf:' + siteB, ciphertext))

  const secret = randomBytes(32).toString('hex')
  const pageId = randomUUID()
  const visitId = '00000000-0000-4000-8000-000000000001'
  const ticket = issueGrant(
    secret,
    siteA,
    'app.test',
    '/pricing',
    pageId,
    { id: visitId, started: Date.now() },
    {
      enabled: true,
      sampleRate: 1,
      retentionDays: 14,
      maxDurationMin: 30,
      maskAllInputs: true,
      maskAllText: false,
      blockSelector: '.kognal-block',
      excludePaths: [],
    },
  )
  assert.ok(ticket)
  assert.equal(
    verifyGrant(secret, siteA, 'app.test', '/pricing', pageId, ticket.grant),
    visitId,
  )
  // Tampered path or site must be rejected.
  assert.equal(
    verifyGrant(secret, siteA, 'app.test', '/other', pageId, ticket.grant),
    undefined,
  )
  assert.equal(
    verifyGrant(secret, siteB, 'app.test', '/pricing', pageId, ticket.grant),
    undefined,
  )
})
