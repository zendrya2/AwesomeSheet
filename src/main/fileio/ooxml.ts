// Small, targeted edits of the xlsx package (a zip of XML files) for the parts ExcelJS gets wrong or cannot write:
// hyperlinks (ExcelJS drops the formula of a linked formula cell and ignores links inside the workbook) and data bars
// that hide their value. Each helper changes only the elements it names and leaves everything else as it was.
import type JSZip from 'jszip'

export interface SheetLink {
  /** A1 reference, one cell ("B2") or a range ("B2:C3"). */
  ref: string
  /** "https://..." and other addresses, or "#'Sheet 2'!A1" for a place in this workbook. */
  url: string
  tooltip?: string
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const unesc = (s: string): string => s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_m, e: string) =>
  e === 'amp' ? '&' : e === 'lt' ? '<' : e === 'gt' ? '>' : e === 'quot' ? '"' : e === 'apos' ? "'" : String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))))

/** Attributes of one start tag, unescaped: `<a b="1" r:id="x">` -> {b: "1", "r:id": "x"}. */
export function attributes(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = unesc(m[2] ?? m[3])
  return out
}

export async function relsOf(zip: JSZip, partPath: string): Promise<Map<string, { target: string; type: string; external: boolean }>> {
  const slash = partPath.lastIndexOf('/')
  const file = zip.file(`${partPath.slice(0, slash)}/_rels/${partPath.slice(slash + 1)}.rels`)
  const out = new Map<string, { target: string; type: string; external: boolean }>()
  if (!file) return out
  for (const m of (await file.async('string')).matchAll(/<Relationship\b[^>]*>/g)) {
    const a = attributes(m[0])
    out.set(a.Id, { target: a.Target, type: a.Type ?? '', external: a.TargetMode === 'External' })
  }
  return out
}

/** Sheet name -> path of its XML inside the package, from workbook.xml and its relationships. */
export async function sheetPaths(zip: JSZip): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  const workbook = zip.file('xl/workbook.xml')
  if (!workbook) return out
  const rels = await relsOf(zip, 'xl/workbook.xml')
  for (const m of (await workbook.async('string')).matchAll(/<(?:\w+:)?sheet\b[^>]*\/?>/g)) {
    const a = attributes(m[0])
    const rel = rels.get(a['r:id'])
    if (!a.name || !rel) continue
    out.set(a.name, rel.target.startsWith('/') ? rel.target.slice(1) : `xl/${rel.target}`)
  }
  return out
}

const HYPERLINKS = /<hyperlinks\b[^>]*>[\s\S]*?<\/hyperlinks>|<hyperlinks\b[^>]*\/>/

/**
 * Reads every sheet's hyperlinks and takes them out of the package, so the spreadsheet reader that follows cannot
 * mangle the cells they sit on. `changed` says whether the package needs to be written out again.
 */
export async function takeHyperlinks(zip: JSZip, maxSheetXmlBytes: number): Promise<{ bySheet: Map<string, SheetLink[]>; changed: boolean }> {
  const bySheet = new Map<string, SheetLink[]>()
  let changed = false
  for (const [name, path] of await sheetPaths(zip)) {
    const file = zip.file(path)
    if (!file || ((file as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0) > maxSheetXmlBytes) continue
    const xml = await file.async('string')
    const block = HYPERLINKS.exec(xml)
    if (!block) continue
    const rels = await relsOf(zip, path)
    const links: SheetLink[] = []
    for (const m of block[0].matchAll(/<hyperlink\b[^>]*>/g)) {
      const a = attributes(m[0])
      const rel = a['r:id'] ? rels.get(a['r:id']) : undefined
      let url = rel?.target ?? ''
      if (a.location) url = url ? `${url}#${a.location}` : `#${a.location}`
      if (url.startsWith('##')) url = url.slice(1) // ExcelJS writes an in-workbook link as a relationship whose target starts with "#"
      if (a.ref && url) links.push({ ref: a.ref, url, ...(a.tooltip ? { tooltip: a.tooltip } : {}) })
    }
    if (links.length) bySheet.set(name, links)
    zip.file(path, xml.replace(HYPERLINKS, ''))
    changed = true
  }
  return { bySheet, changed }
}

/** The comment text Excel writes for older versions when the real comment is a threaded one. */
const THREADED = /^\[Threaded comment\][\s\S]*?\n\s*Comment:\s*\n?/

/**
 * Every sheet's comments, read straight from the file: ExcelJS only reports a comment when the cell also has a value or
 * a format, so a comment on an empty cell would be lost.
 */
export async function readComments(zip: JSZip, maxXmlBytes: number): Promise<Map<string, { ref: string; text: string }[]>> {
  const out = new Map<string, { ref: string; text: string }[]>()
  for (const [name, path] of await sheetPaths(zip)) {
    const rel = [...(await relsOf(zip, path)).values()].find((r) => r.type.endsWith('/comments'))
    if (!rel) continue
    // targets are relative to the sheet ("../comments1.xml") or to the package root ("/xl/comments1.xml")
    const target = rel.target.startsWith('/') ? rel.target.slice(1) : new URL(rel.target, `zip:/${path}`).pathname.slice(1)
    const file = zip.file(target)
    if (!file || ((file as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0) > maxXmlBytes) continue
    const comments: { ref: string; text: string }[] = []
    for (const m of (await file.async('string')).matchAll(/<comment\b([^>]*)>([\s\S]*?)<\/comment>/g)) {
      const ref = attributes(`<c${m[1]}>`).ref
      const text = [...m[2].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((t) => unesc(t[1])).join('').replace(/\r\n?/g, '\n').replace(THREADED, '').trim()
      if (ref && text) comments.push({ ref, text })
    }
    if (comments.length) out.set(name, comments)
  }
  return out
}

// ---- macros (.xlsm) ------------------------------------------------------------------------------
/** The names macros use for the workbook and each sheet. */
export async function readCodeNames(zip: JSZip): Promise<{ workbook?: string; sheets: Map<string, string> }> {
  const workbook = (await zip.file('xl/workbook.xml')?.async('string')) ?? ''
  const sheets = new Map<string, string>()
  for (const [name, path] of await sheetPaths(zip)) {
    const tag = /<sheetPr\b[^>]*>/.exec((await zip.file(path)?.async('string'))?.slice(0, 4000) ?? '')?.[0]
    const code = tag && attributes(tag).codeName
    if (code) sheets.set(name, code)
  }
  const tag = /<workbookPr\b[^>]*>/.exec(workbook)?.[0]
  return { workbook: tag ? attributes(tag).codeName : undefined, sheets }
}

const xmlText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

/** Turns a written .xlsx package into an .xlsm one: adds the macro project and the names it refers to. */
export async function addMacros(zip: JSZip, project: Buffer, workbookCodeName: string | undefined, sheetCodeNames: { path: string; codeName: string }[]): Promise<void> {
  zip.file('xl/vbaProject.bin', project)

  let types = (await zip.file('[Content_Types].xml')!.async('string')).replace(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
    'application/vnd.ms-excel.sheet.macroEnabled.main+xml',
  )
  if (!/Extension="bin"/.test(types)) types = types.replace('</Types>', '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>')
  zip.file('[Content_Types].xml', types)

  const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string')
  zip.file('xl/_rels/workbook.xml.rels', rels.replace('</Relationships>', '<Relationship Id="rIdVba" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>'))

  if (workbookCodeName) {
    let xml = await zip.file('xl/workbook.xml')!.async('string')
    const attr = ` codeName="${xmlText(workbookCodeName)}"`
    xml = /<workbookPr\b/.test(xml) ? xml.replace(/<workbookPr\b/, `<workbookPr${attr}`) : xml.replace(/<bookViews>|<sheets>/, (m) => `<workbookPr${attr}/>${m}`)
    zip.file('xl/workbook.xml', xml)
  }
  for (const s of sheetCodeNames) {
    let xml = await zip.file(s.path)?.async('string')
    if (!xml) continue
    const attr = ` codeName="${xmlText(s.codeName)}"`
    // <sheetPr> is the first child of a worksheet
    xml = /<sheetPr\b/.test(xml) ? xml.replace(/<sheetPr\b/, `<sheetPr${attr}`) : xml.replace(/<worksheet\b[^>]*>/, (m) => `${m}<sheetPr${attr}/>`)
    zip.file(s.path, xml)
  }
}

/** Elements of a worksheet that come after <hyperlinks> (schema order): a new block goes before the first one present. */
const AFTER_HYPERLINKS = ['printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing', 'legacyDrawing', 'legacyDrawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst']

/**
 * Where to insert an element among the direct children of the root: before the first child named in `before`, else
 * before the root's end tag. Elements nested deeper with the same name (an extLst inside a rule) are skipped.
 */
export function childInsertionPoint(xml: string, before: readonly string[]): number {
  const names = new Set(before)
  let depth = 0
  // tags only: "<name ...>", "</name>" or "<name .../>"; declarations and comments start with "<?" or "<!"
  for (const m of xml.matchAll(/<(\/?)([A-Za-z_][\w:.-]*)(?:"[^"]*"|'[^']*'|[^<>"'])*?(\/?)>/g)) {
    const [, closing, name, selfClosing] = m
    if (closing) {
      depth--
      if (depth === 0) return m.index
      continue
    }
    if (depth === 1 && names.has(name)) return m.index
    if (!selfClosing) depth++
  }
  return -1
}
const LINK_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink'

/** Writes hyperlinks into one worksheet part of a package made by ExcelJS. */
export async function addHyperlinks(zip: JSZip, sheetPath: string, links: SheetLink[]): Promise<void> {
  const file = zip.file(sheetPath)
  if (!file || !links.length) return
  const slash = sheetPath.lastIndexOf('/')
  const relsPath = `${sheetPath.slice(0, slash)}/_rels/${sheetPath.slice(slash + 1)}.rels`
  const relsXml = (await zip.file(relsPath)?.async('string')) ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>'
  const newRels: string[] = []
  const tags = links.map((l, i) => {
    const tip = l.tooltip ? ` tooltip="${esc(l.tooltip)}"` : ''
    if (l.url.startsWith('#')) return `<hyperlink ref="${esc(l.ref)}" location="${esc(l.url.slice(1))}"${tip}/>`
    const id = `rIdLink${i + 1}`
    newRels.push(`<Relationship Id="${id}" Type="${LINK_TYPE}" Target="${esc(l.url)}" TargetMode="External"/>`)
    return `<hyperlink ref="${esc(l.ref)}" r:id="${id}"${tip}/>`
  })
  let xml = await file.async('string')
  if (!/xmlns:r=/.test(xml)) xml = xml.replace(/<worksheet\b/, '<worksheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"')
  const at = childInsertionPoint(xml, AFTER_HYPERLINKS)
  if (at < 0) return
  xml = `${xml.slice(0, at)}<hyperlinks>${tags.join('')}</hyperlinks>${xml.slice(at)}`
  zip.file(sheetPath, xml)
  if (newRels.length) zip.file(relsPath, relsXml.replace(/<\/Relationships>|<Relationships\b([^>]*)\/>/, (m, attrs: string) => (m === '</Relationships>' ? `${newRels.join('')}</Relationships>` : `<Relationships${attrs}>${newRels.join('')}</Relationships>`)))
}

/** The summary rows and columns marked collapsed, by sheet name (ExcelJS does not keep that setting; ADR-0042). */
export async function readCollapsed(zip: JSZip, maxSheetXmlBytes: number): Promise<Map<string, { rows: number[]; cols: number[] }>> {
  const out = new Map<string, { rows: number[]; cols: number[] }>()
  for (const [name, path] of await sheetPaths(zip)) {
    const file = zip.file(path)
    if (!file || ((file as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0) > maxSheetXmlBytes) continue
    const xml = await file.async('string')
    const rows: number[] = []
    const cols: number[] = []
    for (const m of xml.matchAll(/<row\b[^>]*\bcollapsed="(?:1|true)"[^>]*>/g)) rows.push(Number(attributes(m[0]).r) - 1)
    for (const m of xml.matchAll(/<col\b[^>]*\bcollapsed="(?:1|true)"[^>]*>/g)) {
      const a = attributes(m[0])
      for (let c = Number(a.min); c <= Math.min(Number(a.max), Number(a.min) + 16); c++) cols.push(c - 1)
    }
    if (rows.length || cols.length) out.set(name, { rows: rows.filter((r) => r >= 0), cols: cols.filter((c) => c >= 0) })
  }
  return out
}

/**
 * ExcelJS marks every grouped row "collapsed", which means something else: the marks are replaced with the ones on the
 * summary rows and columns of collapsed groups, and the sheet says how deep its groups go.
 */
export async function writeOutline(zip: JSZip, sheetPath: string, outline: { rowDepth: number; colDepth: number; collapsedRows: number[]; collapsedCols: number[] }): Promise<void> {
  const file = zip.file(sheetPath)
  if (!file) return
  let xml = (await file.async('string')).replace(/(<(?:row|col)\b[^>]*?) collapsed="(?:1|true)"/g, '$1')
  for (const r of outline.collapsedRows) xml = xml.replace(new RegExp(`<row r="${r + 1}"(?=[ >/])`), `<row r="${r + 1}" collapsed="1"`)
  if (outline.collapsedCols.length) {
    // a <col> element can cover a run of equal columns: the summary column gets one of its own
    xml = xml.replace(/<col\b[^>]*\/>/g, (tag) => {
      const a = attributes(tag)
      const min = Number(a.min)
      const max = Number(a.max)
      const hits = outline.collapsedCols.map((c) => c + 1).filter((c) => c >= min && c <= max).sort((x, y) => x - y)
      if (!hits.length) return tag
      const piece = (from: number, to: number, extra = ''): string => tag.replace(/\bmin="\d+"/, `min="${from}"`).replace(/\bmax="\d+"/, `max="${to}"`).replace(/\s*\/>$/, `${extra}/>`)
      const out: string[] = []
      let from = min
      for (const c of hits) {
        if (c > from) out.push(piece(from, c - 1))
        out.push(piece(c, c, ' collapsed="1"'))
        from = c + 1
      }
      if (from <= max) out.push(piece(from, max))
      return out.join('')
    })
  }
  const depth = `${outline.rowDepth ? ` outlineLevelRow="${outline.rowDepth}"` : ''}${outline.colDepth ? ` outlineLevelCol="${outline.colDepth}"` : ''}`
  xml = xml.replace(/<sheetFormatPr\b[^>]*?\/>/, (tag) => tag.replace(/ outlineLevel(?:Row|Col)="\d+"/g, '').replace(/\s*\/>$/, `${depth}/>`))
  zip.file(sheetPath, xml)
}

/** The priorities of the data bars that hide their value, by sheet name (ExcelJS does not read that setting). */
export async function readHiddenBars(zip: JSZip, maxSheetXmlBytes: number): Promise<Map<string, Set<number>>> {
  const out = new Map<string, Set<number>>()
  for (const [name, path] of await sheetPaths(zip)) {
    const file = zip.file(path)
    if (!file || ((file as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0) > maxSheetXmlBytes) continue
    for (const m of (await file.async('string')).matchAll(/<cfRule\b([^>]*)>\s*<dataBar\b([^>]*)>/g)) {
      if (attributes(`<d${m[2]}>`).showValue === '0') (out.get(name) ?? out.set(name, new Set()).get(name)!).add(Number(attributes(`<c${m[1]}>`).priority))
    }
  }
  return out
}

/** ExcelJS always shows the value next to a data bar; this turns it off for the rules (by priority) that hide it. */
export async function hideDataBarValues(zip: JSZip, sheetPath: string, priorities: number[]): Promise<void> {
  const file = zip.file(sheetPath)
  if (!file || !priorities.length) return
  let xml = await file.async('string')
  for (const p of priorities) xml = xml.replace(new RegExp(`(<cfRule type="dataBar" priority="${p}">\\s*<dataBar)>`), '$1 showValue="0">')
  zip.file(sheetPath, xml)
}
