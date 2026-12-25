// Help > Check for updates (ADR-0045): reads this project's latest GitHub release. It only runs when asked, or at
// start when the person has turned that on. Nothing is downloaded or installed: the release page opens in the browser.
import { app, net } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { UpdateResult } from '../shared/api.ts'
import { isNewer, releaseFrom } from '../shared/update.ts'
import { readSettings } from './settings'
import { isTestMode } from './testmode'

/** "owner/name", put into package.json by the release build (.github/workflows/release.yml). */
function repository(): string {
  try {
    const repo = (JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8')) as { updateRepo?: unknown }).updateRepo
    return typeof repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : ''
  } catch {
    return ''
  }
}

/** A Microsoft Store copy (ADR-0052) is updated by the Store, so it never looks for new versions itself. */
export const isStoreCopy = (): boolean => process.windowsStore === true || (isTestMode() && process.env.AWESOMESHEET_TEST_STORE === '1')

function source(): { url: string; page: string } | null {
  if (isStoreCopy()) return null
  const test = isTestMode() ? process.env.AWESOMESHEET_TEST_UPDATE_URL : undefined
  if (test) return { url: test, page: 'https://github.com/' }
  const repo = repository()
  return repo ? { url: `https://api.github.com/repos/${repo}/releases/latest`, page: `https://github.com/${repo}/` } : null
}

export const updatesConfigured = (): boolean => !!source()

export async function checkForUpdate(): Promise<UpdateResult> {
  const from = source()
  if (!from) return { status: 'error', message: 'This copy does not know where new versions are published.' }
  try {
    const res = await net.fetch(from.url, { headers: { 'User-Agent': 'AwesomeSheet', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) })
    if (res.status === 404) return { status: 'error', message: 'No version has been published yet.' }
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`)
    const release = releaseFrom(await res.json(), from.page)
    if (!release) throw new Error('the answer was not a release')
    const current = app.getVersion()
    return isNewer(release.version, current) ? { status: 'newer', current, release } : { status: 'current', current }
  } catch (e) {
    return { status: 'error', message: `Could not check for updates: ${e instanceof Error ? e.message : String(e)}` }
  }
}

let checkedAtStart = false
/** Only when turned on, only once per run, and only worth telling when there is something newer. */
export async function checkAtStart(): Promise<UpdateResult | null> {
  if (checkedAtStart || readSettings().updateCheck !== true || !source()) return null
  checkedAtStart = true
  const result = await checkForUpdate()
  return result.status === 'newer' ? result : null
}
