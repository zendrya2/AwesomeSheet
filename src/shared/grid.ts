// A sheet has no fixed end: it starts at A to Z and 1,000 rows, and gets more as the end comes near (ADR-0030).
import { LIMITS } from './workbook.ts'

export const GRID = {
  minRows: 1000,
  minCols: 26,
  rowStep: 1000,
  colStep: 26,
  /** Add more once the furthest row or column in view is this close to the last one. */
  rowMargin: 50,
  colMargin: 3,
} as const

export interface GridSize { rows: number; cols: number }

/**
 * The size a sheet should have when `lastRow` and `lastCol` (counted from 0) are the furthest in view.
 * It never shrinks a sheet and never passes Excel's limits.
 */
export function grownSize(size: GridSize, lastRow: number, lastCol: number): GridSize {
  return {
    rows: grow(size.rows, lastRow, GRID.minRows, GRID.rowStep, GRID.rowMargin, LIMITS.maxRows),
    cols: grow(size.cols, lastCol, GRID.minCols, GRID.colStep, GRID.colMargin, LIMITS.maxCols),
  }
}

function grow(count: number, last: number, min: number, step: number, margin: number, max: number): number {
  let next = Math.max(count, min)
  while (next < max && last >= next - 1 - margin) next += step
  return Math.max(count, Math.min(next, max))
}
