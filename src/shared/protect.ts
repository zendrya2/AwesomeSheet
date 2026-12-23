// Protect sheet (ADR-0040): as in Excel, every cell is locked unless it is marked unlocked, and a protected sheet only lets
// unlocked cells change. The grid library protects ranges, so the locked cells are described as rectangles. Pure code.

/** [firstRow, firstColumn, lastRow, lastColumn], 0-based and inclusive. */
export type Block = [number, number, number, number]

/**
 * The sheet (rows x cols) without the unlocked cells, as rectangles. `unlocked` maps a row to the columns unlocked in it.
 * Rows with the same unlocked columns next to each other share their rectangles. Null when there would be more than `max`.
 */
export function lockedBlocks(rows: number, cols: number, unlocked: ReadonlyMap<number, ReadonlySet<number>>, max = 500): Block[] | null {
  const blocks: Block[] = []
  const gapsOf = (row: number): string => {
    const taken = [...(unlocked.get(row) ?? [])].filter((c) => c >= 0 && c < cols).sort((a, b) => a - b)
    const gaps: [number, number][] = []
    let from = 0
    for (const c of taken) {
      if (c > from) gaps.push([from, c - 1])
      from = c + 1
    }
    if (from < cols) gaps.push([from, cols - 1])
    return JSON.stringify(gaps)
  }
  // only rows that have an unlocked cell differ from a fully locked row
  const special = [...unlocked.keys()].filter((r) => r >= 0 && r < rows).sort((a, b) => a - b)
  const full = JSON.stringify([[0, cols - 1]])
  let start = 0
  let key = ''
  const close = (end: number): boolean => {
    for (const [c0, c1] of JSON.parse(key) as [number, number][]) blocks.push([start, c0, end, c1])
    return blocks.length <= max
  }
  let next = 0 // the next row whose unlocked cells have not been looked at
  const step = (row: number, k: string): boolean => {
    if (key === '') { start = row; key = k; return true }
    if (k === key) return true
    const ok = close(row - 1)
    start = row
    key = k
    return ok
  }
  for (const row of special) {
    if (row > next && !step(next, full)) return null
    if (!step(row, gapsOf(row))) return null
    next = row + 1
  }
  if (next < rows && !step(next, full)) return null
  return key === '' || close(rows - 1) ? blocks : null
}
