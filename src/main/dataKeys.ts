// Keys for data services (ADR-0039), kept on this PC encrypted by Windows (safeStorage, DPAPI). A key is only handed out
// for the site it was saved for, and never to the page: the renderer holds only its id.
import { app, safeStorage } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

interface Stored {
  host: string
  value: string
}

const file = (): string => path.join(app.getPath('userData'), 'data-keys.json')

function read(): Record<string, Stored> {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8')) as Record<string, Stored>
  } catch {
    return {}
  }
}

function write(all: Record<string, Stored>): void {
  fs.writeFileSync(`${file()}.tmp`, JSON.stringify(all))
  fs.renameSync(`${file()}.tmp`, file())
}

/** The id of the saved key, or null when Windows cannot encrypt it (then it is not kept at all). */
export function saveKey(host: string, key: string): string | null {
  if (!safeStorage.isEncryptionAvailable()) return null
  const all = read()
  const id = randomUUID()
  all[id] = { host, value: safeStorage.encryptString(key).toString('base64') }
  write(all)
  return id
}

export function loadKey(id: string, host: string): string | null {
  const stored = read()[id]
  if (!stored || stored.host !== host) return null
  try {
    return safeStorage.decryptString(Buffer.from(stored.value, 'base64'))
  } catch {
    return null
  }
}

export function forgetKey(id: string): void {
  const all = read()
  if (!all[id]) return
  delete all[id]
  write(all)
}
