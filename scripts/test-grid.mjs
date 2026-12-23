// Unit checks for how a sheet grows (run: node scripts/test-grid.mjs). That the app really adds the rows and columns
// is checked in the real app (scripts/e2e-basics.mjs).
import assert from 'node:assert/strict'
import { GRID, grownSize } from '../src/shared/grid.ts'

let n = 0
const t = (name, fn) => { try { fn(); n++ } catch (e) { console.error(`FAIL  ${name}`); throw e } }

t('a sheet is at least A to Z and 1,000 rows', () => {
  assert.deepEqual(grownSize({ rows: 1000, cols: 20 }, 0, 0), { rows: 1000, cols: 26 })
  assert.deepEqual(grownSize({ rows: 60, cols: 12 }, 0, 0), { rows: 1000, cols: 26 })
  assert.deepEqual(grownSize({ rows: 1000, cols: 26 }, 24, 9), { rows: 1000, cols: 26 }, 'the top left corner: nothing to add')
})
t('rows are added when the last ones come into view', () => {
  const size = { rows: 1000, cols: 26 }
  assert.equal(grownSize(size, 998 - GRID.rowMargin, 0).rows, 1000, 'one row before the margin')
  assert.equal(grownSize(size, 999 - GRID.rowMargin, 0).rows, 2000, 'at the margin')
  assert.equal(grownSize(size, 999, 0).rows, 2000, 'at the last row')
  assert.equal(grownSize({ rows: 2000, cols: 26 }, 999, 0).rows, 2000, 'no more once there is room again')
})
t('columns are added when the last ones come into view', () => {
  const size = { rows: 1000, cols: 26 }
  assert.equal(grownSize(size, 0, 24 - GRID.colMargin).cols, 26, 'one column before the margin')
  assert.equal(grownSize(size, 0, 25 - GRID.colMargin).cols, 52, 'at the margin')
  assert.equal(grownSize(size, 0, 25).cols, 52, 'at the last column')
})
t('a wide window at the start gets columns until there is room past its edge', () => {
  assert.equal(grownSize({ rows: 1000, cols: 20 }, 40, 25).cols, 52)
  assert.equal(grownSize({ rows: 1000, cols: 20 }, 40, 60).cols, 78)
})
t('a sheet is never made smaller', () => {
  assert.deepEqual(grownSize({ rows: 50100, cols: 105 }, 0, 0), { rows: 50100, cols: 105 })
})
t("Excel's limits are the end", () => {
  assert.deepEqual(grownSize({ rows: 1048000, cols: 16370 }, 1047999, 16369), { rows: 1048576, cols: 16384 })
  assert.deepEqual(grownSize({ rows: 1048576, cols: 16384 }, 1048575, 16383), { rows: 1048576, cols: 16384 })
  assert.deepEqual(grownSize({ rows: 1048576, cols: 16384 }, 2000000, 20000), { rows: 1048576, cols: 16384 })
})

console.log(`grid checks passed (${n})`)
