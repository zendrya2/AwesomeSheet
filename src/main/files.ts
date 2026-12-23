// Documents in the main process: one window per workbook (ADR-0018), the File menu, Open/Save dialogs, recent files,
// window titles, the unsaved-changes guard and crash recovery. The renderer owns the workbook; main owns dialogs and
// the file system.
import { app, BrowserWindow, dialog, ipcMain, Menu, shell, type BaseWindow, type IpcMainEvent, type IpcMainInvokeEvent, type MenuItemConstructorOptions } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AutosaveRequest, MenuAction, OpenResult, SaveRequest, SaveResult, UnsavedChoice } from '../shared/api.ts'
import { SUPPORTED_OPEN_EXTENSIONS, type WorkbookModel } from '../shared/workbook.ts'
import { readWorkbookFile, writeWorkbookFile } from './fileio/index.ts'
import { RecoveryStore, type Snapshot } from './recovery.ts'
import { chooseTheme, currentTheme, THEMES } from './theme'
import { chooseLanguage, currentLanguage } from './language'
import { updatesConfigured } from './updates'
import { readSettings, writeSetting } from './settings'
import { LANGUAGES } from '../shared/languages.ts'
import { isTestMode } from './testmode'

const MAX_RECENT = 8
/** File types the app can write; anything else opened (for example .ods) is saved through Save As. */
const WRITABLE = /\.(xlsx|xlsm|csv|tsv)$/i
/** Below this much memory, a third window asks first: each one is its own page of about 200 MB. */
const SMALL_PC_BYTES = 6 * 1024 ** 3

const MY_KNOWLEDGE_README = `# Your own notes for the assistant

Put .md files in this folder. The assistant reads them together with the built-in function wiki the next time you ask for a
formula, and shows the entries it used on the answer card. An entry with the same name as a built-in one replaces it.
(This README is not read by the assistant.)

Format, one entry per heading:

    ### Net revenue
    - ask: net revenue, revenue after discount, real sales
    - use when: you want revenue after discounts
    - example: =SUMPRODUCT(D2:D100,E2:E100,1-F2:F100)
    - notes: our net revenue is units times price times one minus the discount in column F

"ask" is what people type, "use when" says when the entry applies, "example" is a formula to follow (repeat the line for
more), "notes" is a sentence of advice. Entries named like a function (### SUM) change how that function is explained.

Steps (a "playbook") run when you ask for it by name, one after another, using the same plain-English operations the
assistant understands:

    ### Clean my export
    - ask: clean my export, tidy the import
    - use when: a CSV was pasted from the accounting system
    - do: trim spaces; convert text to numbers; delete empty rows
`

/** One window and the document it shows. */
interface Doc {
  readonly id: number
  readonly win: BrowserWindow
  name: string
  dirty: boolean
  /** The file shown (or about to be shown), null for a workbook that was never saved. */
  path: string | null
  /** Files this window itself opened or saved: the only ones it may save to without a dialog. */
  own: Set<string>
  forceClose: boolean
  /** What the window loads when it asks: a file from the command line, another window, or crash recovery. */
  pending: (() => OpenResult | Promise<OpenResult>) | null
  /** Set when the file shown has features we would drop when saving over it. */
  lossy: { path: string; features: string[] } | null
  recoveryId: string
}

const key = (p: string): string => path.resolve(p).toLowerCase()
const openable = (p: string): boolean => (SUPPORTED_OPEN_EXTENSIONS as readonly string[]).includes(path.extname(p).slice(1).toLowerCase())
const newId = (): string => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export class Documents {
  private docs = new Map<number, Doc>()
  private recent: string[] = []
  private lastDir: string = app.getPath('documents')
  private readonly recovery = new RecoveryStore(() => path.join(app.getPath('userData'), 'recovery'))
  private crashes = 0
  private readonly makeWindow: () => BrowserWindow

  constructor(makeWindow: () => BrowserWindow) {
    this.makeWindow = makeWindow
  }

  // ---- setup ---------------------------------------------------------------------------------
  init(): void {
    this.recent = this.loadRecent()
    this.registerIpc()
    this.buildMenu()
  }

  /** The first windows: any unsaved work from last time, then the file the app was started with (or an empty workbook). */
  async start(argv: string[]): Promise<void> {
    const file = this.fileFromArgs(argv, process.cwd())
    const restored = await this.offerRecovery()
    if (file) this.openWindowFor(file)
    else if (!restored) this.openWindow()
  }

  /** The app was started again while running: show the file (or a new window), as Excel does. */
  openFromOutside(argv: string[], cwd: string): void {
    const file = this.fileFromArgs(argv, cwd)
    if (!file) return this.focus(this.openWindow())
    const already = this.showing(file)
    if (already) return this.focus(already)
    const blank = [...this.docs.values()].find((d) => !d.dirty && !d.path && !d.pending)
    if (!blank) return this.focus(this.openWindowFor(file))
    blank.path = file
    blank.pending = () => this.openHere(blank, file)
    this.send(blank, { type: 'loadPending' })
    this.focus(blank)
  }

  private fileFromArgs(argv: string[], cwd: string): string | null {
    for (const a of argv.slice(1)) {
      if (a.startsWith('-') || !openable(a)) continue
      const full = path.resolve(cwd, a)
      if (fs.existsSync(full)) return full
    }
    return null
  }

  // ---- windows -------------------------------------------------------------------------------
  private openWindow(recoveryId = newId()): Doc {
    const win = this.makeWindow()
    const id = win.webContents.id
    const doc: Doc = { id, win, name: 'Untitled', dirty: false, path: null, own: new Set(), forceClose: false, pending: null, lossy: null, recoveryId }
    this.docs.set(id, doc)
    win.on('close', (e) => {
      if (doc.dirty && !doc.forceClose) {
        e.preventDefault()
        this.send(doc, { type: 'closeRequested' })
      }
    })
    win.on('closed', () => {
      this.docs.delete(id)
      if (doc.forceClose || !doc.dirty) void this.recovery.remove(doc.recoveryId) // closed on purpose: nothing to recover
    })
    win.webContents.on('render-process-gone', (_e, details) => {
      if (details.reason !== 'clean-exit') void this.afterCrash(doc)
    })
    this.updateTitle(doc)
    return doc
  }

  private openWindowFor(file: string): Doc {
    const doc = this.openWindow()
    doc.path = file // taken at once, so a second request for the same file finds this window
    doc.pending = () => this.openHere(doc, file)
    return doc
  }

  private focus(doc: Doc): void {
    if (doc.win.isMinimized()) doc.win.restore()
    doc.win.focus()
  }

  private showing(p: string): Doc | undefined {
    const k = key(p)
    return [...this.docs.values()].find((d) => d.path && key(d.path) === k)
  }

  private async roomForAnother(parent: BrowserWindow): Promise<boolean> {
    if (os.totalmem() >= SMALL_PC_BYTES || this.docs.size < 2 || isTestMode()) return true
    const r = await dialog.showMessageBox(parent, {
      type: 'question',
      buttons: ['Open', 'Cancel'],
      cancelId: 1,
      noLink: true,
      message: 'Open another window?',
      detail: `Each window uses about 200 MB of memory and this computer has ${(os.totalmem() / 1024 ** 3).toFixed(0)} GB. With ${this.docs.size} already open it may become slow.`,
    })
    return r.response === 0
  }

  broadcast(channel: string, payload: unknown): void {
    for (const d of this.docs.values()) if (!d.win.isDestroyed()) d.win.webContents.send(channel, payload)
  }

  // ---- crash recovery ------------------------------------------------------------------------
  private async offerRecovery(): Promise<number> {
    const found = await this.recovery.list()
    if (!found.length) return 0
    const choice = await this.askRecover(found)
    if (choice === 'discard') for (const s of found) await this.recovery.remove(s.id)
    if (choice !== 'restore') return 0
    for (const s of found) this.restore(s)
    return found.length
  }

  private async askRecover(found: Snapshot[]): Promise<'restore' | 'later' | 'discard'> {
    if (isTestMode()) return (process.env.AWESOMESHEET_TEST_RECOVER as 'restore' | 'later' | 'discard' | undefined) ?? 'later'
    const r = await dialog.showMessageBox({
      type: 'question',
      title: 'AwesomeSheet',
      buttons: ['Restore', 'Not now', 'Discard'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
      message: 'AwesomeSheet did not close properly. Restore your unsaved work?',
      detail: found.map((s) => `${s.name}  (kept ${new Date(s.savedAt).toLocaleString()})`).join('\n'),
    })
    return r.response === 0 ? 'restore' : r.response === 2 ? 'discard' : 'later'
  }

  private restore(s: Snapshot): Doc {
    const doc = this.openWindow(s.id)
    let file = s.path
    let note: string | undefined
    if (file) {
      // never save over a file that changed after the snapshot without the user choosing to
      try {
        if (fs.statSync(file).mtimeMs > Date.parse(s.savedAt) + 2000) note = 'The file on disk has changed since then, so saving asks for a name.'
      } catch {
        note = 'The original file is no longer there.'
      }
      if (note) file = null
    }
    doc.name = s.name
    doc.path = file
    if (file) doc.own.add(key(file))
    doc.lossy = file && s.lossy.length ? { path: file, features: s.lossy } : null
    doc.pending = () => ({ ok: true, file: { path: file, name: s.name, model: s.model, restored: { savedAt: s.savedAt, note } } })
    return doc
  }

  /** The page of one window crashed: bring its work back in a new window. */
  private async afterCrash(doc: Doc): Promise<void> {
    if (++this.crashes > 3) return // whatever keeps crashing it, do not loop; the snapshot is offered at the next start
    const snapshot = await this.recovery.read(doc.recoveryId)
    if (snapshot) this.restore(snapshot)
    else if (doc.path) this.openWindowFor(doc.path)
    else this.openWindow()
    if (!doc.win.isDestroyed()) doc.win.destroy()
  }

  // ---- recent files --------------------------------------------------------------------------
  private recentFile(): string {
    return path.join(app.getPath('userData'), 'recent.json')
  }
  private loadRecent(): string[] {
    try {
      const list = JSON.parse(fs.readFileSync(this.recentFile(), 'utf8'))
      return Array.isArray(list) ? list.filter((p): p is string => typeof p === 'string').slice(0, MAX_RECENT) : []
    } catch {
      return []
    }
  }
  private addRecent(p: string): void {
    this.recent = [p, ...this.recent.filter((r) => r.toLowerCase() !== p.toLowerCase())].slice(0, MAX_RECENT)
    try {
      fs.mkdirSync(path.dirname(this.recentFile()), { recursive: true })
      fs.writeFileSync(this.recentFile(), JSON.stringify(this.recent))
    } catch {
      /* recent files are a convenience; ignore write failures */
    }
    app.addRecentDocument(p)
    this.lastDir = path.dirname(p)
    this.buildMenu()
  }

  // ---- menu ----------------------------------------------------------------------------------
  private send(doc: Doc, a: MenuAction): void {
    if (!doc.win.isDestroyed()) doc.win.webContents.send('file:menu', a)
  }

  private sendTo(win: BaseWindow | undefined, a: MenuAction): void {
    const all = [...this.docs.values()]
    const doc = all.find((d) => d.win === win) ?? all.find((d) => d.win === BrowserWindow.getFocusedWindow()) ?? all.at(-1)
    if (doc) this.send(doc, a)
  }

  private useLanguage(code: string): void {
    chooseLanguage(code)
    this.buildMenu()
    for (const doc of this.docs.values()) this.send(doc, { type: 'language', code })
  }

  private buildMenu(): void {
    const item = (a: MenuAction) => (_i: unknown, w: BaseWindow | undefined): void => this.sendTo(w, a)
    const recent: MenuItemConstructorOptions[] = this.recent.length
      ? this.recent.map((p) => ({ label: p, click: item({ type: 'openRecent', path: p }) }))
      : [{ label: 'No recent files', enabled: false }]
    const template: MenuItemConstructorOptions[] = [
      {
        label: '&File',
        submenu: [
          { label: '&New', accelerator: 'CmdOrCtrl+N', click: item({ type: 'new' }) },
          { label: '&Open…', accelerator: 'CmdOrCtrl+O', click: item({ type: 'open' }) },
          { label: 'Open &Recent', submenu: recent },
          { type: 'separator' },
          { label: '&Save', accelerator: 'CmdOrCtrl+S', click: item({ type: 'save' }) },
          { label: 'Save &As…', accelerator: 'CmdOrCtrl+Shift+S', click: item({ type: 'saveAs' }) },
          { type: 'separator' },
          { label: 'Export as P&DF…', click: item({ type: 'exportPdf' }) },
          { label: '&Print…', accelerator: 'CmdOrCtrl+P', click: item({ type: 'print' }) },
          { type: 'separator' },
          { label: '&Close window', accelerator: 'CmdOrCtrl+W', click: (_i, w) => w?.close() },
          { role: 'quit', label: 'E&xit' },
        ],
      },
      {
        label: '&View',
        submenu: [{
          label: '&Appearance',
          submenu: THEMES.map(([theme, label]) => ({ label, type: 'radio' as const, checked: currentTheme() === theme, click: () => { chooseTheme(theme); this.buildMenu() } })),
        }, {
          label: '&Language',
          submenu: LANGUAGES.map(([code, label]) => ({ label, type: 'radio' as const, checked: currentLanguage() === code, click: () => this.useLanguage(code) })),
        }],
      },
      {
        label: '&Help',
        submenu: [
          { label: '&About AwesomeSheet', click: (_i, w) => void this.showAbout(w) },
          { label: '&Function wiki (read)', click: () => void this.openWiki(false) },
          { label: 'Open my &knowledge folder', click: () => void this.openWiki(true) },
          { label: '&Third-party licenses', click: () => void this.openNotices() },
          ...(updatesConfigured()
            ? [
                { type: 'separator' as const },
                { label: 'Check for &updates…', click: item({ type: 'checkUpdates' }) },
                { label: 'Check when AwesomeSheet &starts', type: 'checkbox' as const, checked: readSettings().updateCheck === true, click: (i: Electron.MenuItem) => writeSetting('updateCheck', i.checked) },
              ]
            : []),
        ],
      },
      ...(app.isPackaged ? [] : [{ label: '&Developer', submenu: [{ role: 'toggleDevTools' as const }, { role: 'reload' as const }] }]),
    ]
    Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  }

  // ---- help ---------------------------------------------------------------------------------
  private async showAbout(win: BaseWindow | undefined): Promise<void> {
    const opts = {
      type: 'info' as const,
      title: 'About AwesomeSheet',
      message: `AwesomeSheet ${app.getVersion()}`,
      detail: 'A free, open-source spreadsheet with an AI assistant that runs entirely on this computer.\nYour spreadsheets never leave it.\nData > Get data contacts only the web addresses you ask it to read.\n\nLicensed under the Apache License 2.0.\nThird-party licences: Help > Third-party licenses.',
      buttons: ['OK'],
    }
    if (win) await dialog.showMessageBox(win as BrowserWindow, opts)
    else await dialog.showMessageBox(opts)
  }

  /**
   * The function wiki the assistant looks requests up in: the built-in files (to read) or the user's own folder (to add
   * notes the assistant should follow). The user's folder gets a short README with the format the first time.
   */
  private async openWiki(mine: boolean): Promise<void> {
    const dir = mine ? path.join(app.getPath('userData'), 'knowledge') : app.isPackaged ? path.join(process.resourcesPath, 'knowledge') : path.join(app.getAppPath(), 'knowledge')
    try {
      if (mine) {
        fs.mkdirSync(dir, { recursive: true })
        const readme = path.join(dir, 'README.md')
        if (!fs.existsSync(readme)) fs.writeFileSync(readme, MY_KNOWLEDGE_README)
      }
    } catch {
      /* opening the folder below reports the problem */
    }
    if (!fs.existsSync(dir) || (await shell.openPath(dir)) !== '') await dialog.showMessageBox({ type: 'warning', message: 'The folder could not be opened.', detail: dir })
  }

  private async openNotices(): Promise<void> {
    const file = app.isPackaged ? path.join(process.resourcesPath, 'THIRD_PARTY_NOTICES.txt') : path.join(app.getAppPath(), 'build', 'THIRD_PARTY_NOTICES.txt')
    if (!fs.existsSync(file) || (await shell.openPath(file)) !== '') {
      await dialog.showMessageBox({ type: 'warning', message: 'The third-party licence list was not found.', detail: file })
    }
  }

  // ---- title ---------------------------------------------------------------------------------
  private updateTitle(doc: Doc): void {
    if (!doc.win.isDestroyed()) doc.win.setTitle(`${doc.dirty ? '* ' : ''}${doc.name} - AwesomeSheet`)
  }

  // ---- opening and saving ----------------------------------------------------------------------
  /** Reads a file into this window (the window is empty, or has been made for it). */
  private async openHere(doc: Doc, p: string): Promise<OpenResult> {
    const r = await readWorkbookFile(p)
    if (!r.ok) {
      if (doc.path === p) doc.path = null
      return { ok: false, error: r.error }
    }
    return this.adopt(doc, p, r.model)
  }

  private adopt(doc: Doc, p: string, model: WorkbookModel): OpenResult {
    this.addRecent(p)
    const features = model.lossyFeatures ?? []
    // a format we only read (.ods) is never overwritten, so there is nothing to confirm when saving
    const imported = !WRITABLE.test(p)
    doc.path = p
    doc.own.add(key(p))
    doc.lossy = features.length && !imported ? { path: p, features } : null
    return { ok: true, file: { path: p, name: path.basename(p, path.extname(p)), model: { ...model, lossyFeatures: undefined }, lossy: features.length ? features : undefined, ...(imported ? { imported: true } : {}) } }
  }

  /**
   * A window asks to open a file: an untouched empty window takes it, otherwise it gets a window of its own
   * (then this window is told nothing more happens here).
   */
  private async openFor(doc: Doc, p: string): Promise<OpenResult> {
    const already = this.showing(p)
    if (already) {
      this.focus(already)
      return { ok: false, canceled: true }
    }
    const r = await readWorkbookFile(p) // read first, so a bad file is reported here and no empty window appears
    if (!r.ok) return { ok: false, error: r.error }
    if (!doc.dirty && !doc.path) return this.adopt(doc, p, r.model)
    if (!(await this.roomForAnother(doc.win))) return { ok: false, canceled: true }
    const next = this.openWindow()
    next.path = p
    next.pending = () => this.adopt(next, p, r.model)
    return { ok: false, canceled: true }
  }

  private async chooseAndOpen(doc: Doc, folder?: string): Promise<OpenResult> {
    let chosen: string | undefined = isTestMode() ? process.env.AWESOMESHEET_TEST_OPEN_PATH : undefined
    if (!chosen) {
      const r = await dialog.showOpenDialog(doc.win, {
        title: 'Open',
        defaultPath: folder ?? this.lastDir,
        properties: ['openFile'],
        filters: [{ name: 'Spreadsheets', extensions: [...SUPPORTED_OPEN_EXTENSIONS] }, { name: 'All files', extensions: ['*'] }],
      })
      if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true }
      chosen = r.filePaths[0]
    }
    return this.openFor(doc, chosen)
  }

  private async confirmLossy(doc: Doc, fileName: string, features: string[]): Promise<'anyway' | 'saveAs' | 'cancel'> {
    if (isTestMode() && process.env.AWESOMESHEET_TEST_LOSSY_CHOICE) return process.env.AWESOMESHEET_TEST_LOSSY_CHOICE as 'anyway' | 'saveAs' | 'cancel'
    const r = await dialog.showMessageBox(doc.win, {
      type: 'warning',
      buttons: ['Save As a new file…', 'Save and remove them', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
      message: `"${fileName}" contains features AwesomeSheet cannot keep yet`,
      detail: `Saving over it will remove: ${features.join(', ')}.\n\nChoose "Save As a new file" to keep your original untouched.`,
    })
    return r.response === 0 ? 'saveAs' : r.response === 1 ? 'anyway' : 'cancel'
  }

  private async save(doc: Doc, req: SaveRequest): Promise<SaveResult> {
    if (!req || typeof req !== 'object' || !req.model || !Array.isArray(req.model.sheets)) return { ok: false, error: 'Invalid save request.' }
    const known = typeof req.path === 'string' && doc.own.has(key(req.path))
    let target: string | null = !req.saveAs && known && WRITABLE.test(req.path!) ? req.path! : null
    // Saving over a file that has things we cannot keep would silently destroy them: ask first.
    if (target && doc.lossy && key(doc.lossy.path) === key(target)) {
      const choice = await this.confirmLossy(doc, path.basename(target), doc.lossy.features)
      if (choice === 'cancel') return { ok: false, canceled: true }
      if (choice === 'saveAs') target = null
      else doc.lossy = null // the user accepted the loss for this document
    }
    if (!target) {
      let chosen: string | undefined = isTestMode() ? process.env.AWESOMESHEET_TEST_SAVE_PATH : undefined
      if (!chosen) {
        const macros = !!req.model.macros
        const r = await dialog.showSaveDialog(doc.win, {
          title: 'Save As',
          defaultPath: path.join(req.path ? path.dirname(req.path) : this.lastDir, `${req.suggestedName || 'Untitled'}.${macros ? 'xlsm' : 'xlsx'}`),
          filters: [
            ...(macros ? [{ name: 'Excel workbook with macros (*.xlsm)', extensions: ['xlsm'] }] : []),
            { name: 'Excel workbook (*.xlsx)', extensions: ['xlsx'] },
            { name: 'CSV, current sheet only (*.csv)', extensions: ['csv'] },
            { name: 'Tab-separated, current sheet only (*.tsv)', extensions: ['tsv'] },
          ],
        })
        if (r.canceled || !r.filePath) return { ok: false, canceled: true }
        chosen = r.filePath
      }
      target = WRITABLE.test(chosen) ? chosen : `${chosen}.xlsx`
    }
    const other = this.showing(target)
    if (other && other !== doc) return { ok: false, error: 'That file is open in another AwesomeSheet window. Close it there, or choose another name.' }
    const res = await writeWorkbookFile(target, req.model, req.activeSheet)
    if (!res.ok) return { ok: false, error: res.error }
    if (doc.lossy && key(doc.lossy.path) !== key(target)) doc.lossy = null
    doc.path = target
    doc.own.add(key(target))
    void this.recovery.remove(doc.recoveryId)
    this.addRecent(target)
    // things created in the app that this file type cannot hold must be named, not silently dropped
    const dropped = req.model.lossyFeatures?.length ? `Not saved (the file format cannot hold them yet): ${req.model.lossyFeatures.join(', ')}.` : undefined
    return { ok: true, path: target, name: path.basename(target, path.extname(target)), note: [res.note, dropped].filter(Boolean).join(' ') || undefined }
  }

  // ---- IPC -----------------------------------------------------------------------------------
  private find(e: IpcMainEvent | IpcMainInvokeEvent): Doc | undefined {
    const doc = this.docs.get(e.sender.id)
    return doc && e.senderFrame === e.sender.mainFrame ? doc : undefined
  }

  /** The folder of the file a window shows, if it has one. */
  folderOf(e: IpcMainInvokeEvent): string | null {
    const file = this.find(e)?.path
    return file ? path.dirname(file) : null
  }

  /** True when a message comes from the page of one of our windows. */
  owns(e: IpcMainEvent | IpcMainInvokeEvent): boolean {
    return !!this.find(e)
  }

  private registerIpc(): void {
    const handle = (channel: string, fn: (doc: Doc, arg: never) => unknown): void => {
      ipcMain.handle(channel, (e, arg) => {
        const doc = this.find(e)
        if (!doc) throw new Error('Untrusted sender')
        return fn(doc, arg as never)
      })
    }
    const on = (channel: string, fn: (doc: Doc, arg: never) => void): void => {
      ipcMain.on(channel, (e, arg) => {
        const doc = this.find(e)
        if (doc) fn(doc, arg as never)
      })
    }

    handle('file:open', (doc) => this.chooseAndOpen(doc))
    // Open, starting in a folder OneDrive or Google Drive keeps on this PC (the user still picks the file)
    handle('file:openFrom', (doc, folder: unknown) => this.chooseAndOpen(doc, typeof folder === 'string' && folder.length < 500 ? folder : undefined))
    handle('file:openRecent', async (doc, p: unknown) => {
      // Only paths we previously opened/saved may be reopened this way.
      if (typeof p !== 'string' || !this.recent.some((r) => r.toLowerCase() === p.toLowerCase())) return { ok: false, error: 'That file is not in the recent list.' }
      const res = await this.openFor(doc, p)
      if (!res.ok && res.error) {
        this.recent = this.recent.filter((r) => r.toLowerCase() !== p.toLowerCase())
        this.buildMenu()
      }
      return res
    })
    // A file dragged onto the window: the preload resolves the path from the dropped File, the page cannot make one up.
    handle('file:openDropped', (doc, p: unknown) => {
      if (typeof p !== 'string' || !p || !openable(p)) return { ok: false, error: `AwesomeSheet opens ${SUPPORTED_OPEN_EXTENSIONS.map((x) => `.${x}`).join(', ')} files.` }
      return this.openFor(doc, p)
    })
    handle('file:takeInitial', (doc) => {
      const load = doc.pending
      doc.pending = null
      return load ? load() : null
    })
    // the window was no longer empty when its file arrived: give the file a window of its own
    on('file:pendingElsewhere', (doc) => {
      const p = doc.path
      if (!doc.pending || !p) return
      doc.pending = null
      doc.path = null
      this.openWindowFor(p)
    })
    on('file:newWindow', (doc) => {
      void this.roomForAnother(doc.win).then((yes) => yes && this.openWindow())
    })
    // File > New in an untouched window: it now shows a workbook that has no file
    on('file:newDocument', (doc) => {
      doc.path = null
      doc.lossy = null
      doc.own.clear()
    })
    handle('file:save', (doc, req: SaveRequest) => this.save(doc, req))
    handle('file:autosave', async (doc, req: AutosaveRequest) => {
      if (!doc.dirty || !req?.model || !Array.isArray(req.model.sheets)) return
      await this.recovery.write({ version: 1, id: doc.recoveryId, savedAt: new Date().toISOString(), name: String(req.name).slice(0, 120), path: doc.path, lossy: doc.lossy?.features ?? [], model: req.model })
    })
    on('file:docState', (doc, s: { name?: unknown; dirty?: unknown }) => {
      doc.name = typeof s?.name === 'string' && s.name ? s.name.slice(0, 120) : 'Untitled'
      doc.dirty = s?.dirty === true
      this.updateTitle(doc)
    })
    handle('file:confirmUnsaved', async (doc, name: unknown): Promise<UnsavedChoice> => {
      if (isTestMode() && process.env.AWESOMESHEET_TEST_UNSAVED_CHOICE) return process.env.AWESOMESHEET_TEST_UNSAVED_CHOICE as UnsavedChoice
      this.focus(doc)
      const r = await dialog.showMessageBox(doc.win, {
        type: 'question',
        buttons: ['Save', "Don't Save", 'Cancel'],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
        message: `Do you want to save changes to "${typeof name === 'string' ? name : 'Untitled'}"?`,
        detail: "Your changes will be lost if you don't save them.",
      })
      return r.response === 0 ? 'save' : r.response === 1 ? 'discard' : 'cancel'
    })
    on('file:closeNow', (doc) => {
      doc.forceClose = true
      doc.win.close()
    })

    // Tests cannot click the native menu over the DevTools protocol, so debug mode can inspect the real menu
    // and invoke its items (this runs the same click handlers a user's mouse click or shortcut would).
    if (isTestMode()) {
      on('debug:menu', (doc, a: MenuAction) => this.send(doc, a))
      const name = (i: Electron.MenuItem): string => i.label.replace(/&/g, '') // drop the Alt-key mnemonic markers
      const walk = (items: Electron.MenuItem[], prefix = ''): { path: string; accelerator?: string; enabled: boolean }[] =>
        items.flatMap((i) => (i.type === 'separator' ? [] : [{ path: prefix + name(i), accelerator: i.accelerator ? String(i.accelerator) : undefined, enabled: i.enabled }, ...(i.submenu ? walk(i.submenu.items, `${prefix}${name(i)} > `) : [])]))
      handle('debug:menuItems', () => walk(Menu.getApplicationMenu()?.items ?? []))
      handle('debug:clickMenu', (doc, itemPath: string) => {
        const findItem = (items: Electron.MenuItem[], prefix = ''): Electron.MenuItem | undefined => {
          for (const i of items) {
            if (prefix + name(i) === itemPath) return i
            const inner = i.submenu ? findItem(i.submenu.items, `${prefix}${name(i)} > `) : undefined
            if (inner) return inner
          }
          return undefined
        }
        const found = findItem(Menu.getApplicationMenu()?.items ?? [])
        if (!found?.enabled) return false
        found.click(undefined as never, doc.win, doc.win.webContents)
        return true
      })
    }
  }
}
