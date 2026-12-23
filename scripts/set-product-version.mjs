// Sets the ProductVersion text of the built program to the version in package.json.
// electron-builder 26 writes it as four numbers ("0.1.0.0") while the installer it makes says "0.1.0", and SignPath
// requires the same product version on every file it signs. The release workflow runs this after `npm run dist:dir` and
// before the program is signed: node scripts/set-product-version.mjs [program.exe]
import fs from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { NtExecutable, NtExecutableResource, Resource } = require('resedit')
const { version } = require('../package.json')

const file = process.argv[2] ?? 'release/win-unpacked/AwesomeSheet.exe'
const executable = NtExecutable.from(fs.readFileSync(file))
const resources = NtExecutableResource.from(executable)
const [info] = Resource.VersionInfo.fromEntries(resources.entries)
if (!info) throw new Error(`${file} has no version information`)
for (const language of info.getAllLanguagesForStringValues()) info.setStringValues(language, { ProductVersion: version })
info.outputToResourceEntries(resources.entries)
resources.outputResource(executable)
fs.writeFileSync(file, Buffer.from(executable.generate()))
console.log(`${file}: ProductVersion ${version}`)
