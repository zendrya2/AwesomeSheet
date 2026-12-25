// electron-builder hook for the Microsoft Store package (electron-builder.store.yml, ADR-0052).
// The Store refuses a package version that starts with 0 and keeps the fourth number for itself, so the app's
// version is written with the first number one higher: 0.1.0 is packaged as 1.1.0.0, 1.0.0 as 2.0.0.0.
const fs = require('node:fs')

function storeVersion(version) {
  const parts = String(version).split('.').map(Number)
  if (parts.length < 3 || parts.slice(0, 3).some((n) => !Number.isInteger(n) || n < 0)) throw new Error(`Not a version: ${version}`)
  const [major, minor, patch] = parts
  return `${major + 1}.${minor}.${patch}.0`
}

function withStoreVersion(manifest) {
  const identity = /(<Identity\b[^>]*?\sVersion=")([^"]+)(")/
  if (!identity.test(manifest)) throw new Error('The package manifest has no Identity version.')
  return manifest.replace(identity, (_all, before, version, after) => `${before}${storeVersion(version)}${after}`)
}

module.exports = async function appxManifestCreated(file) {
  fs.writeFileSync(file, withStoreVersion(fs.readFileSync(file, 'utf8')))
}
module.exports.storeVersion = storeVersion
module.exports.withStoreVersion = withStoreVersion
