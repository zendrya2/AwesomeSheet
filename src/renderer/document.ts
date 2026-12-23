// The open document: new / open / save / save as, dirty tracking, and the unsaved-changes flow.
// The renderer owns the workbook (Univer); main owns dialogs and files (see src/main/files.ts).
import type { MenuAction, OpenResult, SaveResult } from '../shared/api'
import { SUPPORTED_OPEN_EXTENSIONS, type WorkbookModel } from '../shared/workbook'
import { normalizePictures } from './pictureFormats'
import { activeSheet, isCellEdit, type UniverAPI } from './sheet'
import { modelToUniver, univerToModel } from './workbookConvert'
import { attachDisplayText } from './displayText'
import { say } from './toast'

const EMPTY: WorkbookModel = { name: 'Untitled', sheets: [{ name: 'Sheet1', rowCount: 0, colCount: 0, cells: {} }] }

export interface DocumentController {
  readonly state: { name: string; path: string | null; dirty: boolean }
  /** The same commands the File menu triggers (exposed for tests via the debug hook). */
  readonly cmd: { handle(a: MenuAction): void }
  /** File > Open, starting in the given folder. */
  openFrom(folder: string): void
  /** Keeps a recovery copy now if there is anything new to keep (it also runs by itself). */
  autosave(): Promise<void>
}

/** How often unsaved work is copied, at least; a workbook that takes long to copy is copied less often. */
const AUTOSAVE_MS = 30_000
/** Files that can be dragged onto the window. */
const OPENABLE = new RegExp(`\\.(${SUPPORTED_OPEN_EXTENSIONS.join('|')})$`, 'i')

export function mountDocument(api: UniverAPI, onDocumentReplaced: () => void, onSaved: (previousPath: string | null) => void = () => undefined, onLoaded: () => Promise<void> = async () => undefined, onPrint: (mode: 'print' | 'pdf', name: string) => void = () => undefined): DocumentController {
  const file = window.awesomesheet.file
  const state = { name: 'Untitled', path: null as string | null, dirty: false }
  let loading = false
  let busy = false
  let edits = 0 // counts changes, so saving and autosave know whether there is anything new
  let copied = 0 // the value of `edits` that the last recovery copy holds
  /** An empty workbook that was never saved and never touched: opening or New can use this window. */
  const untouched = (): boolean => !state.dirty && state.path === null

  // ---- state ---------------------------------------------------------------------------------
  function publish(): void {
    file.setDocState({ name: state.name, dirty: state.dirty })
  }
  function setDirty(d: boolean): void {
    if (state.dirty === d) return
    state.dirty = d
    publish()
  }

  api.addEvent(api.Event.CommandExecuted, (e) => {
    // Cell/sheet edits are "sheet.mutation.*" (not the values the formula engine writes back, see isCellEdit). Selection changes are operations.
    if (!loading && isCellEdit(e)) {
      edits++
      setDirty(true)
    }
  })

  // ---- loading -------------------------------------------------------------------------------
  async function load(model: WorkbookModel, name: string, filePath: string | null): Promise<void> {
    loading = true
    try {
      onDocumentReplaced()
      const data = modelToUniver(model, Date.now().toString(36)) // convert first: if this fails the old file stays open
      // Close before opening: when Univer closes a workbook it forgets the colouring rules of every open one, so a
      // file opened the other way round never shows its highlighting (ADR-0027).
      const old = api.getActiveWorkbook()
      if (old) api.disposeUnit(old.getId())
      api.createWorkbook(data)
      state.name = name
      state.path = filePath
      await onLoaded().catch((e) => console.warn('Some settings of the file could not be applied', e))
      await api.getFormula().onCalculationResultApplied(2500).catch(() => undefined)
      await new Promise((r) => setTimeout(r, 150))
    } finally {
      loading = false
    }
    state.dirty = false
    publish()
  }

  // ---- saving --------------------------------------------------------------------------------
  async function save(saveAs: boolean): Promise<boolean> {
    const wb = api.getActiveWorkbook()
    if (!wb) return false
    const at = edits
    const snapshot = wb.save()
    await normalizePictures(snapshot) // pictures in a format xlsx cannot hold (BMP...) are saved as PNG
    const model = univerToModel(snapshot, state.name)
    const active = activeSheet(api)
    const activeIndex = Math.max(0, snapshot.sheetOrder.indexOf(active?.getSheetId() ?? ''))
    // A CSV/TSV file holds the sheet as it looks (dates as dates). Save As does not know the file type yet, so it reads the text too.
    const mayBeCsv = saveAs || !state.path || !/\.(xlsx|xlsm)$/i.test(state.path)
    const activeModel = model.sheets[activeIndex]
    if (mayBeCsv && active && activeModel) attachDisplayText(active, activeModel)
    const res: SaveResult = await file.save({
      model,
      activeSheet: activeIndex,
      path: state.path,
      saveAs,
      suggestedName: state.name,
    })
    if (res.ok) {
      const before = state.path
      state.path = res.path
      onSaved(before)
      state.name = res.name
      state.dirty = edits !== at // something typed while the file was being written is still unsaved
      publish()
      say(res.note ? `Saved. ${res.note}` : `Saved ${res.name}`)
      return true
    }
    if (!res.canceled) say(res.error ?? 'The file could not be saved.', 'err')
    return false
  }

  /** Copies unsaved work to the recovery folder (main writes it). */
  async function autosave(): Promise<void> {
    const wb = api.getActiveWorkbook()
    if (!wb || !state.dirty || loading || busy || edits === copied) return
    const at = edits
    const snapshot = wb.save()
    await normalizePictures(snapshot)
    await file.autosave({ model: univerToModel(snapshot, state.name), name: state.name })
    copied = at
  }

  let delay = AUTOSAVE_MS
  async function autosaveLoop(): Promise<void> {
    const started = performance.now()
    try {
      await autosave()
    } catch (e) {
      console.warn('The recovery copy could not be made', e)
    }
    // a big workbook that takes a second to copy is copied every 100 seconds, not every 30
    delay = Math.min(10 * 60_000, Math.max(AUTOSAVE_MS, 100 * (performance.now() - started)))
    setTimeout(() => void autosaveLoop(), delay)
  }
  setTimeout(() => void autosaveLoop(), delay)

  /** Returns true when it is OK to close the current document. */
  async function resolveUnsaved(): Promise<boolean> {
    if (!state.dirty) return true
    const choice = await file.confirmUnsaved(state.name)
    if (choice === 'cancel') return false
    if (choice === 'save') return save(false)
    return true
  }

  // ---- actions -------------------------------------------------------------------------------
  /** Shows a file main has read for this window. */
  async function show(res: OpenResult, announce = true): Promise<void> {
    if (!res.ok) {
      if (!res.canceled) say(res.error ?? 'The file could not be opened.', 'err')
      return
    }
    const { file: opened } = res
    const { model } = opened
    await load(model, opened.name, opened.path)
    if (opened.restored) {
      state.dirty = true
      publish()
      say(`Brought back your unsaved work from ${new Date(opened.restored.savedAt).toLocaleString()}. Save it to keep it. ${opened.restored.note ?? ''}`.trim(), 'warn')
    } else if (opened.imported) {
      say(`Opened ${opened.name}. ${opened.lossy ? `Not imported: ${opened.lossy.join(', ')}. ` : ''}Saving makes an .xlsx copy; the original file is not changed.`, opened.lossy ? 'warn' : undefined)
    } else if (opened.lossy) {
      say(`Opened ${opened.name}, but it contains ${opened.lossy.join(', ')}, which AwesomeSheet cannot keep yet. They are not shown and would be removed if you save over this file.`, 'warn')
    } else if (model.macros) {
      say(`Opened ${opened.name}. Its macros are kept when you save as .xlsm; AwesomeSheet does not run them.`)
    } else if (announce) say(`Opened ${opened.name}`)
  }

  /** Main decides where the file goes: here if this window is untouched, else a window of its own. */
  async function openWith(opener: () => Promise<OpenResult>): Promise<void> {
    await show(await opener())
  }

  async function run(fn: () => Promise<void>): Promise<void> {
    if (busy) return // ignore double-clicks / key repeat while a dialog or file operation is in progress
    busy = true
    try {
      await fn()
    } finally {
      busy = false
    }
  }

  const handle = (a: MenuAction): void => {
    switch (a.type) {
      case 'new':
        void run(async () => {
          if (!untouched()) return file.newWindow()
          await load(EMPTY, 'Untitled', null)
          file.newDocument()
        })
        break
      case 'loadPending':
        // a file is on its way to this window; if it is no longer empty (or is busy), the file gets its own window
        if (busy || !untouched()) file.pendingElsewhere()
        else void run(async () => {
          const res = await file.takeInitialFile()
          if (res) await show(res)
        })
        break
      case 'open':
        void run(() => openWith(() => file.open()))
        break
      case 'openRecent':
        void run(() => openWith(() => file.openRecent(a.path)))
        break
      case 'save':
        void run(async () => { await save(false) })
        break
      case 'saveAs':
        void run(async () => { await save(true) })
        break
      case 'print':
      case 'exportPdf':
        if (!loading) onPrint(a.type === 'print' ? 'print' : 'pdf', state.name)
        break
      case 'closeRequested':
        void run(async () => {
          if (await resolveUnsaved()) file.closeNow()
        })
        break
    }
  }
  file.onMenu(handle)
  /** File > Open, starting in a folder that OneDrive or Google Drive keeps on this PC (used by Get data). */
  const openFrom = (folder: string): void => { void run(() => openWith(() => file.openFrom(folder))) }

  // Spreadsheet files dragged onto the window. Anything else is left to the grid, but never replaces the page.
  const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer?.types.includes('Files')
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault() }, true)
  window.addEventListener('drop', (e) => {
    const files = Array.from(e.dataTransfer?.files ?? [])
    if (!files.length) return
    e.preventDefault()
    const sheets = files.filter((f) => OPENABLE.test(f.name))
    if (!sheets.length) {
      if (!files.every((f) => f.type.startsWith('image/'))) say(`Only ${SUPPORTED_OPEN_EXTENSIONS.map((x) => `.${x}`).join(', ')} files can be opened.`, 'warn')
      return
    }
    e.stopPropagation()
    void run(async () => {
      for (const f of sheets) await openWith(() => file.openDropped(f))
    })
  }, true)

  // A file passed on the command line (or double-clicked in Explorer), sent from another window, or recovered.
  void run(async () => {
    const res = await file.takeInitialFile()
    if (res) await show(res, false)
  })

  publish()
  return { state, cmd: { handle }, openFrom, autosave }
}
