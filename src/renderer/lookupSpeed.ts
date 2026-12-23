// Exact-match lookups over long columns (VLOOKUP and XLOOKUP with an exact match, MATCH and XMATCH with 0) are
// answered from an index of the column instead of comparing every row for every lookup: 1,000 lookups over 50,000
// rows took 57 s (open question Q21). The index belongs to the array the engine builds for the range and lives as
// long as it does, so it can never be stale. scripts/test-lookup.mjs compares the answers with the engine's own.
// Call applyLookupSpeed() before createUniver().
import { ArrayValueObject, BaseFunction, ErrorValueObject, functionLookup, normalizeTextForComparison, stripErrorMargin } from '@univerjs/engine-formula'

/** Shorter columns are searched quickly enough as they are. */
export const MIN_INDEXED_ROWS = 500

/** The parts of the engine's value objects used here (their types are not all public). */
interface Value {
  isNull(): boolean
  isError(): boolean
  isArray(): boolean
  isNumber(): boolean
  isString(): boolean
  isBoolean(): boolean
  getValue(): unknown
}
interface Column {
  getRowCount(): number
  getColumnCount(): number
  get(row: number, column: number): Value | null | undefined
}
type Index = Map<string, { first: number; last: number }>
type Method = (this: unknown, ...args: never[]) => unknown

/** null = searched once so far; the index is only worth building when the same column is searched again. */
const indexes = new WeakMap<object, Index | null>()

/**
 * The keys an item is found under, matching how the engine compares: numbers equal numbers only (the lookup
 * functions allow for rounding error, MATCH does not), text equals text whatever its case, TRUE and FALSE equal
 * themselves.
 */
function keysOf(item: Value): string[] {
  if (item.isNumber()) return [`n${stripErrorMargin(Number(item.getValue()))}`, `x${Number(item.getValue())}`]
  if (item.isString()) return [`s${normalizeTextForComparison(String(item.getValue()))}`]
  if (item.isBoolean()) return [`b${String(item.getValue())}`]
  return []
}

function build(column: Column): Index {
  const index: Index = new Map()
  const rows = column.getRowCount()
  for (let r = 0; r < rows; r++) {
    const item = column.get(r, 0)
    if (!item || item.isNull() || item.isError()) continue
    for (const key of keysOf(item)) {
      const found = index.get(key)
      if (found) found.last = r
      else index.set(key, { first: r, last: r })
    }
  }
  return index
}

/**
 * The row of `column` holding `value` (the first, or the last), -1 when it is not there, undefined when the index
 * does not apply and the engine should search as it always does.
 */
function indexedRow(column: Column, value: Value, first: boolean, exactNumbers: boolean): number | undefined {
  if (column.getColumnCount() !== 1 || column.getRowCount() < MIN_INDEXED_ROWS) return undefined
  if (!value || value.isArray() || value.isNull() || value.isError()) return undefined
  // wildcards are patterns, and an empty text has rules of its own
  if (value.isString() && /[*?]|^$/.test(String(value.getValue()))) return undefined
  // some of these functions also find 0 and FALSE in blank cells: rare enough to leave to the engine
  if (value.isNumber() ? Number(value.getValue()) === 0 : value.isBoolean() && value.getValue() === false) return undefined
  let index = indexes.get(column)
  if (index === undefined) {
    indexes.set(column, null)
    return undefined
  }
  if (index === null) indexes.set(column, (index = build(column)))
  const keys = keysOf(value)
  const key = value.isNumber() ? keys[exactNumbers ? 1 : 0] : keys[0]
  if (key === undefined) return undefined
  const found = index.get(key)
  return found ? (first ? found.first : found.last) : -1
}

function replace(proto: object, name: string, make: (original: Method) => Method): void {
  const methods = proto as Record<string, Method | undefined>
  const original = methods[name]
  if (typeof original !== 'function') throw new Error(`lookupSpeed: ${name} is no longer part of Univer's formula engine`)
  methods[name] = make(original)
}

function lookupClass(name: string): object {
  const entry = (functionLookup as unknown as [{ prototype: object }, string][]).find(([, n]) => n === name)
  if (!entry) throw new Error(`lookupSpeed: ${name} is no longer part of Univer's formula engine`)
  return entry[0].prototype
}

const at = (row: number): { row: number; column: number } | undefined => (row < 0 ? undefined : { row, column: 0 })

let applied = false
export function applyLookupSpeed(): void {
  if (applied) return
  applied = true

  // VLOOKUP
  replace(BaseFunction.prototype, 'equalSearch', (original) => function (this: unknown, ...args: never[]) {
    const [value, search, result, isFirst = true] = args as unknown as [Value, Column, Column, boolean?]
    const row = result.getColumnCount() === 1 && result.getRowCount() === search.getRowCount() ? indexedRow(search, value, isFirst, false) : undefined
    if (row === undefined) return original.apply(this, args)
    return (row < 0 ? undefined : result.get(row, 0)) || ErrorValueObject.create('#N/A' as never)
  })

  // XLOOKUP
  replace(lookupClass('XLOOKUP'), '_findExactPosition', (original) => function (this: unknown, ...args: never[]) {
    const [value, search, isFirst] = args as unknown as [Value, Column, boolean]
    const row = indexedRow(search, value, isFirst, false)
    return row === undefined ? original.apply(this, args) : at(row)
  })

  // XMATCH with match mode 0: it asks for the matches and then takes the first or the last
  replace(lookupClass('XMATCH'), '_exactMatches', (original) => function (this: unknown, ...args: never[]) {
    const [search, value] = args as unknown as [Column, Value]
    const first = indexedRow(search, value, true, false)
    if (first === undefined) return original.apply(this, args)
    return { getFirstTruePosition: () => at(first), getLastTruePosition: () => at(indexedRow(search, value, false, false) as number) }
  })

  // MATCH with match type 0
  replace(ArrayValueObject.prototype, 'orderSearch', (original) => function (this: unknown, ...args: never[]) {
    const [value, searchType = 1, isDesc = false, isFuzzy = false, , literalText = false] = args as unknown as [Value, number?, boolean?, boolean?, boolean?, boolean?]
    const row = searchType === 0 && !isFuzzy && !literalText ? indexedRow(this as Column, value, !isDesc, true) : undefined
    return row === undefined ? original.apply(this, args) : at(row)
  })

  // an array that is changed gets a new index
  replace(ArrayValueObject.prototype, '_clearCache', (original) => function (this: unknown, ...args: never[]) {
    indexes.delete(this as object)
    return original.apply(this, args)
  })
}
