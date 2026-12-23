// Get data (ADR-0026): turn what a web address returns into a table, turn share links into download links, and list a few
// free open-data sources. Pure code (no DOM, no Univer, no Node), so the main process, the renderer and the tests share it.
import { inferColumn, inferTyped } from './infer.ts'

export type Cell = string | number | boolean | null

export interface DataTable {
  headers: string[]
  rows: Cell[][]
  /** Number format per column (null = General). */
  formats: (string | null)[]
  /** Rows and columns left out because of the limits. */
  dropped?: { rows: number; cols: number }
}

export const DATA_LIMITS = { maxRows: 200_000, maxCols: 200, maxCells: 5_000_000, maxBytes: 50 * 1024 * 1024, maxText: 32_000, maxPages: 100 } as const

// ---------------------------------------------------------------------------------------------------------
// typing

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/
const ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/

/** A date-time as an Excel serial (the clock time as written; no time-zone conversion), or null. */
function isoDateTime(s: string): number | null {
  const m = ISO_TIME.exec(s)
  if (!m) return null
  const [, y, mo, d, h, mi, sec] = m
  const day = inferTyped(`${y}-${mo}-${d}`)
  if (typeof day.v !== 'number' || Number(h) > 23 || Number(mi) > 59 || Number(sec ?? 0) > 59) return null
  return day.v + (Number(h) * 3600 + Number(mi) * 60 + Number(sec ?? 0)) / 86400
}

/**
 * Converts a column of text to numbers, dates, percentages or currency only when every non-empty value in it is one of
 * those; otherwise it stays text (an ID such as "007" or a mixed column is never half-converted). Real numbers and
 * booleans from JSON are kept as they are.
 */
function typeColumn(values: Cell[]): { values: Cell[]; fmt: string | null } {
  const texts = values.filter((v): v is string => typeof v === 'string' && v.trim() !== '')
  if (texts.length === 0) return { values, fmt: null }
  if (values.some((v) => typeof v === 'number' || typeof v === 'boolean')) return { values, fmt: null }
  if (texts.every((s) => ISO_DATE.test(s.trim()) || isoDateTime(s.trim()) !== null)) {
    const timed = texts.some((s) => !ISO_DATE.test(s.trim()))
    const conv = values.map((v) => {
      if (typeof v !== 'string' || v.trim() === '') return v
      const s = v.trim()
      return ISO_DATE.test(s) ? (inferTyped(s).v as number) : (isoDateTime(s) as number)
    })
    if (conv.every((v) => v === null || v === '' || typeof v === 'number')) return { values: conv, fmt: timed ? 'yyyy-mm-dd hh:mm' : 'yyyy-mm-dd' }
  }
  // the whole column at once, as for a file: it says whether 3/4/2026 is March or April (ADR-0029)
  // what web services send is written the English way, whatever the region of this PC
  const typed = inferColumn(texts.map((s) => s.trim()), { decimal: '.' })
  if (!typed.every((t) => typeof t.v === 'number')) return { values, fmt: null }
  const fmt = typed.find((t) => t.fmt)?.fmt ?? null
  let next = 0
  return { values: values.map((v) => (typeof v === 'string' && v.trim() !== '' ? typed[next++].v as Cell : v)), fmt }
}

/** Headers made unique and never empty: "name", "name (2)", "Column 3". */
function uniqueHeaders(raw: string[]): string[] {
  const seen = new Map<string, number>()
  return raw.map((h, i) => {
    const base = String(h ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) || `Column ${i + 1}`
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1
    seen.set(base.toLowerCase(), n)
    return n === 1 ? base : `${base} (${n})`
  })
}

/** A table before the limits and typing: headings and rows as they arrived. */
export interface RawRows {
  headers: string[]
  rows: Cell[][]
}

/** Applies the limits, types the text columns and returns the finished table. */
function finish(headers: string[], rows: Cell[][]): DataTable {
  const cols = Math.min(headers.length, DATA_LIMITS.maxCols)
  const kept = rows.slice(0, Math.min(DATA_LIMITS.maxRows, Math.floor(DATA_LIMITS.maxCells / Math.max(1, cols))))
  const dropped = { rows: rows.length - kept.length, cols: headers.length - cols }
  const out: Cell[][] = kept.map((r) => Array.from({ length: cols }, (_, c) => {
    const v = r[c]
    return v === undefined || v === '' ? null : typeof v === 'string' && v.length > DATA_LIMITS.maxText ? v.slice(0, DATA_LIMITS.maxText) : v
  }))
  const formats: (string | null)[] = []
  for (let c = 0; c < cols; c++) {
    const col = typeColumn(out.map((r) => r[c]))
    formats.push(col.fmt)
    col.values.forEach((v, i) => { out[i][c] = v })
  }
  return { headers: uniqueHeaders(headers.slice(0, cols)), rows: out, formats, ...(dropped.rows || dropped.cols ? { dropped } : {}) }
}

/** Rows of text or values (from CSV or a workbook). The first row is the headers when it is all text. */
export function tableFromRows(input: Cell[][]): DataTable {
  const raw = rawFromRows(input)
  return raw.headers.length ? finish(raw.headers, raw.rows) : { headers: [], rows: [], formats: [] }
}

export function rawFromRows(input: Cell[][]): RawRows {
  // trailing blank lines and columns that are empty everywhere are not data
  let rows = input
  while (rows.length && rows[rows.length - 1].every((v) => v === null || v === '')) rows = rows.slice(0, -1)
  const width = rows.reduce((m, r) => Math.max(m, r.reduce<number>((w, v, i) => (v === null || v === '' ? w : i + 1), 0)), 0)
  if (rows.length === 0 || width === 0) return { headers: [], rows: [] }
  const first = rows[0]
  const hasHeader = rows.length > 1 && Array.from({ length: width }, (_, i) => first[i]).every((v) => v === null || v === '' || v === undefined || (typeof v === 'string' && inferTyped(v.trim()).fmt === undefined && typeof inferTyped(v.trim()).v === 'string'))
  const headers = hasHeader ? Array.from({ length: width }, (_, i) => String(first[i] ?? '')) : Array.from({ length: width }, (_, i) => `Column ${i + 1}`)
  return { headers, rows: (hasHeader ? rows.slice(1) : rows).map((r) => r.slice(0, width)) }
}

/** Pages of the same table put under one another; a column that only some pages have is kept, empty elsewhere. */
export function mergeRaw(parts: RawRows[]): RawRows {
  const headers: string[] = []
  const at = new Map<string, number>()
  for (const p of parts) {
    for (const h of p.headers) if (!at.has(h)) { at.set(h, headers.length); headers.push(h) }
  }
  const rows: Cell[][] = []
  for (const p of parts) {
    const where = p.headers.map((h) => at.get(h)!)
    for (const r of p.rows) {
      const out: Cell[] = new Array(headers.length).fill(null)
      where.forEach((c, i) => { out[c] = r[i] ?? null })
      rows.push(out)
    }
  }
  return { headers, rows }
}

export const finishTable = (raw: RawRows): DataTable => (raw.headers.length ? finish(raw.headers, raw.rows) : { headers: [], rows: [], formats: [] })

// ---------------------------------------------------------------------------------------------------------
// JSON

export interface TableChoice {
  path: (string | number)[]
  /** "data", "daily", "the whole response" */
  label: string
  rows: number
  cols: number
  kind: 'records' | 'rows' | 'columns' | 'map' | 'values' | 'fields'
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v)
const isPrimitive = (v: unknown): boolean => v === null || ['string', 'number', 'boolean'].includes(typeof v)

/** A nested value as cell text: lists of values are joined, deeper structures are summarised. */
function cellOf(v: unknown): Cell {
  if (v === null || v === undefined) return null
  if (typeof v === 'string' || typeof v === 'boolean') return v
  if (typeof v === 'number') return Number.isFinite(v) ? v : String(v)
  if (Array.isArray(v)) {
    if (v.every(isPrimitive)) return v.join(', ')
    return `[${v.length} ${v.length === 1 ? 'item' : 'items'}]`
  }
  return JSON.stringify(v)
}

/** {a: {b: 1}} -> {"a.b": 1}, three levels deep. */
function flatten(o: Obj, prefix = '', depth = 0, out: Record<string, Cell> = {}): Record<string, Cell> {
  for (const [k, v] of Object.entries(o)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (isObj(v) && depth < 3 && Object.keys(v).length > 0) flatten(v, key, depth + 1, out)
    else out[key] = cellOf(v)
  }
  return out
}

function columnsOfRecords(list: Obj[]): string[] {
  const keys = new Set<string>()
  for (const item of list.slice(0, 500)) for (const k of Object.keys(flatten(item))) keys.add(k)
  return [...keys]
}

/** An object whose values are lists of equal length, e.g. {"time": [...], "temperature": [...]}. */
function parallelKeys(o: Obj): string[] {
  const lists = Object.entries(o).filter(([, v]) => Array.isArray(v) && v.length >= 2 && v.every(isPrimitive)) as [string, unknown[]][]
  if (lists.length === 0) return []
  const length = lists[0][1].length
  const same = lists.filter(([, v]) => v.length === length)
  return same.length >= 2 && same.length * 2 >= Object.keys(o).length ? same.map(([k]) => k) : []
}

const WEIGHT: Record<TableChoice['kind'], number> = { records: 1, rows: 1, columns: 1, map: 0.8, values: 0.3, fields: 0.01 }

/** Every table that can be made from the JSON, the most table-like first. */
export function findTables(json: unknown): TableChoice[] {
  const found: TableChoice[] = []
  const add = (path: (string | number)[], kind: TableChoice['kind'], rows: number, cols: number): void => {
    found.push({ path, kind, rows, cols, label: path.length ? path.join('.') : 'the whole response' })
  }
  let visited = 0
  const walk = (node: unknown, path: (string | number)[], depth: number): void => {
    if (++visited > 5000 || depth > 6) return
    if (Array.isArray(node)) {
      if (node.length === 0) return
      if (node.every(isObj)) { add(path, 'records', node.length, columnsOfRecords(node as Obj[]).length); return }
      if (node.every(Array.isArray)) {
        const cols = (node as unknown[][]).reduce((m, r) => Math.max(m, r.length), 0)
        add(path, 'rows', node.length, cols)
        return
      }
      if (node.every(isPrimitive)) { add(path, 'values', node.length, 1); return }
      node.forEach((v, i) => walk(v, [...path, i], depth + 1))
      return
    }
    if (!isObj(node)) return
    const keys = Object.keys(node)
    const parallel = parallelKeys(node)
    if (parallel.length) { add(path, 'columns', (node[parallel[0]] as unknown[]).length, parallel.length); return }
    const values = Object.values(node)
    if (keys.length >= 3 && values.every(isObj)) {
      const shared = columnsOfRecords(values as Obj[])
      // the entries look alike: {"2026-01-01": {...}, "2026-01-02": {...}}
      if (shared.length <= Math.max(12, 2 * Object.keys(flatten(values[0] as Obj)).length)) { add(path, 'map', keys.length, shared.length + 1); return }
    }
    if (keys.length >= 5 && values.every(isPrimitive)) { add(path, 'map', keys.length, 2); return }
    for (const k of keys) walk(node[k], [...path, k], depth + 1)
  }
  walk(json, [], 0)
  if (found.length === 0 && isObj(json)) add([], 'fields', Object.keys(flatten(json)).length, 2)
  const score = (c: TableChoice): number => c.rows * Math.min(c.cols, 20) * WEIGHT[c.kind]
  return found.sort((a, b) => score(b) - score(a)).slice(0, 30)
}

const at = (json: unknown, path: (string | number)[]): unknown => path.reduce<unknown>((n, k) => (n as Record<string | number, unknown>)?.[k], json)

export function tableFromJson(json: unknown, choice: Pick<TableChoice, 'path' | 'kind'>): DataTable {
  return finishTable(rawFromJson(json, choice))
}

/** The table at `choice` in one answer; nothing when this page does not have it (an empty last page). */
export function rawFromJson(json: unknown, choice: Pick<TableChoice, 'path' | 'kind'>): RawRows {
  const node = at(json, choice.path)
  const none: RawRows = { headers: [], rows: [] }
  if (node === null || typeof node !== 'object') return none
  if (choice.kind === 'records') {
    const list = (Array.isArray(node) ? node.filter(isObj) : []) as Obj[]
    const cols = columnsOfRecords(list)
    return { headers: cols, rows: list.map((item) => { const f = flatten(item); return cols.map((c) => f[c] ?? null) }) }
  }
  if (choice.kind === 'rows') return Array.isArray(node) ? rawFromRows((node as unknown[]).map((r) => (Array.isArray(r) ? r.map(cellOf) : [cellOf(r)]))) : none
  if (choice.kind === 'values') return Array.isArray(node) ? { headers: ['value'], rows: node.map((v) => [cellOf(v)]) } : none
  if (choice.kind === 'columns') {
    const o = node as Obj
    const keys = parallelKeys(o)
    if (!keys.length) return none
    const length = (o[keys[0]] as unknown[]).length
    return { headers: keys, rows: Array.from({ length }, (_, i) => keys.map((k) => cellOf((o[k] as unknown[])[i]))) }
  }
  if (choice.kind === 'map') {
    const entries = Object.entries(node as Obj)
    if (entries.every(([, v]) => isObj(v))) {
      const cols = columnsOfRecords(entries.map(([, v]) => v as Obj))
      return { headers: ['key', ...cols], rows: entries.map(([k, v]) => { const f = flatten(v as Obj); return [k, ...cols.map((c) => f[c] ?? null)] }) }
    }
    return { headers: ['key', 'value'], rows: entries.map(([k, v]) => [k, cellOf(v)]) }
  }
  return { headers: ['field', 'value'], rows: Object.entries(flatten(node as Obj)).map(([k, v]) => [k, v]) }
}

// ---------------------------------------------------------------------------------------------------------
// long lists in pages (ADR-0039)

/** Where services usually put the next page's address. */
const NEXT_PATHS = ['next', 'next_page_url', 'nextPageUrl', 'next_url', 'nextUrl', 'nextLink', '@odata.nextLink', 'links.next', '_links.next', 'paging.next', 'meta.next', 'meta.next_page_url', 'pagination.next', 'pagination.next_url', 'pagination.next_page_url']
const TOTAL_PAGES = ['total_pages', 'totalPages', 'pageCount', 'page_count', 'last_page', 'pages']

/** The same site only: a "next" address elsewhere is not followed (and a key is never sent there). */
function sameSite(next: string, current: URL): string | null {
  let u: URL
  try { u = new URL(next, current) } catch { return null }
  if (u.hostname !== current.hostname || u.port !== current.port || (current.protocol === 'https:' && u.protocol !== 'https:')) return null
  return u.toString() === current.toString() ? null : u.toString()
}

const withParam = (current: URL, name: string, value: number): string => {
  const u = new URL(current)
  u.searchParams.set(name, String(value))
  return u.toString()
}

/** The address of the page after this one, if the answer says there is one. `link` is the HTTP Link header. */
export function nextPageUrl(url: string, json: unknown, link: string | null): string | null {
  let current: URL
  try { current = new URL(url) } catch { return null }
  const header = /<([^>]+)>\s*;[^,]*\brel\s*=\s*"?next\b/i.exec(link ?? '')?.[1]
  if (header) return sameSite(header, current)
  // World Bank: [{page, pages, ...}, records]
  const head = Array.isArray(json) && json.length === 2 && isObj(json[0]) && Array.isArray(json[1]) ? json[0] : isObj(json) ? json : null
  if (!head) return null
  for (const path of NEXT_PATHS) {
    let v: unknown = isObj(json) ? (json[path] ?? path.split('.').reduce<unknown>((n, k) => (isObj(n) ? n[k] : undefined), json)) : undefined
    if (isObj(v) && typeof v.href === 'string') v = v.href
    if (typeof v === 'string' && /^(?:https?:\/\/|\/|\?)/i.test(v)) return sameSite(v, current)
  }
  const meta = isObj(head.meta) ? head.meta : isObj(head.pagination) ? head.pagination : head
  const page = Number(meta.page ?? meta.current_page ?? NaN)
  const total = Number(TOTAL_PAGES.map((k) => meta[k]).find((v) => v !== undefined) ?? NaN)
  if (Number.isInteger(page) && Number.isInteger(total) && page >= 1 && page < total) return withParam(current, 'page', page + 1)
  const [offset, limit, count] = [meta.offset, meta.limit, meta.total ?? meta.total_count ?? meta.count].map(Number)
  if (Number.isInteger(offset) && Number.isInteger(limit) && Number.isInteger(count) && limit > 0 && offset + limit < count) return withParam(current, 'offset', offset + limit)
  return null
}

// ---------------------------------------------------------------------------------------------------------
// keys inside addresses

const SECRET_PARAM = /^(?:api[_-]?key|app[_-]?key|token|access[_-]?token|auth[_-]?token|secret|client[_-]?secret|password|signature)$/i
/** Names that are often something else ("key=name" sorts): only a long value is taken for a secret. */
const MAYBE_PARAM = /^(?:key|appid|sig)$/i

/** An address with a key written in it, split into the address without it and the key (so the key can be kept safely). */
export function splitKey(url: string): { url: string; name: string; key: string } | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  for (const [name, value] of u.searchParams) {
    if (value && (SECRET_PARAM.test(name) || (MAYBE_PARAM.test(name) && value.length >= 16))) {
      u.searchParams.delete(name)
      return { url: u.toString(), name, key: value }
    }
  }
  return null
}

// ---------------------------------------------------------------------------------------------------------
// addresses

export type Service = 'google-sheets' | 'google-drive' | 'onedrive' | 'github' | 'dropbox'

/** Only http(s) addresses without a user name or password in them. */
export function checkAddress(text: string): { ok: true; url: string } | { ok: false; error: string } {
  let raw = text.trim()
  if (raw === '') return { ok: false, error: 'Paste a web address.' }
  if (raw.length > 2000) return { ok: false, error: 'That address is too long.' }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) raw = `https://${raw}`
  let u: URL
  try { u = new URL(raw) } catch { return { ok: false, error: 'That is not a web address.' } }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false, error: 'Only web addresses (https://) can be read.' }
  if (u.username || u.password) return { ok: false, error: 'Addresses with a user name or password in them are not supported.' }
  return { ok: true, url: u.toString() }
}

/** A share link from a browser turned into the address that downloads the data, where the service allows it without signing in. */
export function directLink(url: string): { url: string; service: Service | null } {
  let u: URL
  try { u = new URL(url) } catch { return { url, service: null } }
  const host = u.hostname.toLowerCase()
  let m: RegExpExecArray | null
  if (host === 'docs.google.com' && (m = /^\/spreadsheets\/d\/(?!e\/)([\w-]+)/.exec(u.pathname))) {
    if (/\/export$|\/pub$/.test(u.pathname)) return { url, service: 'google-sheets' }
    const gid = u.searchParams.get('gid') ?? /gid=(\d+)/.exec(u.hash)?.[1]
    return { url: `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=csv${gid ? `&gid=${gid}` : ''}`, service: 'google-sheets' }
  }
  if (host === 'drive.google.com' && ((m = /^\/file\/d\/([\w-]+)/.exec(u.pathname)) || (u.pathname === '/open' && u.searchParams.get('id')))) {
    const id = m ? m[1] : u.searchParams.get('id')!
    return { url: `https://drive.google.com/uc?export=download&id=${id}`, service: 'google-drive' }
  }
  if (host === 'github.com' && (m = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(u.pathname))) {
    return { url: `https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`, service: 'github' }
  }
  if (host === 'www.dropbox.com' || host === 'dropbox.com') {
    u.searchParams.set('dl', '1')
    return { url: u.toString(), service: 'dropbox' }
  }
  if (host === '1drv.ms' || host === 'onedrive.live.com' || host.endsWith('.sharepoint.com')) {
    u.searchParams.set('download', '1')
    return { url: u.toString(), service: 'onedrive' }
  }
  return { url, service: null }
}

/** What to say when a service answers with a web page instead of the file. */
export const SERVICE_HELP: Record<Service, string> = {
  'google-sheets': 'Google answered with a web page. In Google Sheets choose Share > General access > "Anyone with the link", then try again.',
  'google-drive': 'Google answered with a web page. The file must be shared with "Anyone with the link", and large files cannot be fetched this way: download it and use File > Open.',
  onedrive: 'OneDrive asked to sign in. Personal OneDrive links usually do. Sync the folder to this PC and use File > Open instead.',
  github: 'GitHub answered with a web page. Use the address of the file itself.',
  dropbox: 'Dropbox answered with a web page. The link must be shared with anyone.',
}

// ---------------------------------------------------------------------------------------------------------
// open data sources: free, no account or key, checked to answer on 2026-12-22

export interface SourceParam { id: string; label: string; value: string; pattern: RegExp; help: string }
export interface OpenSource {
  id: string
  label: string
  /** "{name}" is replaced by the parameter called name. */
  url: string
  params: SourceParam[]
  credit: string
}

const COUNTRY2: SourceParam = { id: 'country', label: 'Country code', value: 'all', pattern: /^(all|[A-Za-z]{2,3})$/, help: 'two letters such as US or MY, or "all"' }
const worldBank = (id: string, label: string, indicator: string): OpenSource => ({
  id, label,
  url: `https://api.worldbank.org/v2/country/{country}/indicator/${indicator}?format=json&per_page=20000&date=2000:2026`,
  params: [COUNTRY2], credit: 'World Bank Open Data (CC BY 4.0)',
})

export const OPEN_SOURCES: OpenSource[] = [
  { id: 'rates', label: 'Exchange rates, latest', url: 'https://api.frankfurter.dev/v1/latest?base={base}', params: [{ id: 'base', label: 'Base currency', value: 'USD', pattern: /^[A-Za-z]{3}$/, help: 'three letters, such as USD or EUR' }], credit: 'European Central Bank rates via Frankfurter' },
  {
    id: 'rates-history', label: 'Exchange rates, history', url: 'https://api.frankfurter.dev/v1/{from}..?base={base}&symbols={symbols}',
    params: [
      { id: 'from', label: 'From date', value: '2026-01-01', pattern: /^\d{4}-\d{2}-\d{2}$/, help: 'a date such as 2026-01-31' },
      { id: 'base', label: 'Base currency', value: 'USD', pattern: /^[A-Za-z]{3}$/, help: 'three letters' },
      { id: 'symbols', label: 'Currencies', value: 'EUR,GBP', pattern: /^[A-Za-z]{3}(,[A-Za-z]{3})*$/, help: 'codes separated by commas' },
    ],
    credit: 'European Central Bank rates via Frankfurter',
  },
  worldBank('population', 'Population by country and year', 'SP.POP.TOTL'),
  worldBank('gdp', 'GDP in US dollars', 'NY.GDP.MKTP.CD'),
  worldBank('inflation', 'Inflation, consumer prices (%)', 'FP.CPI.TOTL.ZG'),
  {
    id: 'holidays', label: 'Public holidays', url: 'https://date.nager.at/api/v3/PublicHolidays/{year}/{country}',
    params: [
      { id: 'year', label: 'Year', value: '2027', pattern: /^\d{4}$/, help: 'four digits' },
      { id: 'country', label: 'Country code', value: 'US', pattern: /^[A-Za-z]{2}$/, help: 'two letters such as US or MY' },
    ],
    credit: 'Nager.Date',
  },
  { id: 'quakes', label: 'Earthquakes of magnitude 2.5 and more, past 7 days', url: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_week.csv', params: [], credit: 'US Geological Survey' },
]

export function sourceUrl(source: OpenSource, values: Record<string, string>): { ok: true; url: string } | { ok: false; error: string } {
  let url = source.url
  for (const p of source.params) {
    const v = (values[p.id] ?? p.value).trim()
    if (!p.pattern.test(v)) return { ok: false, error: `${p.label}: type ${p.help}.` }
    url = url.replace(`{${p.id}}`, encodeURIComponent(v).replace(/%2C/g, ','))
  }
  return { ok: true, url }
}

/** A short name for the sheet the data goes to. */
export function sheetNameFor(url: string, table?: string): string {
  let base = 'Data'
  try {
    const u = new URL(url)
    const last = u.pathname.split('/').filter(Boolean).pop() ?? ''
    const stem = decodeURIComponent(last).replace(/\.(json|csv|tsv|xlsx|txt|geojson)$/i, '')
    base = /^[\w][\w .-]{2,}$/.test(stem) && !/^(export|uc|latest|v\d+|download)$/i.test(stem) ? stem : u.hostname.replace(/^(www|api)\./, '').split('.')[0]
    if (/^(docs|drive)\.google\.com$/.test(u.hostname)) base = 'Google data'
  } catch { /* keep the default */ }
  const name = (table && table !== 'the whole response' && !/^\d+$/.test(table) ? table.split('.').pop()! : base).replace(/[\\/?*:[\]]/g, ' ').trim()
  return (name.charAt(0).toUpperCase() + name.slice(1)).slice(0, 31) || 'Data'
}
