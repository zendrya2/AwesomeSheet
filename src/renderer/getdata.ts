// Get data (ADR-0026, ADR-0039): read a web address (JSON, CSV or Excel), or one of a few free open-data sources, into a
// new sheet, with a key and further pages when the service needs them, and keep the connection so it can be refreshed; or
// open a file from the OneDrive / Google Drive folder on this PC. Nothing is read until the user asks, and values from the
// web are written as plain text, numbers and dates, never as formulas.
import type { CloudFolder, DataAuth, DataFetchResult } from '../shared/api'
import { DATA_LIMITS, OPEN_SOURCES, findTables, finishTable, mergeRaw, rawFromJson, sheetNameFor, sourceUrl, splitKey, tableFromJson, tableFromRows, type DataTable, type TableChoice } from '../shared/webdata.ts'
import { columnLetter } from '../shared/prompt.ts'
import { uniqueSheetName } from '../shared/summary.ts'
import { connectionFor, connections, dropConnection, keepConnection, type Connection } from './connections'
import { checkbox, h, hideHint, openDialog } from './dialog'
import { done, fail, type Outcome } from './outcome'
import { protectedNote } from './protection'
import { blockOf, refreshConnection } from './refresh'
import { plural, usedExtent } from './sheetBlocks'
import type { UniverAPI } from './sheet'
import { say } from './toast'

type UCell = { v?: string | number | boolean | null; t?: number; f?: null; s?: unknown; p?: null; si?: null }

const HEAD = { bl: 1, bg: { rgb: '#e6ecf5' }, bd: { b: { s: 1, cl: { rgb: '#b8c0cf' } } } }
const RECENT_KEY = 'awesomesheet.getdata.recent'

let openFolder: ((folder: string) => void) | null = null
/** Set by the app: opens the File > Open dialog in a folder (with the usual unsaved-changes question). */
export function setFolderOpener(fn: (folder: string) => void): void {
  openFolder = fn
}

function recent(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').slice(0, 8) : []
  } catch {
    return []
  }
}
function rememberAddress(url: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([url, ...recent().filter((u) => u !== url)].slice(0, 8)))
  } catch {
    /* the list is a convenience */
  }
}

function toCell(v: string | number | boolean | null, fmt: string | null): UCell {
  if (v === null) return { v: null, f: null, p: null, si: null, s: null }
  if (typeof v === 'number') return { v, t: 2, ...(fmt ? { s: { n: { pattern: fmt } } } : {}) }
  if (typeof v === 'boolean') return { v, t: 3 }
  return { v, t: 1 } // text stays text, even if it starts with "="
}

/** How a value looks in the preview (the sheet formats it the same way). */
function shown(v: string | number | boolean | null, fmt: string | null): string {
  if (v === null) return ''
  if (typeof v === 'number' && fmt?.startsWith('yyyy-mm-dd')) {
    const iso = new Date(Date.UTC(1899, 11, 30) + Math.round(v * 86_400_000)).toISOString()
    return fmt.includes('hh') ? iso.slice(0, 16).replace('T', ' ') : iso.slice(0, 10)
  }
  if (typeof v === 'number' && fmt?.endsWith('%')) return `${Math.round(v * 10_000) / 100}%`
  return String(v)
}

/** Column widths (pixels) that fit the headers and the first few hundred values. */
function widthsFor(table: DataTable): Record<number, { w: number }> {
  const out: Record<number, { w: number }> = {}
  table.headers.forEach((head, c) => {
    let chars = head.length + 2
    for (const row of table.rows.slice(0, 300)) {
      const v = row[c]
      const len = v === null ? 0 : typeof v === 'number' && table.formats[c] ? table.formats[c]!.length : String(v).length
      if (len > chars) chars = len
    }
    out[c] = { w: Math.min(320, Math.max(72, Math.round(chars * 7.2 + 18))) }
  })
  return out
}

/** Writes the table to a new sheet, or over the data of the sheet `replace`; says which sheet it wrote. */
export function writeTable(api: UniverAPI, table: DataTable, name: string, replace = false): Outcome & { sheet?: string } {
  const wb = api.getActiveWorkbook()
  if (!wb) return fail('Open a sheet first.')
  if (table.headers.length === 0) return fail('There is no data to add.')
  const head = table.headers.map((v) => ({ v, t: 1, s: HEAD }) as UCell)
  const body = table.rows.map((r) => r.map((v, c) => toCell(v, table.formats[c])))
  const rows = body.length + 1
  const cols = table.headers.length
  const size = `${plural(body.length, 'row')} and ${plural(cols, 'column')}`
  const existing = replace ? wb.getSheetByName(name) : null
  const refused = protectedNote(existing)
  if (refused) return fail(refused)
  if (existing) {
    let steps = 1
    const { rows: oldRows, cols: oldCols } = usedExtent(existing)
    const height = Math.max(rows, oldRows)
    const width = Math.max(cols, oldCols)
    if (width > existing.getMaxColumns()) { existing.setColumnCount(width); steps++ }
    if (height > existing.getMaxRows()) { existing.setRowCount(height); steps++ }
    const blank: UCell = { v: null, f: null, p: null, si: null, s: null }
    const grid = Array.from({ length: height }, (_, r) => Array.from({ length: width }, (_, c) => (r === 0 ? head[c] : body[r - 1]?.[c]) ?? blank))
    existing.getRange(0, 0, height, width).setValues(grid as never)
    existing.activate()
    return { ...done(`Replaced the data on "${name}" with ${size}.`, steps), sheet: name }
  }
  const cellData: Record<number, Record<number, UCell>> = { 0: Object.fromEntries(head.map((c, i) => [i, c])) }
  body.forEach((r, i) => { cellData[i + 1] = Object.fromEntries(r.map((c, j) => [j, c])) })
  const sheetName = uniqueSheetName(name, wb.getSheets().map((s) => s.getSheetName()))
  wb.create(sheetName, Math.max(100, rows + 50), Math.max(26, cols + 4), {
    sheet: {
      cellData: cellData as never,
      columnData: widthsFor(table) as never,
      freeze: { startRow: 1, startColumn: 0, ySplit: 1, xSplit: 0 },
    },
  })
  return { ...done(`Added ${size} on the sheet "${sheetName}".`, 1), sheet: sheetName }
}

/** name = what the sheet is called after ('' = after the file or server in the address). */
interface Choice { label: string; name: string; table: () => DataTable; ref: Connection['choice'] }
interface Loaded { url: string; bytes: number; choices: Choice[]; address: string; exposed: boolean; auth?: DataAuth; key?: string; keyId?: string; pages: number }

/** The tables in what came back, the most likely one first. */
function tablesIn(res: Extract<DataFetchResult, { ok: true }>): Loaded['choices'] {
  if (res.kind === 'tables') {
    return res.tables.map((t) => ({
      label: t.name || 'data',
      name: t.name,
      ref: { kind: 'sheet' as const, name: t.name },
      table: () => {
        const out = tableFromRows(t.rows)
        t.formats?.forEach((fmt, c) => { if (fmt && c < out.formats.length) out.formats[c] = fmt })
        return out
      },
    }))
  }
  const pages = res.pages
  return findTables(res.json).map((c: TableChoice) => {
    const rows = pages ? pages.reduce<number>((n, p) => n + rawFromJson(p, c).rows.length, 0) : c.rows
    return {
      label: `${c.label} (${rows.toLocaleString('en-US')} \u00D7 ${c.cols})`,
      name: c.label,
      ref: { kind: 'json' as const, path: c.path, table: c.kind },
      table: () => (pages ? finishTable(mergeRaw(pages.map((p) => rawFromJson(p, c)))) : tableFromJson(res.json, c)),
    }
  })
}

export interface GetDataPreset {
  url?: string
  auth?: DataAuth
  pages?: number
}

const EVERY: [number, string][] = [[0, 'only when I press Refresh data'], [5, 'every 5 minutes'], [15, 'every 15 minutes'], [60, 'every hour']]

export function openGetDataDialog(api: UniverAPI, preset: GetDataPreset = {}): void {
  hideHint()
  const data = window.awesomesheet.data

  const address = h('input', { type: 'text', class: 'dlg-input dlg-grow', 'data-name': 'url', 'aria-label': 'Web address', placeholder: 'https://\u2026 (JSON, CSV or Excel, or a shared Google Sheet link)', autocomplete: 'off', spellcheck: 'false' })
  address.value = preset.url ?? ''
  const readBtn = h('button', { class: 'as-btn as-primary', type: 'button', 'data-name': 'read' }, 'Read')
  const source = h('select', { class: 'dlg-select dlg-grow', 'data-name': 'source', 'aria-label': 'Free open data' })
  source.append(h('option', { value: '' }, 'Choose free open data\u2026'))
  for (const s of OPEN_SOURCES) source.append(h('option', { value: s.id }, s.label))
  const params = h('div', { class: 'dlg-inline', 'data-name': 'params' })
  const credit = h('div', { class: 'dlg-more', 'data-name': 'credit' })
  const recents = recent()
  const recentSelect = h('select', { class: 'dlg-select dlg-grow', 'data-name': 'recent', 'aria-label': 'Recent addresses' })
  recentSelect.append(h('option', { value: '' }, 'Recent addresses\u2026'))
  for (const u of recents) recentSelect.append(h('option', { value: u }, u.length > 90 ? `${u.slice(0, 87)}\u2026` : u))
  const folders = h('div', { class: 'dlg-inline', 'data-name': 'folders' })
  const pick = h('select', { class: 'dlg-select dlg-grow', 'data-name': 'table', 'aria-label': 'Table' })
  const pickRow = h('div', { class: 'dlg-inline' }, h('span', { class: 'dlg-lbl' }, 'Table'), pick)
  const info = h('div', { class: 'dlg-result', 'data-name': 'data-info', role: 'status' })
  const preview = h('div', { class: 'dlg-preview', 'data-name': 'data-preview' })
  const warn = h('div', { class: 'dlg-warn', 'data-name': 'data-warn', role: 'alert' })
  const replace = checkbox('replace', 'Replace the data on the sheet', false)
  const privacy = h('div', { class: 'dlg-more' }, 'Reading contacts the address above. Your spreadsheet is not sent.')
  // a key, for services that ask for one
  const authKind = h('select', { class: 'dlg-select', 'data-name': 'auth-kind', 'aria-label': 'How the key is sent' },
    h('option', { value: '' }, 'No key'), h('option', { value: 'bearer' }, 'Bearer token'), h('option', { value: 'header' }, 'Key in a header'), h('option', { value: 'query' }, 'Key in the address'))
  const authName = h('input', { type: 'text', class: 'dlg-input', 'data-name': 'auth-name', 'aria-label': 'Name of the header or address part', maxlength: '64' })
  const authKey = h('input', { type: 'password', class: 'dlg-input dlg-grow', 'data-name': 'auth-key', 'aria-label': 'Key', autocomplete: 'off', placeholder: 'Paste your key', maxlength: '4000' })
  const remember = checkbox('auth-remember', 'Remember the key on this PC (encrypted by Windows)', false)
  const keyBox = h('details', { class: 'dlg-details', 'data-name': 'key-box' }, h('summary', {}, 'This service needs a key'),
    h('div', { class: 'dlg-inline' }, authKind, authName, authKey), remember.root)
  const showAuthName = (): void => {
    authName.hidden = authKind.value !== 'header' && authKind.value !== 'query'
    authName.placeholder = authKind.value === 'query' ? 'api_key' : 'X-API-Key'
    privacy.textContent = authKind.value
      ? 'Reading contacts the address above and sends your key to that site only. Your spreadsheet is not sent.'
      : 'Reading contacts the address above. Your spreadsheet is not sent.'
  }
  authKind.addEventListener('change', showAuthName)
  // further pages
  const follow = checkbox('follow', 'Read the next pages too, up to', false)
  const maxPages = h('input', { type: 'number', class: 'dlg-input', 'data-name': 'max-pages', 'aria-label': 'Most pages to read', min: '2', max: String(DATA_LIMITS.maxPages), value: '20' })
  maxPages.style.width = '64px'
  const pagesRow = h('div', { class: 'dlg-inline', 'data-name': 'pages-row' }, follow.root, maxPages)
  // keeping it for Refresh data
  const keep = checkbox('keep', 'Keep this connection, to refresh the data:', true)
  const every = h('select', { class: 'dlg-select', 'data-name': 'every', 'aria-label': 'When to refresh' })
  for (const [minutes, label] of EVERY) every.append(h('option', { value: String(minutes) }, label))
  const keepRow = h('div', { class: 'dlg-inline', 'data-name': 'keep-row' }, keep.root, every)
  if (preset.auth) {
    authKind.value = preset.auth.kind
    authName.value = preset.auth.name ?? ''
    keyBox.open = true
  }
  if (preset.pages && preset.pages > 1) { follow.input.checked = true; maxPages.value = String(preset.pages) }
  showAuthName()

  const body = h('div', {},
    h('div', { class: 'dlg-inline' }, address, readBtn),
    h('div', { class: 'dlg-inline' }, source), params, credit,
    ...(recents.length ? [h('div', { class: 'dlg-inline' }, recentSelect)] : []),
    keyBox, folders,
    warn, info, pickRow, preview, pagesRow, replace.root, keepRow, privacy,
  )

  let loaded: Loaded | null = null
  let table: DataTable | null = null
  let reading = 0
  let closed = false

  const sheetTarget = (): string => sheetNameFor(loaded?.url ?? '', loaded?.choices[pick.selectedIndex]?.name || undefined)

  const showTable = (): void => {
    preview.replaceChildren()
    table = null
    pickRow.hidden = !loaded || loaded.choices.length < 2
    preview.hidden = true
    replace.root.hidden = true
    keepRow.hidden = true
    dialog.primary.disabled = true
    if (!loaded) return
    const choice = loaded.choices[pick.selectedIndex]
    if (!choice) return
    table = choice.table()
    if (table.headers.length === 0) { info.textContent = 'That table is empty.'; table = null; return }
    const host = (() => { try { return new URL(loaded!.url).hostname } catch { return 'the address' } })()
    info.textContent = `${plural(table.rows.length, 'row')} \u00D7 ${plural(table.headers.length, 'column')} from ${host}${loaded.pages > 1 ? `, ${plural(loaded.pages, 'page')}` : ''}`
    const dropped = table.dropped
    warn.textContent = dropped ? `Only part is added: ${dropped.rows ? `${dropped.rows.toLocaleString('en-US')} rows ` : ''}${dropped.cols ? `${dropped.cols} columns ` : ''}are left out because of the size limit.` : ''
    const t = h('table', {})
    t.append(h('tr', {}, ...table.headers.map((x, i) => h('th', {}, `${columnLetter(i)}  ${x}`))))
    for (const row of table.rows.slice(0, 6)) t.append(h('tr', {}, ...row.map((v, c) => h('td', {}, shown(v, table!.formats[c])))))
    preview.append(t)
    preview.hidden = false
    keepRow.hidden = false
    const wb = api.getActiveWorkbook()
    const target = sheetTarget()
    if (wb?.getSheetByName(target)) {
      replace.root.hidden = false
      replace.root.querySelector('span')!.textContent = `Replace the data on the sheet "${target}" instead of adding a new one`
    }
    dialog.primary.disabled = false
  }

  const read = async (): Promise<void> => {
    if (address.value.trim() === '') { address.focus(); return }
    const mine = ++reading
    loaded = null
    showTable()
    warn.textContent = ''
    // a key written in the address is taken out of it, so it can be kept safely and stays out of the recent list
    const written = splitKey(address.value.trim())
    if (written && (!authKind.value || (authKind.value === 'query' && authName.value.trim() === written.name))) {
      address.value = written.url
      authKind.value = 'query'
      authName.value = written.name
      authKey.value = written.key
      keyBox.open = true
      showAuthName()
    }
    const auth: DataAuth | undefined = authKind.value ? { kind: authKind.value as DataAuth['kind'], ...(authName.value.trim() ? { name: authName.value.trim() } : {}) } : undefined
    const key = auth ? authKey.value.trim() || undefined : undefined
    const kept = auth && !key ? connections().find((c) => c.url === address.value.trim() && c.keyId)?.keyId : undefined
    const pages = follow.input.checked ? Math.max(2, Math.min(DATA_LIMITS.maxPages, Math.floor(Number(maxPages.value)) || 20)) : 1
    info.textContent = pages > 1 ? 'Reading the pages\u2026' : 'Reading\u2026'
    readBtn.disabled = true
    const asked = address.value.trim()
    let res: DataFetchResult
    try {
      res = await data.fetch(asked, { ...(auth ? { auth, key, keyId: kept } : {}), pages })
    } catch (e) {
      res = { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
    if (closed || mine !== reading) return
    readBtn.disabled = false
    if (!res.ok) { info.textContent = ''; warn.textContent = res.error; return }
    const choices = tablesIn(res)
    if (choices.length === 0) { info.textContent = ''; warn.textContent = 'No table could be found in what came back.'; return }
    const exposed = splitKey(asked) !== null
    if (!exposed) rememberAddress(asked)
    loaded = { url: res.url, bytes: res.bytes, choices, address: asked, exposed, auth, key, keyId: kept, pages: res.pageCount ?? 1 }
    pick.replaceChildren(...choices.map((c) => h('option', {}, c.label)))
    pagesRow.hidden = !(res.more || pages > 1)
    showTable()
    if (res.stopped) warn.textContent = res.stopped
    else if (res.more && pages === 1) warn.textContent = 'There are more pages: tick "Read the next pages too" to get them.'
  }

  const fillParams = (): void => {
    const s = OPEN_SOURCES.find((x) => x.id === source.value)
    params.replaceChildren()
    credit.textContent = s ? `Source: ${s.credit}` : ''
    if (!s) return
    const inputs: Record<string, HTMLInputElement> = {}
    const update = (): void => {
      const values = Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value]))
      const u = sourceUrl(s, values)
      if (u.ok) { address.value = u.url; warn.textContent = '' } else warn.textContent = u.error
    }
    for (const p of s.params) {
      const input = h('input', { type: 'text', class: 'dlg-input', 'data-name': `param-${p.id}`, 'aria-label': p.label, title: p.help, maxlength: '40' })
      input.value = p.value
      input.style.width = p.value.length > 8 ? '110px' : '64px'
      input.addEventListener('input', update)
      inputs[p.id] = input
      params.append(h('span', { class: 'dlg-lbl' }, p.label), input)
    }
    update()
  }

  const dialog = openDialog({
    title: 'Get data',
    body,
    primaryLabel: 'Add to the workbook',
    wide: true,
    onPrimary: async () => {
      if (!table || !loaded) return false
      const got = loaded
      const written = table
      const outcome = writeTable(api, written, sheetTarget(), !replace.root.hidden && replace.input.checked)
      let note = ''
      if (outcome.ok && outcome.sheet) {
        const before = connectionFor(outcome.sheet)
        if (keep.input.checked && got.exposed) note = ' The address itself holds a key, so the connection is not kept.'
        else if (keep.input.checked) {
          const keyId = got.keyId ?? (got.auth && got.key && remember.input.checked ? (await data.keepKey(got.address, got.key)) ?? undefined : undefined)
          keepConnection({
            sheet: outcome.sheet, url: got.address, choice: got.choices[pick.selectedIndex].ref, pages: follow.input.checked ? Number(maxPages.value) || 20 : 1,
            ...(got.auth ? { auth: got.auth } : {}), ...(keyId ? { keyId } : {}), every: Number(every.value),
            ...blockOf(api.getActiveWorkbook()!.getSheetByName(outcome.sheet)!, written), last: Date.now(),
          })
          note = got.auth && !keyId
            ? ` Data > Refresh data will ask for the key again${Number(every.value) ? ', and it cannot refresh by itself without it' : ''}.`
            : ' Data > Refresh data reads it again.'
        } else if (before) dropConnection(outcome.sheet)
        if (before?.keyId && before.keyId !== connectionFor(outcome.sheet)?.keyId) void data.forgetKey(before.keyId)
      }
      say(outcome.message + note + (outcome.undoSteps ? ` Press Ctrl+Z ${outcome.undoSteps === 1 ? '' : `${outcome.undoSteps} times `}to undo.` : ''), outcome.ok ? 'ok' : 'warn')
      return outcome.ok
    },
    onClose: () => { closed = true },
  })
  dialog.root.querySelector('.dlg')?.classList.add('dlg-data')

  readBtn.addEventListener('click', () => { void read() })
  address.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); void read() } })
  source.addEventListener('change', fillParams)
  recentSelect.addEventListener('change', () => { if (recentSelect.value) { address.value = recentSelect.value; void read() } })
  follow.input.addEventListener('change', () => { if (loaded || follow.input.checked) void read() })
  pick.addEventListener('change', showTable)
  void data.cloudFolders().then((list: CloudFolder[]) => {
    if (closed || list.length === 0 || !openFolder) return
    folders.append(h('span', { class: 'dlg-lbl' }, 'On this PC:'))
    for (const f of list.slice(0, 4)) {
      const b = h('button', { class: 'as-btn', type: 'button', 'data-name': `folder-${f.id}`, title: f.path }, `Open from ${f.label}`)
      b.addEventListener('click', () => { dialog.close(); openFolder?.(f.path) })
      folders.append(b)
    }
  })
  pagesRow.hidden = !follow.input.checked
  showTable()
  address.focus()
  if (preset.url && !preset.auth) void read()
  else if (preset.auth) { info.textContent = 'Type the key, then press Read.'; authKey.focus() }
}

/** One refresh at a time, whether asked for or on schedule. */
let refreshing = false

async function refresh(api: UniverAPI, list: Connection[], asked: boolean): Promise<void> {
  if (refreshing) return
  refreshing = true
  try {
    for (const conn of list) {
      if (conn.auth && !conn.keyId) {
        if (asked) openGetDataDialog(api, { url: conn.url, auth: conn.auth, pages: conn.pages })
        continue
      }
      if (asked) say(`Reading "${conn.sheet}" again\u2026`)
      const outcome = await refreshConnection(api, conn)
      // a scheduled refresh that fails says so once, then waits for its next turn
      if (!outcome.ok) keepConnection({ ...conn, last: Date.now() })
      say(outcome.message + (outcome.ok && asked ? ' Press Ctrl+Z to undo.' : ''), outcome.ok ? 'ok' : 'warn')
    }
  } finally {
    refreshing = false
  }
}

/** Data > Refresh data: the connection of the sheet in front. */
export function refreshData(api: UniverAPI): Promise<void> {
  const sheet = api.getActiveWorkbook()?.getActiveSheet()
  const conn = sheet ? connectionFor(sheet.getSheetName()) : undefined
  if (!conn) {
    say(connections().length ? 'This sheet has no connection. Choose the sheet the data is on, then press Refresh data.' : 'There is no saved connection here. Use Get data and keep the connection.', 'warn')
    return Promise.resolve()
  }
  return refresh(api, [conn], true)
}

/** The scheduled connections whose time has come (never while a cell is being typed in or a dialog is open). */
export function refreshDue(api: UniverAPI, now = Date.now()): Promise<void> {
  if (api.getActiveWorkbook()?.isCellEditing?.() || document.querySelector('.dlg')) return Promise.resolve()
  return refresh(api, connections().filter((c) => c.every > 0 && now - c.last >= c.every * 60_000), false)
}

export function mountGetData(api: UniverAPI): { openDialog(preset?: GetDataPreset): void } {
  const open = (preset?: GetDataPreset): void => openGetDataDialog(api, preset)
  // No icon on purpose (see mountDataTools): the title is shown as the button text
  api.createMenu({
    id: 'as.get-data', title: 'Get data',
    tooltip: 'Get data: read a web address (JSON, CSV, Excel or a shared link) or free open data into a sheet',
    action: () => { open(); return true },
  }).appendTo(['ribbon.data', 'ribbon.data.analysis'])
  api.createMenu({
    id: 'as.refresh-data', title: 'Refresh data',
    tooltip: 'Refresh data: read the address again for the data on this sheet (added with Get data)',
    action: () => { void refreshData(api); return true },
  }).appendTo(['ribbon.data', 'ribbon.data.analysis'])
  setInterval(() => { void refreshDue(api) }, 30_000)
  return { openDialog: open }
}
