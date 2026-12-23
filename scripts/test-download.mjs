// Tests the resumable downloader against a local HTTP server that misbehaves on purpose.
// Run: node scripts/test-download.mjs
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { DownloadError, downloadFile, partialPath } from '../src/main/download.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'awesomesheet-dl-'))
const payload = crypto.randomBytes(3 * 1024 * 1024 + 123)
const sha = crypto.createHash('sha256').update(payload).digest('hex')
const bytes = payload.length

// behaviour is switched per test
let mode = 'ok'
let requests = []
const server = http.createServer((req, res) => {
  requests.push({ url: req.url, range: req.headers.range })
  if (req.url === '/redirect') { res.writeHead(302, { Location: '/file' }); return res.end() }
  if (req.url === '/forbidden') { res.writeHead(403); return res.end() }
  if (req.url === '/flaky500' && requests.filter((r) => r.url === '/flaky500').length === 1) { res.writeHead(503); return res.end() }
  const range = /bytes=(\d+)-/.exec(req.headers.range ?? '')
  const start = range && mode !== 'ignore-range' ? Number(range[1]) : 0
  if (mode === 'range-416' && range) { res.writeHead(416); return res.end() }
  const body = mode === 'corrupt' ? Buffer.concat([payload.subarray(0, 100), Buffer.from('XXXX'), payload.subarray(104)]) : payload
  res.writeHead(range && mode !== 'ignore-range' ? 206 : 200, { 'Content-Length': body.length - start, 'Content-Type': 'application/octet-stream' })
  if (mode === 'drop-once' && !requests.dropped) {
    requests.dropped = true
    res.write(body.subarray(start, start + 1_000_000)) // send ~1 MB then kill the connection
    setTimeout(() => res.destroy(), 20)
    return
  }
  if (mode === 'drop-always') { // every connection dies after 400 KB
    res.write(body.subarray(start, start + 400_000))
    setTimeout(() => res.destroy(), 20)
    return
  }
  if (mode === 'drop-empty') { res.flushHeaders(); setTimeout(() => res.destroy(), 20); return }
  if (mode === 'stall-once' && !requests.stalled) {
    requests.stalled = true
    res.write(body.subarray(start, start + 500_000)) // then say nothing: the client must notice
    return
  }
  if (mode === 'slow') { // lets a test cancel mid-way
    let off = start
    const t = setInterval(() => { if (off >= body.length) { clearInterval(t); return res.end() } res.write(body.subarray(off, off + 200_000)); off += 200_000 }, 30)
    res.on('close', () => clearInterval(t))
    return
  }
  res.end(body.subarray(start))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

let n = 0
const t = async (name, fn) => { mode = 'ok'; requests = []; await fn(); n++; console.log('ok  ', name) }
const fresh = (name) => path.join(dir, name)
const opts = (name, extra = {}) => ({ url: `${base}/file`, dest: fresh(name), sha256: sha, bytes, backoffMs: 5, ...extra })

await t('downloads, reports progress up to 100%, verifies and renames', async () => {
  let last = 0; const phases = []
  await downloadFile(opts('a.bin', { onProgress: (r, total) => { assert.equal(total, bytes); assert.ok(r >= last); last = r }, onPhase: (p) => phases.push(p) }))
  assert.equal(last, bytes)
  assert.deepEqual(phases, ['downloading', 'verifying'])
  assert.ok(fs.readFileSync(fresh('a.bin')).equals(payload))
  assert.equal(fs.existsSync(partialPath(fresh('a.bin'))), false)
})
await t('follows redirects', async () => {
  await downloadFile(opts('redir.bin', { url: `${base}/redirect` }))
  assert.ok(fs.readFileSync(fresh('redir.bin')).equals(payload))
})
await t('resumes an existing partial file with a Range request', async () => {
  fs.writeFileSync(partialPath(fresh('r.bin')), payload.subarray(0, 1_500_000))
  await downloadFile(opts('r.bin'))
  assert.ok(fs.readFileSync(fresh('r.bin')).equals(payload))
  assert.equal(requests[0].range, 'bytes=1500000-')
})
await t('a server that ignores Range (sends 200) restarts cleanly instead of corrupting the file', async () => {
  mode = 'ignore-range'
  fs.writeFileSync(partialPath(fresh('i.bin')), payload.subarray(0, 1_000_000))
  await downloadFile(opts('i.bin'))
  assert.ok(fs.readFileSync(fresh('i.bin')).equals(payload))
})
await t('HTTP 416 on resume discards the partial and starts over', async () => {
  mode = 'range-416'
  fs.writeFileSync(partialPath(fresh('s.bin')), Buffer.alloc(5000, 7))
  await downloadFile(opts('s.bin'))
  assert.ok(fs.readFileSync(fresh('s.bin')).equals(payload))
})
await t('a dropped connection is retried and continues from where it stopped', async () => {
  mode = 'drop-once'
  await downloadFile(opts('d.bin'))
  assert.ok(fs.readFileSync(fresh('d.bin')).equals(payload))
  assert.ok(requests.length >= 2 && /^bytes=\d+-$/.test(requests[1].range), 'second request resumes with Range')
})
await t('a line that keeps dropping still finishes: progress does not use up the retries', async () => {
  mode = 'drop-always'
  await downloadFile(opts('patchy.bin', { maxRetries: 2 }))
  assert.ok(fs.readFileSync(fresh('patchy.bin')).equals(payload))
  assert.ok(requests.length >= 7, `${requests.length} requests`)
})
await t('a line that brings nothing gives up after the retries', async () => {
  mode = 'drop-empty'
  await assert.rejects(downloadFile(opts('empty.bin', { maxRetries: 2 })), (e) => e instanceof DownloadError && e.code === 'network')
  assert.equal(requests.length, 3)
})
await t('a stalled connection is detected and retried', async () => {
  mode = 'stall-once'
  await downloadFile(opts('stall.bin', { stallMs: 400 }))
  assert.ok(fs.readFileSync(fresh('stall.bin')).equals(payload))
})
await t('5xx is retried', async () => {
  await downloadFile(opts('f.bin', { url: `${base}/flaky500` }))
  assert.ok(fs.readFileSync(fresh('f.bin')).equals(payload))
  assert.equal(requests.filter((r) => r.url === '/flaky500').length, 2, 'first request got 503, the retry succeeded')
})
await t('4xx is not retried', async () => {
  await assert.rejects(downloadFile(opts('x.bin', { url: `${base}/forbidden` })), (e) => e instanceof DownloadError && e.code === 'http')
  assert.equal(requests.length, 1)
})
await t('corrupted data fails the checksum and is discarded (never installed)', async () => {
  mode = 'corrupt'
  await assert.rejects(downloadFile(opts('c.bin')), (e) => e instanceof DownloadError && e.code === 'checksum')
  assert.equal(fs.existsSync(fresh('c.bin')), false)
  assert.equal(fs.existsSync(partialPath(fresh('c.bin'))), false)
})
await t('wrong expected size is rejected', async () => {
  await assert.rejects(downloadFile(opts('w.bin', { bytes: bytes - 10 })), (e) => e instanceof DownloadError && ['size', 'checksum'].includes(e.code))
  assert.equal(fs.existsSync(fresh('w.bin')), false)
})
await t('cancelling keeps the partial file so it can be resumed later', async () => {
  mode = 'slow'
  const ctl = new AbortController()
  const p = downloadFile(opts('k.bin', { signal: ctl.signal, onProgress: (r) => { if (r > 500_000) ctl.abort() } }))
  await assert.rejects(p, (e) => e instanceof DownloadError && e.code === 'aborted')
  assert.equal(fs.existsSync(fresh('k.bin')), false)
  const kept = fs.statSync(partialPath(fresh('k.bin'))).size
  assert.ok(kept > 0 && kept < bytes)
  mode = 'ok'; requests = []
  await downloadFile(opts('k.bin'))
  assert.equal(requests[0].range, `bytes=${kept}-`, 'resumed from the kept partial')
  assert.ok(fs.readFileSync(fresh('k.bin')).equals(payload))
})
await t('refuses to start when the disk is too full, before downloading anything', async () => {
  await assert.rejects(downloadFile(opts('disk.bin', { freeBytes: async () => 1_000_000 })), (e) => e instanceof DownloadError && e.code === 'disk' && /free disk space/.test(e.message))
  assert.equal(requests.length, 0)
})
await t('unreachable server gives a friendly network error after retries', async () => {
  await assert.rejects(downloadFile(opts('u.bin', { url: 'http://127.0.0.1:9/nothing', maxRetries: 1 })), (e) => e instanceof DownloadError && e.code === 'network' && /interrupted/.test(e.message))
})

server.close()
fs.rmSync(dir, { recursive: true, force: true })
console.log(`\n${n} download tests passed`)
process.exit(0)
