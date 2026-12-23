import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { AiStatus, AutosaveRequest, ChatRequest, ChatResult, DataFetchOptions, FormulaRequest, FormulaResult, MenuAction, OpenResult, PlanProgress, PlanRequest, PlanResult, PrintJob, SaveRequest, SaveResult, AwesomeSheetApi, UnsavedChoice } from '../shared/api.ts'

const api: AwesomeSheetApi = {
  platform: process.platform,
  appVersion: ipcRenderer.sendSync('app:getVersion') as string,
  debug: process.env.AWESOMESHEET_DEBUG === '1',
  language: ipcRenderer.sendSync('settings:language') as string,
  region: ipcRenderer.sendSync('settings:region') as AwesomeSheetApi['region'],
  updates: {
    check: () => ipcRenderer.invoke('updates:check'),
    atStart: () => ipcRenderer.invoke('updates:atStart'),
  },
  ...(process.env.AWESOMESHEET_DEBUG === '1'
    ? {
        debugMenu: (a: MenuAction) => ipcRenderer.send('debug:menu', a),
        debugMenuItems: () => ipcRenderer.invoke('debug:menuItems'),
        debugClickMenu: (p: string) => ipcRenderer.invoke('debug:clickMenu', p),
        debugLastPrompt: (): Promise<string | null> => ipcRenderer.invoke('debug:lastPrompt'),
      }
    : {}),
  print: {
    run: (job: PrintJob) => ipcRenderer.invoke('print:run', job),
  },
  protect: {
    hash: (password: string) => ipcRenderer.invoke('protect:hash', password),
    check: (password: string, stored: object) => ipcRenderer.invoke('protect:check', password, stored),
  },
  file: {
    open: (): Promise<OpenResult> => ipcRenderer.invoke('file:open'),
    openRecent: (path: string): Promise<OpenResult> => ipcRenderer.invoke('file:openRecent', path),
    takeInitialFile: (): Promise<OpenResult | null> => ipcRenderer.invoke('file:takeInitial'),
    save: (req: SaveRequest): Promise<SaveResult> => ipcRenderer.invoke('file:save', req),
    setDocState: (state) => ipcRenderer.send('file:docState', state),
    confirmUnsaved: (name: string): Promise<UnsavedChoice> => ipcRenderer.invoke('file:confirmUnsaved', name),
    closeNow: () => ipcRenderer.send('file:closeNow'),
    onMenu: (cb) => {
      const handler = (_e: Electron.IpcRendererEvent, a: MenuAction): void => cb(a)
      ipcRenderer.on('file:menu', handler)
      return () => ipcRenderer.removeListener('file:menu', handler)
    },
    openFrom: (folder: string): Promise<OpenResult> => ipcRenderer.invoke('file:openFrom', folder),
    openDropped: (f: File): Promise<OpenResult> => ipcRenderer.invoke('file:openDropped', webUtils.getPathForFile(f)),
    newWindow: () => ipcRenderer.send('file:newWindow'),
    newDocument: () => ipcRenderer.send('file:newDocument'),
    pendingElsewhere: () => ipcRenderer.send('file:pendingElsewhere'),
    autosave: (req: AutosaveRequest): Promise<void> => ipcRenderer.invoke('file:autosave', req),
  },
  data: {
    fetch: (url: string, options?: DataFetchOptions) => ipcRenderer.invoke('data:fetch', url, options),
    keepKey: (url: string, key: string) => ipcRenderer.invoke('data:keepKey', url, key),
    forgetKey: (id: string) => ipcRenderer.invoke('data:forgetKey', id),
    cloudFolders: () => ipcRenderer.invoke('data:cloudFolders'),
  },
  ai: {
    getStatus: (): Promise<AiStatus> => ipcRenderer.invoke('ai:getStatus'),
    onStatus: (cb) => {
      const handler = (_e: Electron.IpcRendererEvent, s: AiStatus): void => cb(s)
      ipcRenderer.on('ai:status', handler)
      return () => ipcRenderer.removeListener('ai:status', handler)
    },
    generateFormula: (req: FormulaRequest): Promise<FormulaResult> => ipcRenderer.invoke('ai:generateFormula', req),
    findPlaybook: (request: string): Promise<{ name: string; steps: string[] } | null> => ipcRenderer.invoke('ai:findPlaybook', request),
    describe: (request: string) => ipcRenderer.invoke('ai:describe', request),
    downloadModel: (id: string) => ipcRenderer.invoke('ai:downloadModel', id),
    cancelDownload: () => ipcRenderer.invoke('ai:cancelDownload'),
    useModel: (id: string) => ipcRenderer.invoke('ai:useModel', id),
    deleteModel: (id: string) => ipcRenderer.invoke('ai:deleteModel', id),
    generatePlan: (req: PlanRequest): Promise<PlanResult> => ipcRenderer.invoke('ai:generatePlan', req),
    cancelPlan: () => ipcRenderer.invoke('ai:cancelPlan'),
    chat: (req: ChatRequest): Promise<ChatResult> => ipcRenderer.invoke('ai:chat', req),
    cancelChat: () => ipcRenderer.invoke('ai:cancelChat'),
    onChatProgress: (cb: (text: string) => void) => {
      const handler = (_e: unknown, text: string): void => cb(text)
      ipcRenderer.on('ai:chatProgress', handler)
      return () => ipcRenderer.removeListener('ai:chatProgress', handler)
    },
    onPlanProgress: (cb) => {
      const handler = (_e: Electron.IpcRendererEvent, p: PlanProgress): void => cb(p)
      ipcRenderer.on('ai:planProgress', handler)
      return () => ipcRenderer.removeListener('ai:planProgress', handler)
    },
  },
}

contextBridge.exposeInMainWorld('awesomesheet', api)
