// Corrections to Univer's built-in worksheet functions where they differ from Excel (found by the differential
// test against LibreOffice). Each fix subclasses Univer's own implementation, so everything else
// about the function (argument checking, arrays, error handling) stays Univer's. Call applyExcelFixes() BEFORE
// createUniver(): the function maps are read when the engine plugin registers its functions.
import {
  ArrayValueObject, BaseValueObject, ErrorType, ErrorValueObject, NumberValueObject, StringValueObject,
  functionDate, functionStatistical, functionText,
} from '@univerjs/engine-formula'

type FnRow = [new (...a: never[]) => unknown, string]
type AnyFn = new (...a: never[]) => { calculate(...args: BaseValueObject[]): BaseValueObject }

function patch(map: unknown[][], name: string, make: (Orig: AnyFn) => AnyFn): void {
  const row = map.find((r) => r[1] === name) as FnRow | undefined
  if (!row) throw new Error(`excelFixes: function ${name} not found in Univer's function map`)
  row[0] = make(row[0] as AnyFn) as unknown as FnRow[0]
}

// ---- DOLLAR: Excel returns "$1,234.57"; Univer appended a space (the "_)" padding of the accounting format).
function trimTrailingSpace(v: BaseValueObject): BaseValueObject {
  if (v instanceof ArrayValueObject) return v.mapValue((c) => trimTrailingSpace(c as BaseValueObject)) as unknown as BaseValueObject
  return v.isString() && /\s$/.test(String(v.getValue())) ? StringValueObject.create(String(v.getValue()).replace(/\s+$/, '')) : v
}

// ---- AVERAGEA, STDEVA, STDEVPA, VARA, VARPA, MAXA, MINA: in Excel, text inside a *reference* counts as 0, even
// when it looks like a number ("7" in a cell is text). Univer converted such text to its numeric value.
function textInRangesCountsAsZero(Orig: AnyFn): AnyFn {
  return class extends Orig {
    calculate(...args: BaseValueObject[]): BaseValueObject {
      const fixed = args.map((a) => (a instanceof ArrayValueObject ? (a.mapValue((c) => (c && c.isString() ? NumberValueObject.create(0) : c)) as BaseValueObject) : a))
      return super.calculate(...fixed)
    }
  }
}

// ---- WORKDAY.INTL: Univer returned a day-of-month-like number; rebuilt after Excel's definition.
// Weekend codes: 1-7 two-day weekends (Sat+Sun, Sun+Mon, ... Fri+Sat), 11-17 single day (Sun ... Sat), or a 7-character
// "Monday..Sunday" string of 0/1.
const TWO_DAY: Record<number, number[]> = { 1: [6, 0], 2: [0, 1], 3: [1, 2], 4: [2, 3], 5: [3, 4], 6: [4, 5], 7: [5, 6] } // JS weekday, 0 = Sunday
function weekendDays(code: unknown): Set<number> | null {
  if (code === undefined || code === null || code === '') return new Set(TWO_DAY[1])
  if (typeof code === 'string' && /^[01]{7}$/.test(code)) {
    const s = new Set<number>()
    ;[...code].forEach((ch, i) => { if (ch === '1') s.add((i + 1) % 7) }) // string starts on Monday
    return s.size === 7 ? null : s
  }
  const n = Number(code)
  if (Number.isInteger(n) && TWO_DAY[n]) return new Set(TWO_DAY[n])
  if (Number.isInteger(n) && n >= 11 && n <= 17) return new Set([n - 11])
  return null
}
const serialWeekday = (serial: number): number => (((serial - 1) % 7) + 7) % 7 // Excel serials in the 1900 system, after 1900-03-01

/** A single-cell reference reaches functions as a 1x1 array; treat it as the scalar it stands for. */
function unwrap(v: BaseValueObject | undefined): BaseValueObject | undefined {
  if (v instanceof ArrayValueObject && v.getRowCount() === 1 && v.getColumnCount() === 1) return v.getFirstCell()
  return v
}

function workdayIntl(Orig: AnyFn): AnyFn {
  return class extends Orig {
    calculate(startArg: BaseValueObject, daysArg: BaseValueObject, weekendArg?: BaseValueObject, holidays?: BaseValueObject): BaseValueObject {
      const start = unwrap(startArg) as BaseValueObject
      const days = unwrap(daysArg) as BaseValueObject
      const weekend = unwrap(weekendArg)
      // real arrays (several start dates, ...) keep Univer's own array handling
      if ([start, days, weekend].some((a) => a instanceof ArrayValueObject)) return super.calculate(startArg, daysArg, weekendArg as BaseValueObject, holidays as BaseValueObject)
      for (const a of [start, days, weekend, holidays]) if (a && a.isError()) return a
      const s = Math.trunc(Number(start.getValue()))
      const n = Math.trunc(Number(days.getValue()))
      if (!Number.isFinite(s) || !Number.isFinite(n) || s < 0) return ErrorValueObject.create(ErrorType.VALUE)
      const off = weekendDays(weekend && !weekend.isNull() ? weekend.getValue() : undefined)
      if (!off) return ErrorValueObject.create(ErrorType.VALUE)
      const hol = new Set<number>()
      if (holidays) {
        const add = (v: BaseValueObject | null | undefined): void => { if (v && v.isNumber()) hol.add(Math.trunc(Number(v.getValue()))) }
        if (holidays instanceof ArrayValueObject) holidays.iterator((v) => { add(v as BaseValueObject); return false })
        else add(holidays)
      }
      let d = s
      let left = Math.abs(n)
      const step = n < 0 ? -1 : 1
      while (left > 0) {
        d += step
        if (d < 0) return ErrorValueObject.create(ErrorType.NUM)
        if (!off.has(serialWeekday(d)) && !hol.has(d)) left--
      }
      return NumberValueObject.create(d)
    }
  }
}

let applied = false
export function applyExcelFixes(): void {
  if (applied) return
  applied = true
  patch(functionText as unknown as unknown[][], 'DOLLAR', (Orig) => class extends Orig {
    calculate(...args: BaseValueObject[]): BaseValueObject { return trimTrailingSpace(super.calculate(...args)) }
  })
  for (const name of ['AVERAGEA', 'STDEVA', 'STDEVPA', 'VARA', 'VARPA', 'MAXA', 'MINA']) {
    patch(functionStatistical as unknown as unknown[][], name, textInRangesCountsAsZero)
  }
  patch(functionDate as unknown as unknown[][], 'WORKDAY.INTL', workdayIntl)
}
