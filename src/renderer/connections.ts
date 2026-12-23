// Saved Get data connections (ADR-0039). They are kept on this PC for each file, never inside the file: opening a file
// that someone sent can therefore never make the app contact anyone. Only data the user added here is refreshed.
import type { DataAuth } from '../shared/api'
import type { TableChoice } from '../shared/webdata'

export interface Connection {
  /** The sheet the data is on (its block starts at A1). */
  sheet: string
  url: string
  /** Which table of the answer: a place in the JSON, or a sheet of a workbook ('' for a CSV). */
  choice: { kind: 'json'; path: (string | number)[]; table: TableChoice['kind'] } | { kind: 'sheet'; name: string }
  pages: number
  auth?: DataAuth
  keyId?: string
  /** Minutes between refreshes while the file is open; 0 = only when asked. */
  every: number
  /** The headings and the number of rows (with the heading) written last time. */
  headers: string[]
  rows: number
  /** The values of the last row written, to find the block again after rows were added, deleted or an Undo. */
  tail: string
  /** A data row was empty all the way across, so an empty row does not mark the end of the data. */
  gaps?: boolean
  /** How the block was before the last refresh, which an Undo brings back. */
  before?: { rows: number; tail: string }
  last: number
}

const STORE = 'awesomesheet.getdata.connections'
const MAX_FILES = 100

let fileOf: () => string | null = () => null
/** Connections of a workbook that has no file yet. */
const unsaved = new Map<string, Connection>()

export function setFileProvider(fn: () => string | null): void {
  fileOf = fn
}

type Store = Record<string, Record<string, Connection>>

function readStore(): Store {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? '{}') as unknown
    return s && typeof s === 'object' ? (s as Store) : {}
  } catch {
    return {}
  }
}

function writeStore(store: Store): void {
  const files = Object.keys(store)
  for (const old of files.slice(0, Math.max(0, files.length - MAX_FILES))) delete store[old]
  try {
    localStorage.setItem(STORE, JSON.stringify(store))
  } catch {
    /* the connection is a convenience: the data itself is in the file */
  }
}

const fileKey = (): string | null => fileOf()?.toLowerCase() ?? null

/** The connections of the open workbook. */
export function connections(): Connection[] {
  const key = fileKey()
  return key ? Object.values(readStore()[key] ?? {}) : [...unsaved.values()]
}

export const connectionFor = (sheet: string): Connection | undefined => connections().find((c) => c.sheet === sheet)

export function keepConnection(c: Connection): void {
  const key = fileKey()
  if (!key) { unsaved.set(c.sheet, c); return }
  const store = readStore()
  const entry = store[key] ?? {}
  delete store[key] // newest file last, so the oldest is the one dropped
  store[key] = { ...entry, [c.sheet]: c }
  writeStore(store)
}

export function dropConnection(sheet: string): void {
  const key = fileKey()
  if (!key) { unsaved.delete(sheet); return }
  const store = readStore()
  if (!store[key]?.[sheet]) return
  delete store[key][sheet]
  writeStore(store)
}

/** The workbook was saved: its connections go with the file (also to the new name after Save As). */
export function documentSaved(previousPath: string | null): void {
  const waiting = previousPath
    ? previousPath.toLowerCase() === fileKey() ? [] : Object.values(readStore()[previousPath.toLowerCase()] ?? {})
    : [...unsaved.values()]
  unsaved.clear()
  for (const c of waiting) keepConnection(c)
}

export function documentReplaced(): void {
  unsaved.clear()
}
