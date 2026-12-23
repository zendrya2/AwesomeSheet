// Unit test of row and column grouping (ADR-0042): node --experimental-strip-types scripts/test-outline.mjs
import assert from 'node:assert/strict'
import { groupsOf, runs, shownOnExpand, toCollapse, toExpand } from '../src/shared/outline.ts'

let n = 0
const t = (name, fn) => { fn(); n++; console.log(`ok  ${name}`) }
const levels = (o) => new Map(Object.entries(o).map(([k, v]) => [Number(k), v]))
// rows 1-6 grouped, with 2-3 grouped again inside; 9-10 a group of their own
const l = levels({ 1: 1, 2: 2, 3: 2, 4: 1, 5: 1, 6: 1, 9: 1, 10: 1 })
const groups = groupsOf(l)

t('groups and their summary rows', () => {
  assert.deepEqual(groups, [
    { level: 1, start: 1, end: 6, summary: 7 },
    { level: 1, start: 9, end: 10, summary: 11 },
    { level: 2, start: 2, end: 3, summary: 4 },
  ])
  assert.deepEqual(groupsOf(levels({})), [])
})

t('opening a group keeps what inner collapsed groups hide', () => {
  assert.deepEqual(shownOnExpand(groups[0], groups, new Set([4])), [1, 4, 5, 6])
  assert.deepEqual(shownOnExpand(groups[0], groups, new Set()), [1, 2, 3, 4, 5, 6])
})

t('collapse takes the deepest open group, expand the outermost closed one', () => {
  const open = () => true
  assert.equal(toCollapse(groups, 2, 2, open).level, 2)
  assert.equal(toCollapse(groups, 5, 5, open).level, 1)
  assert.equal(toCollapse(groups, 7, 7, open).level, 1, 'the summary row counts')
  assert.equal(toCollapse(groups, 8, 8, open), undefined)
  const closed = () => false
  assert.equal(toExpand(groups, 7, 7, closed).level, 1)
  assert.equal(toExpand(groups, 4, 4, closed).level, 1)
  assert.equal(toExpand(groups, 11, 11, closed).start, 9)
})

t('runs of numbers', () => {
  assert.deepEqual(runs([5, 1, 2, 3, 9, 10]), [[1, 3], [5, 1], [9, 2]])
})

console.log(`\n${n} outline checks passed`)
