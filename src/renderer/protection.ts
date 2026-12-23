// Protect sheet (ADR-0040), as in Excel: cells are locked unless marked unlocked; while a sheet is protected only unlocked
// cells can change. The setting lives on the sheet (and goes into the xlsx file); the grid library enforces it.
import type { SheetProtection } from '../shared/workbook'
import { lockedBlocks } from '../shared/protect.ts'
import { checkbox, field, h, openDialog, showPopMenu } from './dialog'
import type { Sheet, UniverAPI } from './sheet'
import { say } from './toast'

type Custom = { unlocked?: true } & Record<string, unknown>

export const protectionOf = (sheet: Sheet): SheetProtection | undefined => (sheet.getCustomMetadata() as { protection?: SheetProtection } | undefined)?.protection
export const isProtected = (sheet: Sheet): boolean => !!protectionOf(sheet)?.sheet

/** Why a tool cannot change this sheet, or null when it can. */
export function protectedNote(sheet: Sheet | null | undefined): string | null {
  return sheet && isProtected(sheet) ? `"${sheet.getSheetName()}" is protected. Use Data > Protect > Unprotect sheet to change it.` : null
}

/** The unlocked cells of a sheet, by row. */
function unlockedCells(sheet: Sheet): Map<number, Set<number>> {
  const out = new Map<number, Set<number>>()
  sheet.getSheet().getCellMatrix().forValue((r, c, cell) => {
    if (!(cell?.custom as Custom | undefined)?.unlocked) return
    const row = out.get(r)
    if (row) row.add(c)
    else out.set(r, new Set([c]))
  })
  return out
}

/** Makes the grid match the sheet's setting: the locked cells cannot be edited while it is protected. */
export async function enforce(sheet: Sheet): Promise<void> {
  const permission = sheet.getWorksheetPermission()
  const rules = await permission.listRangeProtectionRules({ ignoreCollaborators: true })
  if (rules.length) await permission.unprotectRules(rules.map((r) => r.id))
  if (!isProtected(sheet)) return
  const rows = sheet.getMaxRows()
  const cols = sheet.getMaxColumns()
  const blocks = lockedBlocks(rows, cols, unlockedCells(sheet)) ?? [[0, 0, rows - 1, cols - 1]]
  if (!blocks.length) return
  const [rule] = await permission.protectRanges([{ ranges: blocks.map(([r0, c0, r1, c1]) => sheet.getRange(r0, c0, r1 - r0 + 1, c1 - c0 + 1)), options: { name: 'AwesomeSheet protection' } }])
  await rule.setPoint('RangeEdit' as never, false)
}

export async function enforceAll(api: UniverAPI): Promise<void> {
  for (const sheet of api.getActiveWorkbook()?.getSheets() ?? []) if (isProtected(sheet)) await enforce(sheet)
}

function setProtection(sheet: Sheet, protection: SheetProtection | undefined): void {
  const custom = { ...((sheet.getCustomMetadata() ?? {}) as Record<string, unknown>) }
  if (protection) custom.protection = protection
  else delete custom.protection
  sheet.setCustomMetadata(Object.keys(custom).length ? custom : undefined)
}

function protectDialog(sheet: Sheet): void {
  const password = h('input', { type: 'password', class: 'dlg-input dlg-grow', 'data-name': 'password', 'aria-label': 'Password (optional)', autocomplete: 'new-password', maxlength: '255' })
  const again = h('input', { type: 'password', class: 'dlg-input dlg-grow', 'data-name': 'password-again', 'aria-label': 'Password again', autocomplete: 'new-password', maxlength: '255' })
  const show = checkbox('show', 'Show what I type', false, () => { password.type = again.type = show.input.checked ? 'text' : 'password' })
  const warn = h('div', { class: 'dlg-warn', 'data-name': 'warn', role: 'alert' })
  const body = h('div', {},
    h('div', { class: 'dlg-info' }, `Only unlocked cells of "${sheet.getSheetName()}" will be editable. To keep cells editable, choose Protect > Unlock selected cells first.`),
    field('Password', [password], true), field('Again', [again], true), show.root,
    h('div', { class: 'dlg-more' }, 'The password is optional. It stops accidental changes; it does not encrypt the file. If you forget it, it cannot be recovered.'),
    warn)
  openDialog({
    title: 'Protect sheet',
    body,
    primaryLabel: 'Protect',
    onPrimary: async () => {
      if (password.value !== again.value) { warn.textContent = 'The two passwords differ.'; return false }
      const hash = password.value ? await window.awesomesheet.protect.hash(password.value) : {}
      const before = protectionOf(sheet)
      // keep what a file allowed (sorting, formatting...), replace the password
      const { algorithmName: _a, hashValue: _h, saltValue: _s, spinCount: _n, ...allow } = before ?? ({} as Partial<SheetProtection>)
      setProtection(sheet, { ...allow, sheet: true, ...hash })
      await enforce(sheet)
      say(`"${sheet.getSheetName()}" is protected.`)
    },
  })
}

function unprotectNow(sheet: Sheet): Promise<void> {
  setProtection(sheet, undefined)
  return enforce(sheet).then(() => { say(`"${sheet.getSheetName()}" is no longer protected.`) })
}

function unprotect(sheet: Sheet): void {
  const current = protectionOf(sheet)
  if (!current?.hashValue) { void unprotectNow(sheet); return }
  const password = h('input', { type: 'password', class: 'dlg-input dlg-grow', 'data-name': 'password', 'aria-label': 'Password', autocomplete: 'current-password', maxlength: '255' })
  const warn = h('div', { class: 'dlg-warn', 'data-name': 'warn', role: 'alert' })
  openDialog({
    title: 'Unprotect sheet',
    body: h('div', {}, field('Password', [password], true), warn),
    primaryLabel: 'Unprotect',
    onPrimary: async () => {
      if (!(await window.awesomesheet.protect.check(password.value, current))) { warn.textContent = 'That is not the password.'; password.select(); return false }
      await unprotectNow(sheet)
    },
  })
}

/** Marks the selected cells as staying editable (or not) when the sheet is protected. */
export function setLocked(sheet: Sheet, locked: boolean): void {
  const range = sheet.getActiveRange()
  if (!range) return
  const customs = range.getCustomMetaDatas() as (Custom | null | undefined)[][]
  const next = customs.map((row) => row.map((custom) => {
    const c: Custom = { ...(custom ?? {}) }
    if (locked) delete c.unlocked
    else c.unlocked = true
    return Object.keys(c).length ? c : {}
  }))
  range.setCustomMetaDatas(next as never)
  say(`${range.getA1Notation()} will be ${locked ? 'locked' : 'editable'} when the sheet is protected.`)
}

export function mountProtection(api: UniverAPI): void {
  api.setProtectedRangeShadowStrategy('none') // Excel does not shade locked cells
  const open = (): void => {
    const sheet = api.getActiveWorkbook()?.getActiveSheet()
    if (!sheet) return
    const anchor = document.querySelector('[data-u-command="as.protect"]')?.getBoundingClientRect() ?? null
    showPopMenu(anchor, isProtected(sheet)
      ? [{ label: 'Unprotect sheet\u2026', onClick: () => unprotect(sheet) }]
      : [
          { label: 'Protect sheet\u2026', hint: 'Only unlocked cells can change', onClick: () => protectDialog(sheet) },
          { label: 'Unlock selected cells', hint: 'They stay editable when protected', onClick: () => setLocked(sheet, false) },
          { label: 'Lock selected cells', hint: 'Cells are locked unless unlocked', onClick: () => setLocked(sheet, true) },
        ])
  }
  api.createMenu({ id: 'as.protect', title: 'Protect \u25BE', tooltip: 'Protect: lock the sheet so that only unlocked cells can change', action: () => { open(); return true } })
    .appendTo(['ribbon.data', 'ribbon.data.analysis'])
  // rows and columns added at the end of a sheet are locked like the rest; a copied sheet brings its setting along
  let again: ReturnType<typeof setTimeout> | undefined
  api.addEvent(api.Event.CommandExecuted, (e) => {
    const id = (e as { id?: string }).id ?? ''
    if (id !== 'sheet.mutation.set-worksheet-row-count' && id !== 'sheet.mutation.set-worksheet-column-count' && id !== 'sheet.mutation.insert-sheet') return
    clearTimeout(again)
    again = setTimeout(() => void enforceAll(api), 50)
  })
}
