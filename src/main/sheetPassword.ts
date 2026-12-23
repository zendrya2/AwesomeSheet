// Sheet protection passwords as Excel stores them in xlsx (ADR-0040): a salted hash repeated many times
// (ECMA-376 Part 1, 18.2.29). The password itself is never kept. This is how Excel does it: it stops accidental changes,
// it is not encryption.
import crypto from 'node:crypto'

export interface PasswordHash {
  algorithmName: string
  hashValue: string
  saltValue: string
  spinCount: number
}

const ALGORITHMS: Record<string, string> = { 'SHA-512': 'sha512', 'SHA-384': 'sha384', 'SHA-256': 'sha256', 'SHA-1': 'sha1', MD5: 'md5' }

function digest(algorithm: string, password: string, salt: Buffer, spin: number): Buffer {
  let h = crypto.createHash(algorithm).update(Buffer.concat([salt, Buffer.from(password, 'utf16le')])).digest()
  const n = Buffer.alloc(4)
  for (let i = 0; i < spin; i++) {
    n.writeUInt32LE(i)
    h = crypto.createHash(algorithm).update(h).update(n).digest()
  }
  return h
}

export function hashPassword(password: string): PasswordHash {
  const salt = crypto.randomBytes(16)
  return { algorithmName: 'SHA-512', hashValue: digest('sha512', password, salt, 100_000).toString('base64'), saltValue: salt.toString('base64'), spinCount: 100_000 }
}

/** True when the sheet has no password, or `password` is it. */
export function checkPassword(password: string, stored: { hashValue?: unknown; saltValue?: unknown; spinCount?: unknown; algorithmName?: unknown }): boolean {
  if (typeof stored.hashValue !== 'string' || !stored.hashValue) return true
  const algorithm = ALGORITHMS[String(stored.algorithmName).toUpperCase()]
  const spin = Number(stored.spinCount ?? 0)
  if (!algorithm || !Number.isInteger(spin) || spin < 0 || spin > 10_000_000) return false
  const got = digest(algorithm, password, Buffer.from(String(stored.saltValue ?? ''), 'base64'), spin)
  const want = Buffer.from(stored.hashValue, 'base64')
  return got.length === want.length && crypto.timingSafeEqual(got, want)
}
