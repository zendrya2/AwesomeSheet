// Protect sheet (ADR-0040): the locked area as rectangles, and Excel-compatible password hashes.
// Run: node --experimental-strip-types scripts/test-protect.mjs
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { lockedBlocks } from '../src/shared/protect.ts'
import { checkPassword, hashPassword } from '../src/main/sheetPassword.ts'

let passed = 0
const t = (name, fn) => { try { fn(); passed++ } catch (e) { console.log(`FAIL  ${name}`); throw e } }

/** Every cell must be in exactly one block unless it is unlocked. */
function covers(rows, cols, unlocked) {
  const blocks = lockedBlocks(rows, cols, unlocked)
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const n = blocks.filter(([r0, c0, r1, c1]) => r >= r0 && r <= r1 && c >= c0 && c <= c1).length
      assert.equal(n, unlocked.get(r)?.has(c) ? 0 : 1, `cell ${r},${c}`)
    }
  }
  return blocks
}
const cells = (...list) => list.reduce((m, [r, c]) => m.set(r, (m.get(r) ?? new Set()).add(c)), new Map())

t('nothing unlocked is one block', () => assert.deepEqual(covers(10, 5, new Map()), [[0, 0, 9, 4]]))
t('an unlocked input column keeps few blocks', () => {
  const blocks = covers(10, 5, cells(...[1, 2, 3, 4].map((r) => [r, 2])))
  assert.equal(blocks.length, 4)
})
t('scattered cells, edges included', () => {
  covers(6, 4, cells([0, 0], [0, 3], [2, 1], [2, 2], [5, 0], [5, 1], [5, 2], [5, 3]))
  covers(1, 1, cells([0, 0]))
  covers(3, 3, cells([1, 1]))
})
t('cells outside the sheet are ignored', () => assert.deepEqual(covers(2, 2, cells([5, 5], [0, 7])), [[0, 0, 1, 1]]))
t('too many pieces gives up', () => {
  const chequered = cells(...Array.from({ length: 2000 }, (_, i) => [i % 1000, (i % 7) * 2]))
  assert.equal(lockedBlocks(1000, 20, chequered, 50), null)
})

t('a password hashes as Excel does (SHA-512, 100,000 rounds) and is checked', () => {
  const p = hashPassword('s3cret é')
  assert.equal(p.algorithmName, 'SHA-512')
  assert.equal(p.spinCount, 100000)
  // the recipe of ECMA-376: H0 = H(salt + UTF-16LE password), Hn = H(Hn-1 + n as 4 bytes, low first)
  let h = crypto.createHash('sha512').update(Buffer.concat([Buffer.from(p.saltValue, 'base64'), Buffer.from('s3cret é', 'utf16le')])).digest()
  for (let i = 0; i < 100000; i++) { const n = Buffer.alloc(4); n.writeUInt32LE(i); h = crypto.createHash('sha512').update(Buffer.concat([h, n])).digest() }
  assert.equal(p.hashValue, h.toString('base64'))
  assert.equal(checkPassword('s3cret é', p), true)
  assert.equal(checkPassword('s3cret e', p), false)
  assert.equal(checkPassword('', p), false)
  assert.equal(checkPassword('x', { sheet: true }), true, 'no password at all')
  assert.equal(checkPassword('x', { sheet: true, hashValue: 'AA==', algorithmName: 'MD2' }), false, 'an unknown method cannot be checked')
})

console.log(`protection checks passed (${passed})`)
