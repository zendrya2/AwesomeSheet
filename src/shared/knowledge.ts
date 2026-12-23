// The function wiki ("knowledge base"): Markdown files that classify every Excel function and describe how to solve
// everyday tasks, plus a small search over them. The assistant looks a request up here and hands the best matches to the
// model as reference (ADR-0005 still holds: the model writes a formula, the engine computes). Pure functions only (no
// DOM, no Node), so main, the benchmark and the tests share them.
//
// File format (see knowledge/README.md):
//   # Category                      one per file
//   ## Subcategory                  groups entries; also the section a table belongs to
//   ### NAME                        an entry; NAME is a function name, or a title for a recipe
//   - syntax: SUMIFS(sum_range, criteria_range1, criteria1, ...)
//   - use when: one sentence
//   - ask: phrases people say, comma separated
//   - example: =SUMIFS(D2:D13,B2:B13,"North")        (repeat the line for more examples)
//   - notes: ...   - instead: ...   - functions: A, B (recipes)   - do: step; step (playbooks, see parseSteps)
//   | NAME | syntax | what it does | keywords |     one-line entries for the long tail of functions

export type KbKind = 'function' | 'recipe'

export interface KbEntry {
  id: string
  kind: KbKind
  name: string
  category: string
  subcategory: string
  syntax?: string
  use: string
  ask: string[]
  examples: string[]
  notes?: string
  instead?: string
  functions: string[]
  /** Playbook steps: plain-English operations run one after another (only trusted for the user's own files). */
  steps: string[]
  /** How well the engine supports it: from the parity results (functions) or "verified" for recipes. */
  status?: 'verified' | 'differs' | 'missing'
  source: 'built-in' | 'user'
}

const FUNCTION_NAME = /^[A-Z][A-Z0-9]*(?:\.[A-Z0-9]+)*$/

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/** Reads one Markdown file. Unknown lines are ignored, so notes and prose can sit between entries. */
export function parseKnowledge(markdown: string, opts: { source?: 'built-in' | 'user'; kind?: KbKind; file?: string } = {}): KbEntry[] {
  const source = opts.source ?? 'built-in'
  const out: KbEntry[] = []
  let category = opts.file ?? 'General'
  let subcategory = ''
  let cur: (KbEntry & { _lastKey?: string }) | null = null

  const finish = (): void => {
    if (!cur) return
    const { _lastKey, ...e } = cur
    void _lastKey
    if (e.use || e.examples.length || e.syntax || e.steps.length) out.push(e)
    cur = null
  }
  const make = (name: string, kind: KbKind): KbEntry & { _lastKey?: string } => ({
    id: `${kind === 'function' ? 'fn' : 'rc'}:${source === 'user' ? 'user:' : ''}${kind === 'function' ? name.toUpperCase() : slug(name)}`,
    kind, name: kind === 'function' ? name.toUpperCase() : name, category, subcategory, use: '', ask: [], examples: [], functions: [], steps: [], source,
  })

  for (const raw of markdown.split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '')
    let m: RegExpExecArray | null
    if ((m = /^#\s+(.+)$/.exec(line))) { finish(); category = m[1].trim(); subcategory = ''; continue }
    if ((m = /^##\s+(.+)$/.exec(line))) { finish(); subcategory = m[1].trim(); continue }
    if ((m = /^###\s+(.+)$/.exec(line))) {
      finish()
      const name = m[1].trim()
      cur = make(name, opts.kind ?? (FUNCTION_NAME.test(name) ? 'function' : 'recipe'))
      continue
    }
    if (cur && (m = /^[-*]\s+([A-Za-z][A-Za-z ]*?):\s*(.*)$/.exec(line))) {
      const key = m[1].trim().toLowerCase()
      const value = m[2].trim()
      cur._lastKey = key
      setField(cur, key, value)
      continue
    }
    if (cur && /^\s{2,}\S/.test(line) && cur._lastKey) { // continuation of the previous bullet
      appendField(cur, cur._lastKey, line.trim())
      continue
    }
    // one-line entries: | NAME | syntax | what it does | keywords |
    if ((m = /^\|\s*([A-Z][A-Z0-9.]*)\s*\|(.*)\|\s*$/.exec(line)) && FUNCTION_NAME.test(m[1])) {
      finish()
      const cells = m[2].split('|').map((c) => c.trim())
      const e = make(m[1], 'function')
      e.syntax = cells[0] || undefined
      e.use = cells[1] ?? ''
      e.ask = splitList(cells[2] ?? '')
      out.push(e)
    }
  }
  finish()
  return out
}

const splitList = (s: string): string[] => s.split(/[,;]/).map((x) => x.trim().toLowerCase()).filter(Boolean)

function setField(e: KbEntry, key: string, value: string): void {
  switch (key) {
    case 'syntax': e.syntax = value; break
    case 'use when': case 'use': e.use = value; break
    case 'ask': e.ask.push(...splitList(value)); break
    case 'example': case 'examples': if (value) e.examples.push(value.replace(/^`|`$/g, '')); break
    case 'notes': case 'note': e.notes = value; break
    case 'instead': e.instead = value; break
    case 'functions': e.functions = value.split(/[,\s]+/).map((x) => x.trim().toUpperCase()).filter((x) => x && x !== 'NONE'); break
    case 'do': case 'steps': e.steps.push(...value.split(';').map((x) => x.trim()).filter(Boolean)); break
    case 'status': { const s = value.toLowerCase(); e.status = s.startsWith('missing') ? 'missing' : s.startsWith('differs') ? 'differs' : 'verified'; break }
  }
}

function appendField(e: KbEntry, key: string, more: string): void {
  switch (key) {
    case 'use when': case 'use': e.use = `${e.use} ${more}`.trim(); break
    case 'notes': case 'note': e.notes = `${e.notes ?? ''} ${more}`.trim(); break
    case 'syntax': e.syntax = `${e.syntax ?? ''} ${more}`.trim(); break
    case 'instead': e.instead = `${e.instead ?? ''} ${more}`.trim(); break
    case 'ask': e.ask.push(...splitList(more)); break
    case 'do': case 'steps': e.steps.push(...more.split(';').map((x) => x.trim()).filter(Boolean)); break
  }
}

// ---------------------------------------------------------------------------------------------------------
// search

const STOP = new Set(['a', 'an', 'the', 'of', 'in', 'on', 'at', 'to', 'for', 'and', 'or', 'my', 'me', 'this', 'that', 'these', 'those', 'is', 'are', 'was', 'be', 'it', 'its', 'with', 'from', 'by', 'as', 'i', 'you', 'we', 'please', 'can', 'could', 'would', 'want', 'need', 'give', 'show', 'tell', 'get', 'make', 'cell', 'cells', 'column', 'columns', 'row', 'rows', 'sheet', 'value', 'values', 'formula', 'excel', 'do', 'does', 'what', 'which', 'all'])

/** Question openings ("what is", "who is", "how many") say what kind of answer is wanted even though each word is common. */
const QUESTION = new Set(['what', 'who', 'which', 'how', 'is', 'are', 'does', 'do'])
const WH = new Set(['what', 'who', 'which', 'how'])

/** Very small stemmer: enough to match "totals/total", "counting/count", "ranked/rank", "averages/average". */
export function stem(w: string): string {
  let s = w
  if (s.length > 4 && s.endsWith('ies')) s = `${s.slice(0, -3)}y`
  else if (s.length > 4 && s.endsWith('ing')) s = s.slice(0, -3)
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2)
  else if (s.length > 3 && s.endsWith('es') && /(ch|sh|ss|x|z)es$/.test(s)) s = s.slice(0, -2)
  else if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) s = s.slice(0, -1)
  if (s.length > 3 && s.endsWith('e')) s = s.slice(0, -1)
  if (s.length > 3 && /([^aeiou])\1$/.test(s)) s = s.slice(0, -1) // runn -> run, summ -> sum
  return s
}

/** Lower-case words; "XLOOKUP", "STDEV.S" and "5%" style tokens survive as words. */
function words(text: string): string[] {
  return (text.toLowerCase().match(/[a-z][a-z0-9.]*[a-z0-9]|[a-z0-9]/g) ?? []).map((w) => w.replace(/\.+$/, ''))
}

export function tokens(text: string, keepStop = false): string[] {
  return words(text).filter((w) => keepStop || !STOP.has(w)).map(stem).filter((w) => w.length > 1)
}

/** Stemmed words plus pairs of neighbouring words ("how many" -> how~many), so phrases match as phrases. Stop words never count. */
function terms(text: string): string[] {
  const ws = words(text)
  const out: string[] = []
  for (let i = 0; i + 1 < ws.length; i++) if (WH.has(ws[i]) && QUESTION.has(ws[i + 1])) out.push(`${ws[i]}~${ws[i + 1]}`)
  for (let i = 0; i < ws.length; i++) {
    if (STOP.has(ws[i])) continue
    const s = stem(ws[i])
    if (s.length > 1) out.push(s)
    if (i + 1 < ws.length && !STOP.has(ws[i + 1])) {
      const s2 = stem(ws[i + 1])
      if (s.length > 1 && s2.length > 1) out.push(`${s}~${s2}`)
    }
  }
  return out
}

interface Doc { entry: KbEntry; tf: Map<string, number>; len: number }

export interface Hit { entry: KbEntry; score: number; exact: boolean }

const W = { name: 6, ask: 4, use: 2, category: 1, notes: 0.3, syntax: 1, example: 1 }

function weighted(entry: KbEntry): Map<string, number> {
  const tf = new Map<string, number>()
  const add = (text: string, w: number): void => { for (const t of terms(text)) tf.set(t, (tf.get(t) ?? 0) + w) }
  add(entry.name.replace(/[._]/g, ' '), W.name)
  tf.set(stem(entry.name.toLowerCase()), (tf.get(stem(entry.name.toLowerCase())) ?? 0) + W.name)
  // ISBLANK / ISNUMBER / COUNTBLANK: people say "is blank", "number", "blank"
  const prefix = /^(IS|COUNT)([A-Z]{3,})$/.exec(entry.name)
  if (prefix && entry.kind === 'function') add(prefix[2], W.name)
  for (const a of entry.ask) add(a, W.ask)
  add(entry.use, W.use)
  add(`${entry.category} ${entry.subcategory}`, W.category)
  if (entry.notes) add(entry.notes, W.notes)
  if (entry.syntax) add(entry.syntax.replace(/[(),\[\]_]/g, ' '), W.syntax)
  // examples only link an entry to the functions it uses (their cell references and sample values would just be noise)
  for (const ex of entry.examples) for (const m of ex.matchAll(/([A-Z][A-Z0-9.]*)\(/g)) tf.set(stem(m[1].toLowerCase()), (tf.get(stem(m[1].toLowerCase())) ?? 0) + W.example)
  for (const f of entry.functions) tf.set(stem(f.toLowerCase()), (tf.get(stem(f.toLowerCase())) ?? 0) + 1)
  return tf
}

export class KnowledgeIndex {
  private docs: Doc[] = []
  private df = new Map<string, number>()
  private avgLen = 1
  private byName = new Map<string, KbEntry>()

  constructor(entries: KbEntry[]) {
    // later entries with the same id replace earlier ones: the user's files override the built-in wiki
    const unique = new Map<string, KbEntry>()
    for (const e of entries) unique.set(e.id.replace(':user:', ':'), e)
    for (const e of unique.values()) {
      const tf = weighted(e)
      let len = 0
      for (const v of tf.values()) len += v
      this.docs.push({ entry: e, tf, len })
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1)
      if (e.kind === 'function') this.byName.set(e.name.toUpperCase(), e)
    }
    this.avgLen = this.docs.reduce((a, d) => a + d.len, 0) / Math.max(1, this.docs.length)
  }

  get size(): number { return this.docs.length }
  entries(): KbEntry[] { return this.docs.map((d) => d.entry) }
  find(name: string): KbEntry | undefined { return this.byName.get(name.toUpperCase()) }

  /** Function names written in the request ("use XLOOKUP", "with SUMIFS"). */
  private mentioned(request: string): KbEntry[] {
    const found: KbEntry[] = []
    for (const w of request.match(/[A-Za-z][A-Za-z0-9.]*[A-Za-z0-9]/g) ?? []) {
      const e = this.byName.get(w.toUpperCase())
      // only when written as a function would be: upper case, or followed by "(" , or a name that is not an ordinary word
      if (e && (w === w.toUpperCase() || /\w\(/.test(request) || w.includes('.')) && !found.includes(e)) found.push(e)
    }
    return found
  }

  /**
   * Best matches for a request. `ignore` lists words that name the user's own data (column headers, values in the sheet):
   * they say what the data is, not what to do with it, so they are left out of the search.
   */
  search(request: string, opts: { limit?: number; minScore?: number; relative?: number; kinds?: KbKind[]; ignore?: string[] } = {}): Hit[] {
    const limit = opts.limit ?? 3
    const ignore = new Set((opts.ignore ?? []).flatMap((w) => tokens(w)))
    const q = terms(request).filter((t) => !t.split('~').some((part) => ignore.has(part)))
    if (q.length === 0) return []
    const N = this.docs.length
    const k1 = 1.2
    const b = 0.75
    const scored: Hit[] = []
    const mentions = new Set(this.mentioned(request).map((e) => e.id))
    for (const d of this.docs) {
      if (opts.kinds && !opts.kinds.includes(d.entry.kind)) continue
      let score = 0
      const seen = new Set<string>()
      for (const t of q) {
        if (seen.has(t)) continue
        seen.add(t)
        const tf = d.tf.get(t)
        if (!tf) continue
        const df = this.df.get(t) ?? 1
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5))
        const phrase = t.includes('~') ? 1.6 : 1
        score += phrase * idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * d.len) / this.avgLen)))
      }
      if (d.entry.examples.length > 0) score *= 1.15 // a fully written entry beats a one-line row that matches equally well
      const exact = mentions.has(d.entry.id)
      if (exact) score += 12
      if (score > 0) scored.push({ entry: d.entry, score, exact })
    }
    scored.sort((a, b2) => b2.score - a.score)
    const top = scored[0]?.score ?? 0
    const min = Math.max(opts.minScore ?? 0, top * (opts.relative ?? 0.5))
    return scored.filter((h) => h.score >= min).slice(0, limit)
  }
}

// ---------------------------------------------------------------------------------------------------------
// what the model is shown

export const REFERENCE_HEADER = 'Reference (patterns that fit this request; adapt ranges and criteria to this sheet, and ignore one that does not fit):'

const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim()
const ensureStop = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`)

/** One compact line per hit: what it is, when to use it, one example. */
export function renderEntry(e: KbEntry): string {
  const head = e.kind === 'function' ? (e.syntax ?? `${e.name}(...)`) : e.name
  const parts = [`${head}: ${ensureStop(oneLine(e.use))}`]
  if (e.notes && e.kind === 'function' && oneLine(e.notes).length <= 110) parts.push(ensureStop(oneLine(e.notes)))
  if (e.instead) parts.push(`Instead: ${ensureStop(oneLine(e.instead))}`)
  if (e.status === 'missing') parts.unshift('NOT AVAILABLE here.')
  if (e.examples[0]) parts.push(`e.g. ${oneLine(e.examples[0])}`)
  return `- ${parts.join(' ')}`
}

/** The reference block for a prompt, limited to `maxChars` (about 4 characters per token). Empty when nothing fits. */
export function renderReference(hits: Hit[], maxChars = 700): string {
  const lines: string[] = []
  let used = REFERENCE_HEADER.length
  for (const h of hits) {
    const line = renderEntry(h.entry)
    if (used + line.length + 1 > maxChars && lines.length > 0) break
    lines.push(line)
    used += line.length + 1
  }
  return lines.length ? `${REFERENCE_HEADER}\n${lines.join('\n')}` : ''
}

/** Names of the entries behind a reference block, for the "from the function guide" note on the card. */
export const referenceNames = (hits: Hit[]): string[] => hits.map((h) => h.entry.name)

// ---------------------------------------------------------------------------------------------------------
// looking a request up for the assistant

type Scalar = string | number | boolean | null

/** The words that name the user's own data: column headers and the text cells of the sample rows (also on other sheets). */
export function dataWords(ctx: { headers: string[]; sampleRows: Scalar[][]; others?: { headers: string[]; sampleRows: Scalar[][] }[] }): string[] {
  const words = new Set<string>()
  for (const part of [ctx, ...(ctx.others ?? [])]) {
    for (const h of part.headers) if (h) words.add(h)
    for (const row of part.sampleRows) for (const v of row) if (typeof v === 'string' && v.length <= 40) words.add(v)
  }
  return [...words]
}

/** A hit must score at least this much (BM25 units) before it is shown to the model: a weak match is worse than none. */
export const MIN_SCORE = 6

/** BM25 scores grow with the size of the wiki, so a small collection (the user's own notes) needs a lower bar. */
export const minScoreFor = (entries: number): number => MIN_SCORE * Math.min(1, Math.max(0.15, Math.log10(Math.max(entries, 1)) / Math.log10(600)))

export interface Lookup {
  /** The block to put in the prompt; empty when nothing fits. */
  text: string
  /** Names of the entries it came from. */
  names: string[]
}

export function lookup(index: KnowledgeIndex | null, request: string, ctx: Parameters<typeof dataWords>[0], opts: { limit?: number; maxChars?: number; minScore?: number } = {}): Lookup {
  if (!index) return { text: '', names: [] }
  const hits = index.search(request, { limit: opts.limit ?? 3, relative: 0.55, minScore: opts.minScore ?? minScoreFor(index.size), ignore: dataWords(ctx) })
  const text = renderReference(hits, opts.maxChars ?? 700)
  return text ? { text, names: referenceNames(hits).slice(0, text.split('\n').length - 1) } : { text: '', names: [] }
}

// ---------------------------------------------------------------------------------------------------------
// playbooks: steps written down in the wiki ("- do: trim spaces; convert text to numbers; delete empty rows")

const spaced = (s: string): string => ` ${s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `

/**
 * The entry with steps whose name or one of whose "ask" phrases appears in the request as whole words (the longest
 * phrase wins). Exact phrases, not fuzzy search: a playbook changes the sheet, so it must be asked for by name.
 */
export function findPlaybook(index: KnowledgeIndex | null, request: string): KbEntry | null {
  if (!index) return null
  const text = spaced(request)
  let best: { entry: KbEntry; len: number } | null = null
  for (const e of index.entries()) {
    if (e.steps.length === 0) continue
    for (const raw of [e.name, ...e.ask]) {
      const p = spaced(raw)
      if (p.trim().length < 6) continue
      if (text.includes(p) && (!best || p.length > best.len)) best = { entry: e, len: p.length }
    }
  }
  return best?.entry ?? null
}

// ---------------------------------------------------------------------------------------------------------
// the wiki as help: "how do I use XLOOKUP?", "which function counts unique values?"

/** What the assistant card shows for a help question. */
export interface WikiAnswer {
  title: string
  /** One short line per fact: syntax, when to use it, examples, advice. */
  lines: string[]
}

export function describeEntry(e: KbEntry): WikiAnswer {
  const lines: string[] = []
  if (e.status === 'missing') lines.push('Not available in AwesomeSheet (it needs something this app does not have).')
  if (e.kind === 'function' && e.syntax) lines.push(e.syntax)
  if (e.use) lines.push(`Use it when ${e.use.replace(/^you need( to)? /, (_m, to) => (to ? 'you want to ' : 'you want '))}`.replace(/\.?$/, '.'))
  for (const ex of e.examples.slice(0, 3)) lines.push(`Example: ${ex}`)
  if (e.notes) lines.push(`Note: ${e.notes.replace(/\.?$/, '.')}`)
  if (e.instead) lines.push(`Instead: ${e.instead.replace(/\.?$/, '.')}`)
  if (e.functions.length) lines.push(`Uses: ${e.functions.join(', ')}`)
  return { title: e.name, lines }
}

const HELP_FORMS = [
  /^(?:how (?:do|can|should) (?:i|you|we) (?:use|write|apply)|how to use|how does|what does|explain|describe|syntax (?:of|for)|help (?:me )?with|tell me about|show me how to use|what is the syntax (?:of|for))\s+(?:the\s+)?([A-Za-z][A-Za-z0-9.]*)(?:\s+(?:function|formula))?(?:\s+(?:work|do|mean))?$/i,
  /^what(?:'s| is| does)\s+(?:the\s+)?([A-Z][A-Z0-9.]*)(?:\s+(?:function|formula))?(?:\s+(?:do|mean|work))?$/,
]
const WHICH = /^(?:which|what)\s+(?:excel\s+)?(?:function|formula|functions|formulas)\s+(?:should i use\s+)?(?:to\s+|for\s+|can\s+|do i use\s+(?:to\s+|for\s+)?)?(.+)$/i

/**
 * Answers a question about functions from the wiki, or null when the request is not one. It only reacts to questions about a
 * function by name ("how do I use X", "explain X", "what does X do") or "which function ..." questions, so that formula
 * requests such as "what is the average of column D" are left to the formula assistant.
 */
export function answerHelp(index: KnowledgeIndex | null, request: string): KbEntry[] | null {
  if (!index) return null
  const text = request.trim().replace(/[?!.\s]+$/, '')
  if (!text || text.length > 200) return null
  for (const re of HELP_FORMS) {
    const m = re.exec(text)
    const entry = m ? index.find(m[1]) : undefined
    if (entry) return [entry]
  }
  const w = WHICH.exec(text)
  if (w) {
    const hits = index.search(w[1], { limit: 3, relative: 0.5, minScore: minScoreFor(index.size) * 0.8 })
    return hits.length ? hits.map((h) => h.entry) : null
  }
  return null
}
