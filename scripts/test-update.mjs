// Unit test of the update check's reading of a release (ADR-0045): node --experimental-strip-types scripts/test-update.mjs
import assert from 'node:assert/strict'
import { isNewer, releaseFrom } from '../src/shared/update.ts'

let n = 0
const t = (name, fn) => { fn(); n++; console.log(`ok  ${name}`) }

t('versions', () => {
  assert.equal(isNewer('v0.2.0', '0.1.9'), true)
  assert.equal(isNewer('1.0', '0.9.9'), true)
  assert.equal(isNewer('0.1.0', '0.1.0'), false)
  assert.equal(isNewer('0.1.0', '0.2.0'), false)
  assert.equal(isNewer('0.10.0', '0.9.0'), true, 'numbers, not text')
  assert.equal(isNewer('nightly', '0.1.0'), false)
})

t('a release from GitHub', () => {
  const json = {
    tag_name: 'v0.2.0', name: 'AwesomeSheet 0.2', body: 'Fixes\r\n- one', html_url: 'https://github.com/o/r/releases/tag/v0.2.0',
    assets: [{ name: 'SHA256SUMS.txt' }, { name: 'AwesomeSheet-0.2.0-setup.exe', digest: `sha256:${'AB'.repeat(32)}` }],
  }
  assert.deepEqual(releaseFrom(json, 'https://github.com/o/r/'), {
    version: '0.2.0', title: 'AwesomeSheet 0.2', notes: 'Fixes\n- one', page: json.html_url,
    installer: 'AwesomeSheet-0.2.0-setup.exe', sha256: 'ab'.repeat(32),
  })
  assert.equal(releaseFrom({ ...json, html_url: 'https://evil.example/x' }, 'https://github.com/o/r/'), null, 'a page elsewhere is refused')
  assert.equal(releaseFrom({ ...json, tag_name: 'latest' }, 'https://github.com/o/r/'), null)
  assert.equal(releaseFrom(null, ''), null)
  assert.equal(releaseFrom({ ...json, body: 'x'.repeat(5000) }, 'https://github.com/').notes.length, 2001)
})

console.log(`\n${n} update checks passed`)
