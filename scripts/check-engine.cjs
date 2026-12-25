// electron-builder afterPack hook (electron-builder.yml): a build without the AI engine must fail, not ship.
// It happened once, without any error, when node_modules was a link to a folder elsewhere.
const fs = require('node:fs')
const path = require('node:path')

module.exports = async function afterPack({ appOutDir }) {
  const addon = path.join(appOutDir, 'resources', 'app.asar.unpacked', 'node_modules', '@node-llama-cpp', 'win-x64', 'bins', 'win-x64', 'llama-addon.node')
  if (!fs.existsSync(addon)) throw new Error(`The AI engine is missing from the build (${addon}). Build where node_modules is a real folder, not a link to another one. (Do not run npm ci through such a link: it can empty the folder the link points to.)`)
}
