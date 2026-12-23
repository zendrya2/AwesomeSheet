// Small preferences kept in userData/settings.json. Writing one keeps the others.
import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

const file = (): string => path.join(app.getPath('userData'), 'settings.json')

export function readSettings(): Record<string, unknown> {
  try {
    const value = JSON.parse(fs.readFileSync(file(), 'utf8')) as unknown
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

export function writeSetting(key: string, value: unknown): void {
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true })
    fs.writeFileSync(file(), JSON.stringify({ ...readSettings(), [key]: value }))
  } catch {
    /* a lost preference just means the default next time */
  }
}
