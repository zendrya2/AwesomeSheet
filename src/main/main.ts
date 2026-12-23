import { app, BrowserWindow, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import path from 'node:path'
import type { ChatRequest, DataFetchOptions, FormulaRequest, PlanRequest } from '../shared/api'
import { forgetKey } from './dataKeys'
import { PLAN_DETAILS, PLAN_LIMITS_REQUEST } from '../shared/planPrompt'
import { Documents } from './files'
import { LlmService } from './llm'
import { isPrintJob, runPrintJob } from './print'
import { checkPassword, hashPassword } from './sheetPassword'
import { applyTheme, windowColor } from './theme'
import { currentLanguage } from './language'
import { checkAtStart, checkForUpdate } from './updates'
import { isTestMode } from './testmode'
import { getRegion, regionOf, setRegion } from '../shared/infer'
import { cloudFolders, fetchData, keepKey } from './webdata'

// Test runs open the window behind other apps; Chromium then treats it as occluded and pauses animation frames,
// which stalls Univer's render lifecycle (a loading skeleton stays on top). Debug mode disables that throttling.
if (isTestMode()) app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

const isDev = !app.isPackaged && !!process.env.VITE_DEV_SERVER_URL
const llm = new LlmService()
const docs = new Documents(createWindow) // one window per workbook (ADR-0018); they share the model
/** The window whose plan is being drafted: only that window can stop it, and closing it stops it. */
let planOwner: number | null = null

function createWindow(): BrowserWindow {
  // a further window steps down and right from the one in front, so it does not hide it exactly
  const front = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().at(-1)
  const at = front && !front.isMaximized() ? front.getPosition() : null
  const win = new BrowserWindow({
    ...(at ? { x: at[0]! + 32, y: at[1]! + 32 } : {}),
    width: 1400,
    height: 840,
    minWidth: 900,
    minHeight: 520,
    title: 'AwesomeSheet',
    backgroundColor: windowColor(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: !isTestMode(),
    },
  })
  // Open external links in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // a file or link dropped on the page must not replace it
  win.webContents.on('will-navigate', (e) => e.preventDefault())

  if (isDev) {
    void win.loadURL(process.env.VITE_DEV_SERVER_URL!)
  } else {
    void win.loadFile(path.join(__dirname, '../dist/index.html'))
  }
  return win
}

/** Only accept IPC from the top frame of one of our own windows. */
const fromOurWindow = (e: IpcMainInvokeEvent): boolean => docs.owns(e)

function isFormulaRequest(x: unknown): x is FormulaRequest {
  if (!x || typeof x !== 'object') return false
  const r = x as FormulaRequest
  return (
    typeof r.target === 'string' && /^[A-Z]{1,3}[0-9]{1,7}$/.test(r.target) &&
    typeof r.request === 'string' && r.request.length > 0 && r.request.length <= 1000 &&
    !!r.context && Array.isArray(r.context.headers) && Array.isArray(r.context.sampleRows) &&
    typeof r.context.extent === 'string' &&
    (r.context.sheetName === undefined || (typeof r.context.sheetName === 'string' && r.context.sheetName.length <= 100)) &&
    (r.fill === undefined || typeof r.fill === 'boolean') &&
    (r.context.others === undefined ||
      (Array.isArray(r.context.others) && r.context.others.length <= 12 &&
        r.context.others.every((o) => !!o && typeof o.name === 'string' && o.name.length <= 100 && Array.isArray(o.headers) && Array.isArray(o.sampleRows) && typeof o.extent === 'string')))
  )
}

function isPlanRequest(x: unknown): x is PlanRequest {
  if (!x || typeof x !== 'object') return false
  const r = x as PlanRequest
  const text = (v: unknown, max: number): boolean => typeof v === 'string' && v.trim().length > 0 && v.length <= max
  if (r.revise !== undefined && !(r.revise && text(r.revise.plan, PLAN_LIMITS_REQUEST.maxPlan) && text(r.revise.change, PLAN_LIMITS_REQUEST.maxChange))) return false
  return (
    typeof r.goal === 'string' && (r.revise !== undefined || r.goal.trim().length >= PLAN_LIMITS_REQUEST.minGoal) && r.goal.length <= PLAN_LIMITS_REQUEST.maxGoal &&
    Object.hasOwn(PLAN_DETAILS, r.detail) &&
    Array.isArray(r.people) && r.people.length <= PLAN_LIMITS_REQUEST.maxPeople &&
    r.people.every((p) => typeof p === 'string' && p.length <= 200)
  )
}

function isChatRequest(x: unknown): x is ChatRequest {
  if (!x || typeof x !== 'object') return false
  const r = x as ChatRequest
  const text = (s: unknown, max: number): boolean => typeof s === 'string' && s.length <= max
  return text(r.question, 1000) && r.question.trim().length > 0 &&
    Array.isArray(r.headers) && r.headers.length <= 30 && r.headers.every((h) => text(h, 200)) &&
    Array.isArray(r.history) && r.history.length <= 3 && r.history.every((t) => !!t && text(t.q, 1000) && text(t.a, 4000))
}

function isFetchOptions(x: unknown): x is DataFetchOptions {
  if (!x || typeof x !== 'object') return false
  const o = x as DataFetchOptions
  const text = (s: unknown, max: number): boolean => s === undefined || (typeof s === 'string' && s.length <= max)
  return text(o.key, 4000) && text(o.keyId, 100) &&
    (o.pages === undefined || (Number.isInteger(o.pages) && o.pages >= 1 && o.pages <= 1000)) &&
    (o.auth === undefined || (!!o.auth && ['bearer', 'header', 'query'].includes(o.auth.kind) && text(o.auth.name, 64)))
}

function registerIpc(): void {
  // the preload needs the real app version (npm env vars do not exist in a packaged app)
  ipcMain.on('app:getVersion', (e) => { e.returnValue = app.getVersion() })
  ipcMain.on('settings:language', (e) => { e.returnValue = currentLanguage() })
  ipcMain.on('settings:region', (e) => { e.returnValue = getRegion() })
  ipcMain.handle('updates:check', (e) => (fromOurWindow(e) ? checkForUpdate() : { status: 'error', message: 'Not available.' }))
  ipcMain.handle('updates:atStart', (e) => (fromOurWindow(e) ? checkAtStart() : null))
  ipcMain.handle('ai:getStatus', (e) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    return llm.getStatus()
  })
  if (isTestMode()) ipcMain.handle('debug:lastPrompt', (e) => (fromOurWindow(e) ? llm.lastUserPrompt : null))
  ipcMain.handle('ai:describe', (e, request: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    return typeof request === 'string' && request.length <= 1000 ? llm.describe(request) : null
  })
  ipcMain.handle('ai:findPlaybook', (e, request: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    return typeof request === 'string' && request.length <= 1000 ? llm.findPlaybook(request) : null
  })
  ipcMain.handle('ai:generateFormula', (e, req: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    if (!isFormulaRequest(req)) return { ok: false, error: 'Invalid request.', ms: 0 }
    return llm.generateFormula(req)
  })
  const modelId = (x: unknown): string | null => (typeof x === 'string' && x.length > 0 && x.length < 100 ? x : null)
  ipcMain.handle('ai:downloadModel', (e, id: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    const m = modelId(id)
    return m ? llm.downloadModel(m) : { ok: false, error: 'Invalid model.' }
  })
  ipcMain.handle('ai:cancelDownload', (e) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    llm.cancelDownload()
  })
  ipcMain.handle('ai:useModel', (e, id: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    const m = modelId(id)
    return m ? llm.useModel(m) : { ok: false, error: 'Invalid model.' }
  })
  ipcMain.handle('ai:deleteModel', (e, id: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    const m = modelId(id)
    return m ? llm.deleteModel(m) : { ok: false, error: 'Invalid model.' }
  })
  ipcMain.handle('ai:generatePlan', (e, req: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    if (!isPlanRequest(req)) return { ok: false, error: 'Describe what the plan is for in a sentence or two.', ms: 0 }
    const sender = e.sender
    if (planOwner === null) planOwner = sender.id
    const stop = (): void => llm.cancelPlan()
    if (planOwner === sender.id) sender.once('destroyed', stop)
    return llm.generatePlan(req, (p) => { if (!sender.isDestroyed()) sender.send('ai:planProgress', p) }).finally(() => {
      if (planOwner === sender.id) planOwner = null
      if (!sender.isDestroyed()) sender.removeListener('destroyed', stop)
    })
  })
  ipcMain.handle('ai:cancelPlan', (e) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    if (planOwner === e.sender.id) llm.cancelPlan()
  })
  ipcMain.handle('ai:chat', (e, req: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    if (!isChatRequest(req)) return { ok: false, error: 'Ask a shorter question.', ms: 0 }
    const sender = e.sender
    return llm.chat(sender.id, req, (text) => { if (!sender.isDestroyed()) sender.send('ai:chatProgress', text) })
  })
  ipcMain.handle('ai:cancelChat', (e) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    llm.cancelChat(e.sender.id)
  })
  ipcMain.handle('data:fetch', (e, url: unknown, options: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    if (typeof url !== 'string' || url.length > 2000) return { ok: false, error: 'Paste a web address.' }
    return options === undefined || isFetchOptions(options) ? fetchData(url, options) : { ok: false, error: 'Those settings cannot be used.' }
  })
  ipcMain.handle('data:keepKey', (e, url: unknown, key: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    return typeof url === 'string' && url.length <= 2000 && typeof key === 'string' && key.length <= 4000 ? keepKey(url, key) : null
  })
  ipcMain.handle('print:run', (e, job: unknown) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!fromOurWindow(e) || !win || !isPrintJob(job)) throw new Error('Untrusted request')
    return runPrintJob(win, job, docs.folderOf(e))
  })
  ipcMain.handle('protect:hash', (e, password: unknown) => {
    if (!fromOurWindow(e) || typeof password !== 'string' || !password || password.length > 255) throw new Error('Untrusted request')
    return hashPassword(password)
  })
  ipcMain.handle('protect:check', (e, password: unknown, stored: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    return typeof password === 'string' && password.length <= 255 && !!stored && typeof stored === 'object' && checkPassword(password, stored)
  })
  ipcMain.handle('data:forgetKey', (e, id: unknown) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    if (typeof id === 'string' && id.length <= 100) forgetKey(id)
  })
  ipcMain.handle('data:cloudFolders', (e) => {
    if (!fromOurWindow(e)) throw new Error('Untrusted sender')
    return cloudFolders()
  })
  llm.onStatus((s) => docs.broadcast('ai:status', s))
}

// Only one copy of the app runs: opening another file hands it to this one, so the model is loaded once.
const launch = { argv: process.argv, cwd: process.cwd() }
if (!app.requestSingleInstanceLock(launch)) app.quit()
else {
  app.on('second-instance', (_e, argv, cwd, data) => {
    const d = data as Partial<typeof launch> | undefined
    docs.openFromOutside(d?.argv ?? argv, d?.cwd ?? cwd)
  })
  void app.whenReady().then(async () => {
    // how Windows writes dates and numbers here, for CSV files (known before any file is read)
    setRegion(regionOf((isTestMode() && process.env.AWESOMESHEET_TEST_REGION) || app.getSystemLocale()))
    applyTheme()
    docs.init()
    registerIpc()
    await docs.start(process.argv)
    void llm.start() // load the model in the background; the UI shows its state
    void cloudFolders() // find OneDrive / Google Drive folders ahead of Get data
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) void docs.start([])
    })
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  void llm.dispose()
})
