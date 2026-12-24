// Generates the VAPID keys and the vault key for payload-less Web Push.
// Run from cloud/: node scripts/vapid.mjs
// Paste the values with `wrangler secret put`, never in source or chat.
import { webcrypto } from 'node:crypto'

const { subtle } = webcrypto
const pair = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const publicKey = new Uint8Array(await subtle.exportKey('raw', pair.publicKey))
const privateJwk = await subtle.exportKey('jwk', pair.privateKey)
const vault = webcrypto.getRandomValues(new Uint8Array(32))

const b64u = (bytes) => Buffer.from(bytes).toString('base64url')

console.log('PUSH_ENABLED=true')
console.log(`PUSH_VAPID_PUBLIC_KEY=${b64u(publicKey)}`)
console.log(`PUSH_VAPID_PRIVATE_JWK=${JSON.stringify(privateJwk)}`)
console.log(`PUSH_VAULT_KEY=${b64u(vault)}`)
console.log('PUSH_SUBJECT=mailto:you@example.com')
