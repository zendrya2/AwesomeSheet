// Worksheet functions that Univer lacks or gets wrong, implemented here and registered with the formula engine
// (registerFunction replaces built-ins of the same name). Only functions whose results can be made exactly Excel-like
// within the plain "scalars and 2-D arrays" calling convention live here; some cannot
// (e.g. TRIMRANGE needs to see blank cells, but custom functions receive blanks as 0).
import type { UniverAPI } from './sheet'

type Scalar = string | number | boolean | null
const first = (v: unknown): Scalar => (Array.isArray(v) ? ((v as unknown[][])[0]?.[0] as Scalar) ?? null : (v as Scalar))
const NUM = /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/

/** FILTERXML(xml, xpath): text of the matching nodes (one value, or a column when several match). */
export function filterXml(xmlArg: unknown, xpathArg: unknown): Scalar | Scalar[][] {
  try {
    const xml = String(first(xmlArg) ?? '')
    const xpath = String(first(xpathArg) ?? '')
    const doc = new DOMParser().parseFromString(xml, 'application/xml')
    if (doc.getElementsByTagName('parsererror').length > 0) return '#VALUE!'
    const res = doc.evaluate(xpath, doc, null, XPathResult.ANY_TYPE, null)
    switch (res.resultType) {
      case XPathResult.NUMBER_TYPE: return res.numberValue
      case XPathResult.STRING_TYPE: return res.stringValue
      case XPathResult.BOOLEAN_TYPE: return res.booleanValue
      default: {
        const out: Scalar[] = []
        for (let n = res.iterateNext(); n; n = res.iterateNext()) {
          const t = (n.textContent ?? '').trim()
          out.push(NUM.test(t) ? Number(t) : t)
        }
        if (out.length === 0) return '#N/A'
        return out.length === 1 ? out[0] : out.map((x) => [x])
      }
    }
  } catch {
    return '#VALUE!'
  }
}

/** INFO(type_text): the subset of Excel's environment queries that make sense here. */
export function info(typeArg: unknown, sheetCount: () => number): Scalar {
  switch (String(first(typeArg) ?? '').toLowerCase()) {
    case 'recalc': return 'Automatic'
    case 'numfile': return sheetCount()
    case 'system': return 'pcdos'
    case 'osversion': return 'Windows (32-bit) NT 10.00'
    case 'release': return '16.0'
    case 'origin': return '$A:$A1'
    case 'directory': return ''
    case 'memavail': case 'memused': case 'totmem': return '#N/A'
    default: return '#VALUE!'
  }
}

/** PHONETIC(ref): without phonetic (furigana) data Excel returns the cell's text. */
export const phonetic = (ref: unknown): string => String(first(ref) ?? '')

/** Lifecycle stage "Steady" (3): the engine has finished registering its own built-ins. */
const STEADY = 3
/** Fallback if the lifecycle event never reaches us. */
const FALLBACK_MS = 6000

export function registerExcelExtras(api: UniverAPI): void {
  let done = false
  const register = (): void => {
    if (done) return
    done = true
    const fx = api.getFormula()
    fx.registerFunction('FILTERXML', (x, p) => filterXml(x, p) as never, 'Returns specific data from XML content using the specified XPath')
    fx.registerFunction('INFO', (t) => info(t, () => api.getActiveWorkbook()?.getSheets().length ?? 1) as never, 'Returns information about the current operating environment')
    fx.registerFunction('PHONETIC', (r) => phonetic(r), 'Extracts the phonetic (furigana) characters from a text string')
    // Registering earlier is useless: the engine registers its built-ins afterwards and they win. Formulas that were
    // loaded before this point were calculated with those, so recalculate.
    setTimeout(() => { try { fx.executeCalculation() } catch { /* nothing to recalculate yet */ } }, 500)
  }
  api.addEvent(api.Event.LifeCycleChanged, (e) => { if ((e as { stage?: number }).stage === STEADY) register() })
  setTimeout(register, FALLBACK_MS)
}
