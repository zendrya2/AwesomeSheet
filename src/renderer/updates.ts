// Help > Check for updates, and the optional check at start (ADR-0045).
import type { UpdateResult } from '../shared/api.ts'
import { h, openDialog } from './dialog'
import { say } from './toast'

function offer(result: Extract<UpdateResult, { status: 'newer' }>): void {
  const { release, current } = result
  const body = h('div', {},
    h('div', { class: 'dlg-info' }, `You have version ${current}. Version ${release.version} is out.`),
    release.notes ? h('div', { class: 'dlg-notes' }, release.notes) : null,
    release.sha256 ? h('div', { class: 'dlg-more dlg-hash' }, `${release.installer} has SHA-256 ${release.sha256}`) : null,
    h('div', { class: 'dlg-more' }, 'The download page opens in your browser. Nothing is downloaded or installed by itself.'))
  openDialog({
    title: release.title,
    body,
    primaryLabel: 'Open download page',
    cancelLabel: 'Later',
    onPrimary: () => { window.open(release.page) },
  })
}

export function mountUpdates(): void {
  const { updates, file } = window.awesomesheet
  file.onMenu((a) => {
    if (a.type !== 'checkUpdates') return
    say('Checking for updates…')
    void updates.check().then((result) => {
      if (result.status === 'newer') offer(result)
      else say(result.status === 'current' ? `You have the newest version (${result.current}).` : result.message, result.status === 'current' ? undefined : 'warn')
    })
  })
  void updates.atStart().then((result) => {
    if (result?.status !== 'newer') return
    // never take away a dialog the person is filling in
    if (document.querySelector('.dlg-overlay')) say(`Version ${result.release.version} is out (Help > Check for updates).`)
    else offer(result)
  })
}
