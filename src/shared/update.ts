// Reading the latest GitHub release for Help > Check for updates (ADR-0045).

export interface Release {
  version: string
  title: string
  notes: string
  /** The release page on GitHub, where the person downloads it. */
  page: string
  installer?: string
  sha256?: string
}

const NOTES_MAX = 2000

export function parseVersion(text: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(text.trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)] : null
}

export function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate)
  const b = parseVersion(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i]! > b[i]!
  return false
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '')

/** The release in GitHub's answer. `pagePrefix` is where its page must be, so nothing else is ever opened. */
export function releaseFrom(json: unknown, pagePrefix: string): Release | null {
  if (!json || typeof json !== 'object') return null
  const r = json as Record<string, unknown>
  const version = text(r.tag_name).replace(/^v/, '')
  const page = text(r.html_url)
  if (!parseVersion(version) || !page.startsWith(pagePrefix)) return null
  const assets = Array.isArray(r.assets) ? (r.assets as Record<string, unknown>[]) : []
  const setup = assets.find((a) => /-setup\.exe$/i.test(text(a?.name)))
  const digest = /^sha256:([0-9a-f]{64})$/i.exec(text(setup?.digest))?.[1]
  const notes = text(r.body).replace(/\r\n/g, '\n').trim()
  return {
    version,
    title: text(r.name) || `AwesomeSheet ${version}`,
    notes: notes.length > NOTES_MAX ? `${notes.slice(0, NOTES_MAX)}…` : notes,
    page,
    ...(setup ? { installer: text(setup.name) } : {}),
    ...(digest ? { sha256: digest.toLowerCase() } : {}),
  }
}
