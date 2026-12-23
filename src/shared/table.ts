// Where a table's headings are: many sheets have a title (and a gap) above them.

const isFilled = (v: unknown): boolean => v !== null && v !== undefined && v !== ''
const count = (row: readonly unknown[]): number => row.reduce<number>((n, v) => n + (isFilled(v) ? 1 : 0), 0)

/**
 * How many rows at the top of a block are its title or a blank gap rather than its headings: 0 for a table that starts at
 * the top. A title is a row with a single value that is merged across columns or set apart by a blank row.
 * `mergedWide(row, column)`: the cell (relative to the block) is merged with others beside it.
 */
export function titleRows(values: readonly (readonly unknown[])[], mergedWide: (row: number, column: number) => boolean): number {
  if ((values[0]?.length ?? 0) < 2) return 0
  let top = 0
  // headings need at least one row of data under them
  while (top < 4 && top < values.length - 2) {
    const n = count(values[top])
    if (n > 1) break
    if (n === 1 && !(mergedWide(top, values[top].findIndex(isFilled)) || count(values[top + 1]) === 0)) break
    top++
  }
  return top > 0 && count(values[top]) >= 2 ? top : 0
}
