// Reads a web address for Get data (ADR-0026, ADR-0039) and finds the cloud-synced folders on this PC. The renderer has no
// network access: this is the only place that fetches data, only when the user asks (or has set up a refresh), and nothing
// is sent except the request for the address they typed, with their key when the service needs one. No cookies, no sign-in.
import { net } from 'electron'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import Papa from 'papaparse'
import type { CloudFolder, DataFetchOptions, DataFetchResult, RawTable } from '../shared/api'
import { DATA_LIMITS, SERVICE_HELP, checkAddress, directLink, nextPageUrl, type Cell } from '../shared/webdata'
import { loadKey, saveKey } from './dataKeys'
import { decodeText } from './fileio/csv'
import { readXlsx } from './fileio/xlsx'

const TIMEOUT_MS = 30_000

const httpError = (status: number): string =>
  status === 401 || status === 403 ? `The server refused access (${status}). The link may be private or need signing in.`
    : status === 404 ? 'Nothing was found at that address (404).'
      : status === 429 ? 'Too many requests to that server. Wait a minute and try again.'
        : `The server answered with an error (${status}).`

/** The body, stopping as soon as it grows past the limit. */
async function readBody(res: Response, limit: number): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length') ?? 0)
  const tooBig = `The data is larger than ${DATA_LIMITS.maxBytes / 1048576} MB, which is more than Get data reads.`
  if (declared > limit) throw new Error(tooBig)
  const reader = res.body?.getReader()
  if (!reader) return Buffer.from(await res.arrayBuffer())
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks)
    total += value.byteLength
    if (total > limit) { void reader.cancel(); throw new Error(tooBig) }
    chunks.push(value)
  }
}

/** Every sheet of a workbook as values and the column formats of its first data rows. */
async function workbookTables(buf: Buffer): Promise<RawTable[]> {
  const model = await readXlsx(buf, 'download')
  return model.sheets.map((s) => {
    const rows: Cell[][] = []
    const rowCount = Math.min(s.rowCount, DATA_LIMITS.maxRows + 1)
    const colCount = Math.min(s.colCount, DATA_LIMITS.maxCols)
    const formats: (string | null)[] = Array.from({ length: colCount }, () => null)
    for (let r = 0; r < rowCount; r++) {
      rows.push(Array.from({ length: colCount }, (_, c) => {
        const cell = s.cells[r]?.[c]
        if (r > 0 && formats[c] === null && typeof cell?.v === 'number' && cell.s?.fmt) formats[c] = cell.s.fmt
        return cell?.v ?? null
      }))
    }
    return { name: s.name, rows, formats }
  }).filter((t) => t.rows.some((r) => r.some((v) => v !== null && v !== '')))
}

const KEY_SITE_NAME = /^(?:localhost|127\.0\.0\.1|\[::1\])$/
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/
const PARAM_NAME = /^[A-Za-z0-9_.-]{1,64}$/
/** Reading many pages stops after this long, keeping what has arrived. */
const ALL_PAGES_MS = 3 * 60_000

const withParam = (address: string, name: string, value: string): string => {
  const u = new URL(address)
  u.searchParams.set(name, value)
  return u.toString()
}

function friendly(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e)
  if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) return 'The server did not answer within 30 seconds.'
  if (/redirect/i.test(message)) return 'That address sends you somewhere else, so the key was not passed on. Use the final address.'
  if (/ENOTFOUND|NAME_NOT_RESOLVED|EAI_AGAIN/.test(message)) return 'That server could not be found. Check the address and your internet connection.'
  if (/ECONNREFUSED|CONNECTION_REFUSED|INTERNET_DISCONNECTED|ECONNRESET/.test(message)) return 'The server could not be reached. Check your internet connection.'
  if (/larger than/.test(message)) return message
  return `Could not read the data: ${message}`
}

const csvRows = (text: string): Cell[][] => Papa.parse<string[]>(text, { delimiter: '', delimitersToGuess: [',', ';', '\t', '|'], skipEmptyLines: true }).data

function parseJson(text: string): { ok: true; json: unknown } | { ok: false } {
  try {
    return { ok: true, json: JSON.parse(text) as unknown }
  } catch {
    // one JSON value per line (NDJSON)
    try {
      return { ok: true, json: text.split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as unknown) }
    } catch {
      return { ok: false }
    }
  }
}

export async function fetchData(address: string, options: DataFetchOptions = {}): Promise<DataFetchResult> {
  const checked = checkAddress(address)
  if (!checked.ok) return { ok: false, error: checked.error }
  const { url, service } = directLink(checked.url)
  const headers: Record<string, string> = { accept: 'application/json, text/csv;q=0.9, */*;q=0.5' }
  const site = new URL(url)
  let key: string | null = null
  const auth = options.auth
  if (auth) {
    if (site.protocol !== 'https:' && !KEY_SITE_NAME.test(site.hostname)) return { ok: false, error: 'A key is only sent over https, so that nobody on the way can read it.' }
    key = options.key?.trim() || (options.keyId ? loadKey(options.keyId, site.host) : null)
    if (!key) return { ok: false, error: options.keyId ? 'The key kept for this site is not available any more. Type it again in Get data.' : 'Type the key.' }
    if (/[\r\n]/.test(key)) return { ok: false, error: 'The key cannot contain line breaks.' }
    if (auth.kind === 'bearer') headers.authorization = `Bearer ${key}`
    else if (auth.kind === 'header') {
      if (!HEADER_NAME.test(auth.name ?? '') || /^(?:host|cookie|content-length|connection)$/i.test(auth.name!)) return { ok: false, error: 'Type the name of the header the service asks for, such as X-API-Key.' }
      headers[auth.name!] = key
    } else if (!PARAM_NAME.test(auth.name ?? '')) return { ok: false, error: 'Type the name of the key in the address, such as api_key.' }
  }
  // a key is never carried over a redirect to another address
  const request = (target: string): Promise<Response> => net.fetch(auth?.kind === 'query' ? withParam(target, auth.name!, key!) : target, {
    signal: AbortSignal.timeout(TIMEOUT_MS), redirect: key ? 'error' : 'follow', credentials: 'omit', headers,
  })

  const maxPages = Math.min(Math.max(1, Math.floor(options.pages ?? 1)), DATA_LIMITS.maxPages)
  const started = Date.now()
  const seen = new Set<string>()
  const jsonPages: unknown[] = []
  let table: RawTable | null = null
  let bytes = 0
  let pageCount = 0
  let more = false
  let stopped: string | undefined
  let current = url
  try {
    for (;;) {
      seen.add(current)
      let res: Response
      let buf: Buffer
      try {
        res = await request(current)
        if (!res.ok) {
          if (pageCount === 0) return { ok: false, error: httpError(res.status) }
          stopped = res.status === 429 ? `The server asked to slow down after ${pageCount} pages.` : `Page ${pageCount + 1} answered with an error (${res.status}).`
          more = true
          break
        }
        buf = await readBody(res, DATA_LIMITS.maxBytes - bytes)
      } catch (e) {
        if (pageCount === 0) throw e
        stopped = `Stopped after ${pageCount} pages: ${friendly(e)}`
        more = true
        break
      }
      bytes += buf.length
      if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) {
        if (pageCount > 0) break
        const tables = await workbookTables(buf)
        return tables.length ? { ok: true, url, bytes, kind: 'tables', tables, pageCount: 1 } : { ok: false, error: 'That workbook holds no data.' }
      }
      const text = decodeText(buf).trim()
      let link = res.headers.get('link')
      let json: unknown = null
      if (text === '') {
        if (pageCount === 0) return { ok: false, error: 'The address answered with nothing.' }
        break
      }
      if (text.startsWith('<')) {
        if (pageCount > 0) { stopped = `Page ${pageCount + 1} was a web page, not data.`; more = true; break }
        return { ok: false, error: service ? SERVICE_HELP[service] : 'That address returns a web page, not data. Look for a link to a CSV, JSON or Excel file.' }
      }
      if (text.startsWith('{') || text.startsWith('[')) {
        const parsed = parseJson(text)
        if (!parsed.ok || table) return { ok: false, error: 'The address answered with text that looks like JSON but cannot be read.' }
        json = parsed.json
        jsonPages.push(json)
      } else {
        if (jsonPages.length) { stopped = `Page ${pageCount + 1} was not JSON.`; more = true; break }
        const rows = csvRows(text)
        // the heading line comes with every page
        if (!table) table = { name: '', rows }
        else table.rows.push(...(JSON.stringify(rows[0]) === JSON.stringify(table.rows[0]) ? rows.slice(1) : rows))
        if (table.rows.length > DATA_LIMITS.maxRows + 1) { table.rows.length = DATA_LIMITS.maxRows + 1; pageCount++; stopped = 'Stopped at the row limit.'; more = true; break }
      }
      pageCount++
      const next = nextPageUrl(current, json, link)
      link = null
      if (!next || seen.has(next)) break
      if (pageCount >= maxPages) { more = true; break }
      if (Date.now() - started > ALL_PAGES_MS) { stopped = `Stopped after ${pageCount} pages: reading was taking too long.`; more = true; break }
      current = next
    }
  } catch (e) {
    return { ok: false, error: friendly(e) }
  }
  const meta = { ok: true as const, url, bytes, pageCount, ...(more ? { more } : {}), ...(stopped ? { stopped } : {}) }
  if (table) return { ...meta, kind: 'tables', tables: [table] }
  return { ...meta, kind: 'json', json: jsonPages[0], ...(jsonPages.length > 1 ? { pages: jsonPages } : {}) }
}

/** Keeps a key for the site of `address`, so a refresh can use it; null when that cannot be done safely. */
export function keepKey(address: string, key: string): string | null {
  const checked = checkAddress(address)
  return checked.ok && key.trim() ? saveKey(new URL(directLink(checked.url).url).host, key.trim()) : null
}

/** A disconnected network drive can take many seconds to answer, so each look gets one second. */
const isFolder = (p: string): Promise<boolean> => Promise.race([
  fs.stat(p).then((s) => s.isDirectory(), () => false),
  new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1000).unref()),
])

let found: Promise<CloudFolder[]> | null = null

/**
 * OneDrive and Google Drive for desktop keep files on this PC; File > Open works with them without any sign-in.
 * Looked up once per run (the app asks at start so the answer is ready when Get data opens).
 */
export function cloudFolders(): Promise<CloudFolder[]> {
  found ??= findCloudFolders()
  return found
}

async function findCloudFolders(): Promise<CloudFolder[]> {
  const candidates: CloudFolder[] = []
  for (const key of ['OneDriveConsumer', 'OneDriveCommercial', 'OneDrive']) {
    const p = process.env[key]
    if (p) candidates.push({ id: 'onedrive', label: key === 'OneDriveCommercial' ? 'OneDrive (work)' : 'OneDrive', path: p })
  }
  // Google Drive for desktop mounts a drive letter with "My Drive" in it
  for (const letter of 'DEFGHIJKLMNOPQRSTUVWXYZ') candidates.push({ id: 'googledrive', label: 'Google Drive', path: `${letter}:\\My Drive` })
  for (const name of ['Google Drive', 'My Drive']) candidates.push({ id: 'googledrive', label: 'Google Drive', path: path.join(os.homedir(), name) })
  const present = await Promise.all(candidates.map(async (c) => ((await isFolder(c.path)) ? c : null)))
  const seen = new Set<string>()
  return present.filter((c): c is CloudFolder => {
    if (!c) return false
    const key = c.path.toLowerCase()
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
