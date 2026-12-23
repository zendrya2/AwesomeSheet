// The indexed exact-match search must answer exactly like the engine's own search: node scripts/test-lookup.mjs
import assert from 'node:assert/strict'
import { ArrayValueObject, BaseFunction, ValueObjectFactory, functionLookup } from '@univerjs/engine-formula'
import { applyLookupSpeed, MIN_INDEXED_ROWS } from '../src/renderer/lookupSpeed.ts'

let n = 0
const t = async (name, fn) => { await fn(); n++; console.log('ok  ', name) }

const proto = (name) => functionLookup.find(([, f]) => f === name)[0].prototype
const where = { equalSearch: BaseFunction.prototype, _findExactPosition: proto('XLOOKUP'), _exactMatches: proto('XMATCH'), orderSearch: ArrayValueObject.prototype }
const take = () => Object.fromEntries(Object.entries(where).map(([name, p]) => [name, p[name]]))
const original = take()
applyLookupSpeed()
const fast = take()
for (const name of Object.keys(where)) assert.notEqual(fast[name], original[name], name)

const make = (name) => new (functionLookup.find(([, f]) => f === name)[0])(name)
const vlookup = make('VLOOKUP')
const xlookup = make('XLOOKUP')
const xmatch = make('XMATCH')

// repeatable random data
let seed = 7
const random = (k) => { seed = (seed * 48271) % 2147483647; return seed % k }
const WORDS = ['apple', 'Apple', 'APPLE', 'banana', 'cherry', 'straße', 'STRASSE', 'café', 'x y', ' x y', '10', '5', 'TRUE', 'a*b', '']
const item = () => {
  switch (random(10)) {
    case 0: return null
    case 1: return WORDS[random(WORDS.length)]
    case 2: return random(2) === 0
    case 3: return '#N/A'
    case 4: return 0.1 + 0.2
    case 5: return 0.3
    case 6: return 45292 + random(5)
    case 7: return WORDS[random(WORDS.length)] + random(3000)
    default: return random(400) - 5
  }
}
// a range as the engine builds it for a formula: with a place on a sheet
const column = (values) => ArrayValueObject.create({ calculateValueList: values.map((v) => [ValueObjectFactory.create(v)]), rowCount: values.length, columnCount: 1, unitId: 'u', sheetId: 's', row: 0, column: 0 })
const show = (v) => (v == null ? 'nothing' : typeof v.getValue === 'function' ? `${v.constructor.name}:${String(v.getValue())}` : JSON.stringify(v))
const positions = (matches) => JSON.stringify([matches.getFirstTruePosition() ?? null, matches.getLastTruePosition() ?? null])

const lookups = () => {
  const list = [...WORDS, 0.3, 0.1 + 0.2, true, false, 45292, 45296, 45297, 0, 1, -5, 999999, 'nothing', 'CHERRY12', 'banana7']
  while (list.length < 500) list.push(random(2) ? random(400) - 5 : item() ?? 'q')
  return list
}

await t('random data: VLOOKUP, XLOOKUP, XMATCH and MATCH searches give the engine\'s own answers', () => {
  let found = 0
  for (let round = 0; round < 3; round++) {
    const values = Array.from({ length: MIN_INDEXED_ROWS * 2 }, item)
    const search = column(values)
    // the column a VLOOKUP returns from holds anything, blanks and errors included
    const result = column(values.map((_, i) => (random(3) === 0 ? item() : `row ${i}`)))
    for (const raw of lookups()) {
      const value = ValueObjectFactory.create(raw)
      for (const first of [true, false]) {
        const what = `${JSON.stringify(raw)} first=${first}`
        const want = original.equalSearch.call(vlookup, value, search, result, first)
        assert.equal(show(fast.equalSearch.call(vlookup, value, search, result, first)), show(want), `VLOOKUP ${what}`)
        const position = original._findExactPosition.call(xlookup, value, search, first)
        assert.deepEqual(fast._findExactPosition.call(xlookup, value, search, first), position, `XLOOKUP ${what}`)
        assert.deepEqual(fast.orderSearch.call(search, value, 0, !first), original.orderSearch.call(search, value, 0, !first), `MATCH ${what}`)
        if (position) found++
      }
      // (a range of its own: the engine's XMATCH comparison keeps an index on the range it is given)
      assert.equal(positions(fast._exactMatches.call(xmatch, search, value)), positions(original._exactMatches.call(xmatch, column(values), value)), `XMATCH ${JSON.stringify(raw)}`)
    }
  }
  assert.ok(found > 1000, `enough of the searches find something (${found})`)
})

await t('a changed array is indexed again', () => {
  const values = Array.from({ length: MIN_INDEXED_ROWS }, (_, i) => i + 1)
  const search = column(values)
  for (let i = 0; i < 2; i++) assert.deepEqual(fast.orderSearch.call(search, ValueObjectFactory.create(7), 0), { row: 6, column: 0 })
  search.set(2, 0, ValueObjectFactory.create(7))
  for (let i = 0; i < 2; i++) assert.deepEqual(fast.orderSearch.call(search, ValueObjectFactory.create(7), 0), { row: 2, column: 0 })
})

await t('short columns, approximate and wildcard searches are left to the engine', () => {
  const values = Array.from({ length: 20 }, (_, i) => i)
  const search = column(values)
  assert.deepEqual(fast.orderSearch.call(search, ValueObjectFactory.create(7), 1), original.orderSearch.call(search, ValueObjectFactory.create(7), 1))
  assert.deepEqual(fast.orderSearch.call(search, ValueObjectFactory.create(7), 0), { row: 7, column: 0 })
})

await t('50,000 rows: 1,000 searches of each kind take well under a second once the column is indexed', () => {
  const search = column(Array.from({ length: 50_000 }, (_, i) => `id-${i}`))
  const result = column(Array.from({ length: 50_000 }, (_, i) => i))
  const run = (name, one) => {
    const t0 = performance.now()
    for (let i = 0; i < 1000; i++) assert.equal(one(ValueObjectFactory.create(`ID-${i * 49}`)), i * 49)
    const ms = performance.now() - t0
    console.log(`      1,000 ${name} searches: ${ms.toFixed(0)} ms`)
    assert.ok(ms < 1500, `${name}: ${ms.toFixed(0)} ms`)
  }
  run('VLOOKUP', (v) => fast.equalSearch.call(vlookup, v, search, result).getValue())
  run('XLOOKUP', (v) => fast._findExactPosition.call(xlookup, v, search, true).row)
  run('XMATCH', (v) => fast._exactMatches.call(xmatch, search, v).getFirstTruePosition().row)
  run('MATCH', (v) => fast.orderSearch.call(search, v, 0).row)
})
console.log(`\n${n} lookup tests passed`)
