// Resumable, verified file download (used for model files, ADR-0013). Node-only so it can be unit-tested.
// - writes to "<dest>.partial" and resumes it with HTTP Range after a restart or a dropped connection
// - retries transient failures (network errors, stalls, 5xx), never 4xx or user cancellation; only tries that bring
//   nothing new count towards giving up, so a slow line that keeps dropping still gets there
// - verifies size and SHA-256 before the file is moved to its final name, so a bad file is never "installed"
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { once } from 'node:events'

export type DownloadErrorCode = 'network' | 'http' | 'checksum' | 'size' | 'disk' | 'aborted'

export class DownloadError extends Error {
  code: DownloadErrorCode
  constructor(code: DownloadErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export interface DownloadParams {
  url: string
  dest: string
  sha256: string
  bytes: number
  signal?: AbortSignal
  onProgress?: (received: number, total: number) => void
  onPhase?: (phase: 'downloading' | 'verifying') => void
  /** Tries in a row that bring nothing, after the first one, before giving up (default 4). */
  maxRetries?: number
  /** No data for this long = the connection is considered dead (default 30 s). */
  stallMs?: number
  /** Delay before retry n is backoffMs * n (default 1000). */
  backoffMs?: number
  /** Override for tests. */
  freeBytes?: (dir: string) => Promise<number>
}

export const partialPath = (dest: string): string => `${dest}.partial`

/** A try that adds at least this much was worth it. */
const PROGRESS = 256 * 1024

export async function partialSize(dest: string): Promise<number> {
  try {
    return (await fsp.stat(partialPath(dest))).size
  } catch {
    return 0
  }
}

async function defaultFreeBytes(dir: string): Promise<number> {
  const s = await fsp.statfs(dir)
  return Number(s.bavail) * Number(s.bsize)
}

export async function sha256File(file: string, signal?: AbortSignal): Promise<string> {
  const h = crypto.createHash('sha256')
  for await (const chunk of fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 })) {
    if (signal?.aborted) throw new DownloadError('aborted', 'Cancelled')
    h.update(chunk as Buffer)
  }
  return h.digest('hex')
}

const sleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new DownloadError('aborted', 'Cancelled')) }, { once: true })
  })

export async function downloadFile(p: DownloadParams): Promise<void> {
  const { url, dest, sha256, bytes, signal } = p
  const part = partialPath(dest)
  const maxRetries = p.maxRetries ?? 4
  const stallMs = p.stallMs ?? 30_000
  const backoffMs = p.backoffMs ?? 1000
  const dir = path.dirname(dest)
  await fsp.mkdir(dir, { recursive: true })

  // Enough free space for what is still missing (+64 MB headroom for the OS and other programs).
  let have = await partialSize(dest)
  if (have > bytes) { await fsp.rm(part, { force: true }); have = 0 }
  const free = await (p.freeBytes ?? defaultFreeBytes)(dir).catch(() => Number.POSITIVE_INFINITY)
  if (free < bytes - have + 64 * 1024 * 1024) {
    throw new DownloadError('disk', `Not enough free disk space: ${((bytes - have) / 1e9).toFixed(1)} GB needed, ${(free / 1e9).toFixed(1)} GB free.`)
  }

  p.onPhase?.('downloading')
  let lastError: unknown = null
  let failures = 0 // in a row, without progress
  for (let attempt = 0; failures <= maxRetries; attempt++) {
    if (signal?.aborted) throw new DownloadError('aborted', 'Cancelled')
    if (attempt > 0) await sleep(backoffMs * Math.max(1, failures), signal)
    have = await partialSize(dest)
    if (have === bytes) { lastError = null; break } // everything is already on disk

    const attemptCtl = new AbortController()
    let stallTimer: ReturnType<typeof setTimeout> | undefined
    const armStall = (): void => {
      clearTimeout(stallTimer)
      stallTimer = setTimeout(() => attemptCtl.abort(new Error('stalled')), stallMs)
    }
    const combined = signal ? AbortSignal.any([signal, attemptCtl.signal]) : attemptCtl.signal
    try {
      armStall()
      const res = await fetch(url, { headers: have > 0 ? { Range: `bytes=${have}-` } : {}, signal: combined, redirect: 'follow' })
      if (res.status === 416) { // our partial does not match the server's file: start over
        await fsp.rm(part, { force: true })
        throw new DownloadError('network', 'The partial download did not match; restarting.')
      }
      if (res.status >= 400 && res.status < 500) throw new DownloadError('http', `The download server refused the request (HTTP ${res.status}).`)
      if (res.status !== 200 && res.status !== 206) throw new DownloadError('network', `Unexpected response from the download server (HTTP ${res.status}).`)
      if (!res.body) throw new DownloadError('network', 'The download server sent no data.')

      let resumeFrom = have
      if (res.status === 200 && have > 0) resumeFrom = 0 // server ignored Range: it is sending the whole file again
      const out = fs.createWriteStream(part, { flags: resumeFrom > 0 ? 'a' : 'w' })
      let got = resumeFrom
      try {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          armStall()
          if (!out.write(chunk)) await once(out, 'drain')
          got += chunk.length
          p.onProgress?.(Math.min(got, bytes), bytes)
          if (got > bytes) throw new DownloadError('size', 'The server sent more data than expected.')
        }
      } finally {
        out.end()
        await once(out, 'close').catch(() => undefined)
      }
      if ((await partialSize(dest)) < bytes) throw new DownloadError('network', 'The connection closed before the download finished.')
      lastError = null
      break
    } catch (e) {
      if (signal?.aborted) throw new DownloadError('aborted', 'Cancelled')
      lastError = e
      if (e instanceof DownloadError && (e.code === 'http' || e.code === 'size')) {
        if (e.code === 'size') await fsp.rm(part, { force: true })
        throw e
      }
      // network errors, stalls, 5xx and "connection closed early" are retried from where the file stopped
      failures = (await partialSize(dest)) - have >= PROGRESS ? 0 : failures + 1
    } finally {
      clearTimeout(stallTimer)
    }
  }
  if (lastError) {
    throw lastError instanceof DownloadError ? lastError : new DownloadError('network', `The download was interrupted: ${lastError instanceof Error ? lastError.message : String(lastError)}`)
  }

  p.onPhase?.('verifying')
  const finalSize = await partialSize(dest)
  if (finalSize !== bytes) {
    await fsp.rm(part, { force: true })
    throw new DownloadError('size', `The downloaded file has the wrong size (${finalSize} of ${bytes} bytes). Please try again.`)
  }
  const actual = await sha256File(part, signal)
  if (actual !== sha256.toLowerCase()) {
    await fsp.rm(part, { force: true })
    throw new DownloadError('checksum', 'The downloaded file is damaged (checksum mismatch) and was discarded. Please try again.')
  }
  await fsp.rename(part, dest)
}
