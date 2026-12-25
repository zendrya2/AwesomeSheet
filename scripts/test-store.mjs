// The version of the Microsoft Store package (ADR-0052). Run: node scripts/test-store.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'

const { storeVersion, withStoreVersion } = createRequire(import.meta.url)('./store-manifest.cjs')

assert.equal(storeVersion('0.1.0'), '1.1.0.0')
assert.equal(storeVersion('0.1.0.0'), '1.1.0.0') // the form electron-builder writes
assert.equal(storeVersion('1.0.0'), '2.0.0.0') // still higher than every 0.x package
assert.throws(() => storeVersion('next'))

// the real template electron-builder fills in: only the package's own version changes
const template = fs.readFileSync(new URL('../node_modules/app-builder-lib/templates/appx/appxmanifest.xml', import.meta.url), 'utf8')
const filled = template.replace('${version}', '0.1.0.0').replace('${minVersion}', '10.0.17763.0')
const out = withStoreVersion(filled)
assert.ok(out.includes('Version="1.1.0.0"'))
assert.ok(out.includes('MinVersion="10.0.17763.0"'))
assert.equal(out.replace('Version="1.1.0.0"', 'Version="0.1.0.0"'), filled)
assert.throws(() => withStoreVersion('<Package />'))
console.log('Store package version checks passed.')
