// Generates build/THIRD_PARTY_NOTICES.txt: licence text of everything that ends up inside the app.
// Roots = runtime dependencies (main process) + the renderer libraries that Vite bundles into dist/.
// Walks each package's dependency closure through node_modules (no npm ls, so it is deterministic).
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const RENDERER_ROOTS = ['@univerjs/presets', '@univerjs/preset-sheets-core', 'chart.js']
const rootNames = [...Object.keys(pkg.dependencies ?? {}), ...RENDERER_ROOTS]
// platform builds we do not ship (CPU-only app)
const NOT_SHIPPED = /^@node-llama-cpp\/(win-x64-cuda|win-x64-vulkan|win-arm64|linux|mac)/

function resolveDir(from, name) {
  let dir = from
  for (;;) {
    const cand = path.join(dir, 'node_modules', name)
    if (fs.existsSync(path.join(cand, 'package.json'))) return cand
    const parent = path.dirname(dir)
    if (parent === dir) return null
    dir = parent
  }
}

const seen = new Map() // dir -> package.json
function visit(dir) {
  if (seen.has(dir)) return
  const j = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
  if (NOT_SHIPPED.test(j.name)) return
  seen.set(dir, j)
  for (const dep of Object.keys({ ...(j.dependencies ?? {}), ...(j.optionalDependencies ?? {}) })) {
    const d = resolveDir(dir, dep)
    if (d) visit(d)
  }
}
for (const n of rootNames) {
  const d = resolveDir(root, n)
  if (!d) throw new Error(`Missing dependency ${n}; run npm install first`)
  visit(d)
}

const licenseOf = (j) => (typeof j.license === 'string' ? j.license : j.license?.type ?? (Array.isArray(j.licenses) ? j.licenses.map((l) => l.type).join(' OR ') : 'UNKNOWN'))
function licenseText(dir) {
  const files = fs.readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)(\.|$)/i.test(f))
  return files.map((f) => `--- ${f} ---\n${fs.readFileSync(path.join(dir, f), 'utf8').trim()}`).join('\n\n')
}

const entries = [...seen.entries()].map(([dir, j]) => ({ name: j.name, version: j.version, license: licenseOf(j), home: j.homepage ?? j.repository?.url ?? '', text: licenseText(dir) }))
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))

const bad = entries.filter((e) => /GPL|AGPL|UNKNOWN|SEE LICENSE/i.test(e.license) && !/^\(?MIT OR GPL/.test(e.license))
let out = `AwesomeSheet - third-party notices
==================================

AwesomeSheet itself is licensed under the Apache License 2.0 (see LICENSE).
It includes the following open-source software. Electron and Chromium ship their own
notices next to the application (LICENSE and LICENSES.chromium.html).

AI models are NOT part of this download. If you choose to download one inside the app, it
comes from huggingface.co under its own licence:
  - Gemma 4 E2B (Google), Apache License 2.0 - https://ai.google.dev/gemma/docs/gemma_4_license
  - Qwen2.5-Coder 1.5B Instruct (Alibaba Cloud / Qwen team), Apache License 2.0 - https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct
Quantized GGUF files are prepared by Unsloth (Gemma) and the Qwen team (Qwen), same licences.
Inference engine: llama.cpp (MIT) through node-llama-cpp (MIT).

Packages (${entries.length}):
`
for (const e of entries) out += `  - ${e.name}@${e.version} (${e.license})\n`
out += '\n\n'
for (const e of entries) {
  out += `\n======================================================================\n${e.name}@${e.version}\nLicense: ${e.license}${e.home ? `\nHomepage: ${e.home}` : ''}\n\n${e.text || '(no licence file in the package; see its homepage)'}\n`
}
fs.mkdirSync(path.join(root, 'build'), { recursive: true })
fs.writeFileSync(path.join(root, 'build', 'THIRD_PARTY_NOTICES.txt'), out)
const counts = {}
for (const e of entries) counts[e.license] = (counts[e.license] ?? 0) + 1
console.log(`wrote build/THIRD_PARTY_NOTICES.txt: ${entries.length} packages`, JSON.stringify(counts))
if (bad.length) { console.log('REVIEW these licences (ADR-0007: no GPL/AGPL bundling):'); for (const e of bad) console.log('  ', e.name, e.version, e.license) }
