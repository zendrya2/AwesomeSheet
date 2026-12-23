// "Summarise this table" (ADR-0038): what each column holds, worked out by the app itself (the model never computes,
// ADR-0005). Pure code with unit tests.

export interface OverviewColumn {
  header: string
  /** The data cells only (no heading). */
  values: (string | number | boolean | null)[]
  isDate: boolean
}

const MAX_LISTED = 12
/** Numbers whose total means nothing: codes, years, phone numbers... */
const LABEL_LIKE = /(?:^|[\s_-])(?:id|no|nr|number|code|zip|postcode|year|phone|mobile|age|ref|sku)(?:$|[\s_.#-])|#|\bno\.$/i

const num = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export function dateText(serial: number): string {
  const d = new Date((Math.floor(serial) - 25569) * 86400000)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
}
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export const isLabelLike = (header: string): boolean => LABEL_LIKE.test(header.trim())

function common(texts: string[]): string {
  const counts = new Map<string, { text: string; n: number }>()
  for (const t of texts) {
    const k = t.toLowerCase()
    const seen = counts.get(k)
    if (seen) seen.n++
    else counts.set(k, { text: t, n: 1 })
  }
  const distinct = counts.size
  const top = [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 3)
  if (top[0].n === 1) return distinct === 1 ? `"${top[0].text}"` : 'all different'
  return `${plural(distinct, 'different value')}, most often ${top.map((x) => `${x.text} (${x.n})`).join(', ')}`
}

/** One line for a column. */
function describeColumn(c: OverviewColumn, name: string): string {
  const filled = c.values.filter((v): v is string | number | boolean => v !== null && v !== '')
  const empty = c.values.length - filled.length
  if (!filled.length) return `${name}: empty`
  const numbers = filled.filter((v): v is number => typeof v === 'number')
  const others = filled.filter((v) => typeof v !== 'number').map(String)
  let what: string
  if (numbers.length >= filled.length * 0.8 && numbers.length > 0) {
    let lo = numbers[0]
    let hi = numbers[0]
    let sum = 0
    for (const n of numbers) { lo = Math.min(lo, n); hi = Math.max(hi, n); sum += n }
    if (c.isDate) what = `dates from ${dateText(lo)} to ${dateText(hi)}`
    else if (LABEL_LIKE.test(c.header.trim())) what = `numbers from ${lo} to ${hi}, ${plural(new Set(numbers).size, 'different one', 'different ones')}`
    else what = `numbers from ${num(lo)} to ${num(hi)}, total ${num(sum)}, average ${num(sum / numbers.length)}`
    if (others.length) what += `; ${plural(others.length, 'cell is', 'cells are')} text instead (${others.slice(0, 3).map((t) => `"${t}"`).join(', ')})`
  } else {
    what = `text, ${common(filled.map(String))}`
  }
  return `${name}: ${what}${empty ? `; ${plural(empty, 'empty cell')}` : ''}`
}

/** The lines of the overview. `range` is how the table is written, such as A1:D9. */
export function describeTable(range: string, columns: OverviewColumn[]): string[] {
  const rows = columns[0]?.values.length ?? 0
  const lines = [`${range}: ${plural(rows, 'row')} and ${plural(columns.length, 'column')}.`]
  columns.slice(0, MAX_LISTED).forEach((c, i) => lines.push(describeColumn(c, c.header.trim() || `Column ${i + 1}`)))
  if (columns.length > MAX_LISTED) lines.push(`And ${plural(columns.length - MAX_LISTED, 'more column')}.`)
  const seen = new Set<string>()
  let copies = 0
  for (let r = 0; r < rows; r++) {
    const row = columns.map((c) => c.values[r])
    if (row.every((v) => v === null || v === '')) continue
    const k = JSON.stringify(row.map((v) => (typeof v === 'string' ? v.trim().toLowerCase() : v)))
    if (seen.has(k)) copies++
    else seen.add(k)
  }
  if (copies) lines.push(`${plural(copies, 'row is', 'rows are')} an exact copy of an earlier row (Data > Remove Duplicates takes them out).`)
  return lines
}
