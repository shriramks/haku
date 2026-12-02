// Runs the real Supabase server client against cookies a caller could hand-write, with a throwaway ES256 key
// standing in for the project's. Only a token that key signed may name a user.
import { describe, it, expect, beforeAll, vi } from 'vitest'
import { createServerClient } from '@supabase/ssr'
import { verifiedUserId } from '../verified-user'

const SIGNED_IN = '11111111-1111-4111-8111-111111111111'
const CLAIMED = '22222222-2222-4222-8222-222222222222'
const KID = 'test-key'
const ES256 = { name: 'ECDSA', namedCurve: 'P-256' } as const

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const inAnHour = () => Math.floor(Date.now() / 1000) + 3600

let projectKey: CryptoKeyPair
let otherKey: CryptoKeyPair
let publicJwk: JsonWebKey

beforeAll(async () => {
  projectKey = await crypto.subtle.generateKey(ES256, true, ['sign', 'verify'])
  otherKey = await crypto.subtle.generateKey(ES256, true, ['sign', 'verify'])
  publicJwk = await crypto.subtle.exportKey('jwk', projectKey.publicKey)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

async function token(sub: string, key: CryptoKeyPair, exp = inAnHour()) {
  const body = `${b64({ alg: 'ES256', kid: KID, typ: 'JWT' })}.${b64({ sub, exp })}`
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, new TextEncoder().encode(body))
  return `${body}.${Buffer.from(signature).toString('base64url')}`
}

/** A server client whose only cookie is a session holding `accessToken` and claiming to be `cookieUser`. */
function clientWith(accessToken: string | null, cookieUser = CLAIMED) {
  const session = { access_token: accessToken, refresh_token: 'r', token_type: 'bearer', expires_at: inAnHour(), user: { id: cookieUser } }
  const cookie = { name: 'sb-test-auth-token', value: `base64-${b64(session)}` }
  return createServerClient('http://test.invalid', 'test-key', {
    cookies: { getAll: () => (accessToken === null ? [] : [cookie]), setAll() {} },
    global: {
      // The auth server: publishes the project's public key, and rejects any token it is asked to check.
      fetch: async (input: RequestInfo | URL) => String(input).endsWith('/.well-known/jwks.json')
        ? Response.json({ keys: [{ ...publicJwk, kid: KID, alg: 'ES256', key_ops: ['verify'] }] })
        : Response.json({ msg: 'invalid token' }, { status: 401 }),
    },
  }).auth
}

describe('verifiedUserId', () => {
  it('returns the id inside a token the project signed, ignoring the user written in the cookie', async () => {
    expect(await verifiedUserId(clientWith(await token(SIGNED_IN, projectKey)))).toBe(SIGNED_IN)
  })

  it('rejects a cookie whose access token is not a token at all', async () => {
    expect(await verifiedUserId(clientWith('not-a-jwt'))).toBeNull()
  })

  it('rejects a token signed with another key', async () => {
    expect(await verifiedUserId(clientWith(await token(CLAIMED, otherKey)))).toBeNull()
  })

  it('rejects a token altered after signing', async () => {
    const [header, , signature] = (await token(SIGNED_IN, projectKey)).split('.')
    expect(await verifiedUserId(clientWith(`${header}.${b64({ sub: CLAIMED, exp: inAnHour() })}.${signature}`))).toBeNull()
  })

  it('rejects an unsigned token', async () => {
    expect(await verifiedUserId(clientWith(`${b64({ alg: 'none' })}.${b64({ sub: CLAIMED, exp: inAnHour() })}.eA`))).toBeNull()
  })

  it('rejects an expired token', async () => {
    expect(await verifiedUserId(clientWith(await token(SIGNED_IN, projectKey, 1)))).toBeNull()
  })

  it('is null without a session cookie', async () => {
    expect(await verifiedUserId(clientWith(null))).toBeNull()
  })
})
