// Contract between preload (exposed on `window.awesomesheet`) and the renderer.
// Keep this surface small and explicit: the renderer has no Node access (ADR-0002).

import type { Region } from './infer.ts'
import type { Release } from './update.ts'
import type { WikiAnswer } from './knowledge.ts'
import type { PlannerFit } from './models.ts'
import type { PlanDetail } from './planPrompt.ts'
import type { WorkbookModel } from './workbook.ts'

export type CellScalar = string | number | boolean | null

/** Compact description of one sheet's data (ADR-0005: never the whole sheet). */
export interface SheetData {
  /** Header cell texts, left to right, starting at `firstColumn`. */
  headers: string[]
  /** 0-based index of the first column of the data range (0 = column A). */
  firstColumn: number
  /** 1-based row number of the header row. */
  headerRow: number
  /** Number of data rows below the header row. */
  dataRows: number
  /** A1 notation of the whole data range, e.g. "A1:F13". */
  extent: string
  /** The first few data rows (already truncated). */
  sampleRows: CellScalar[][]
  /** Per column: what the number format says it holds (date, percent, ...), or null. Optional (P2). */
  columnKinds?: (string | null)[]
}

/** A sheet other than the one the result goes into (ADR-0014). */
export interface SheetSummary extends SheetData {
  name: string
}

/** What the model sees: the active sheet in detail, the other sheets in brief. */
export interface SheetContext extends SheetData {
  /** Name of the active sheet (where the formula will be written). Optional for single-sheet callers. */
  sheetName?: string
  /** Other sheets in the workbook (capped), so formulas can reference them. */
  others?: SheetSummary[]
}

/** A question for the help chat (ADR-0038). */
export interface ChatRequest {
  question: string
  /** Column headings of the open sheet (never values). */
  headers: string[]
  /** Earlier questions and answers in this chat, newest last (at most 3). */
  history: { q: string; a: string }[]
}

export interface ChatResult {
  ok: boolean
  text?: string
  error?: string
  canceled?: boolean
  ms: number
}

export interface FormulaRequest {
  /** One formula for a whole column: written for the target's row and copied down. */
  fill?: boolean
  context: SheetContext
  /** A1 address of the cell the formula will be written to. */
  target: string
  /** What the user typed. */
  request: string
  /** Set on the single automatic retry: the previous formula and the error the engine gave. */
  retry?: { formula: string; error: string }
}

export interface FormulaResult {
  ok: boolean
  formula?: string
  error?: string
  /** Set when the app adjusted the model's formula (e.g. extended a range), shown to the user. */
  note?: string
  /** Wall-clock time the model needed. */
  ms: number
  /** Entries of the function wiki that were shown to the model for this request (empty when none fit). */
  guide?: string[]
}

// ---- Get data (ADR-0026) -----------------------------------------------------------------------
/** A table as it arrived, before the headers are detected and the text is typed (shared/webdata.ts). */
export interface RawTable {
  name: string
  rows: (string | number | boolean | null)[][]
  /** Number formats by column, for tables from a workbook. */
  formats?: (string | null)[]
}

/** How a service wants its key (ADR-0039). */
export interface DataAuth {
  /** 'bearer': "Authorization: Bearer KEY"; 'header': "name: KEY"; 'query': "?name=KEY". */
  kind: 'bearer' | 'header' | 'query'
  name?: string
}

export interface DataFetchOptions {
  auth?: DataAuth
  /** A key typed now... */
  key?: string
  /** ...or one kept on this PC, which is only ever sent to the site it was kept for. */
  keyId?: string
  /** Follow "next page" links, at most this many pages in all. */
  pages?: number
}

interface FetchedOk {
  ok: true
  url: string
  bytes: number
  /** There are pages after the ones read. */
  more?: boolean
  /** How many pages were read. */
  pageCount?: number
  /** Why reading stopped before the last page. */
  stopped?: string
}

export type DataFetchResult =
  | (FetchedOk & { kind: 'json'; json: unknown; pages?: unknown[] })
  | (FetchedOk & { kind: 'tables'; tables: RawTable[] })
  | { ok: false; error: string }

/** A folder kept on this PC by OneDrive or Google Drive for desktop. */
export interface CloudFolder {
  id: 'onedrive' | 'googledrive'
  label: string
  path: string
}

export type AiState = 'missing' | 'loading' | 'ready' | 'error'

export interface ModelOption {
  id: string
  label: string
  modelName: string
  tier: 'standard' | 'light' | 'planner'
  bytes: number
  /** Typical peak RAM while running, MB. */
  ramMB: number
  installed: boolean
  /** Bytes already downloaded of an interrupted download (0 = none). */
  partialBytes: number
  /** Best choice for this PC's memory. */
  recommended: boolean
  /** Currently loaded / selected. */
  active: boolean
  /** Planner only: whether this PC can run it. */
  fit?: PlannerFit
}

/** The optional model for work plans (ADR-0025). */
export interface PlannerStatus {
  id: string
  label: string
  modelName: string
  bytes: number
  ramMB: number
  installed: boolean
  partialBytes: number
  fit: PlannerFit
  /** A sentence about this PC, for the Plan dialog. */
  fitNote: string
  /** loading = reading the model into memory; drafting = writing a plan. */
  phase: 'idle' | 'loading' | 'drafting'
}

export interface PlanRequest {
  /** What the plan is for, in the user's words. */
  goal: string
  detail: PlanDetail
  /** Names or roles to assign tasks to; empty = no owners. */
  people: string[]
  /** A follow-up on a draft: the plan so far and what should change. The goal may then be empty. */
  revise?: { plan: string; change: string }
}

export interface PlanResult {
  ok: boolean
  /** The plan in the text format of shared/plan.ts. */
  text?: string
  error?: string
  /** The user pressed Stop. */
  canceled?: boolean
  ms: number
}

export interface PlanProgress {
  /** Everything written so far. */
  text: string
  /** Complete task lines so far. */
  tasks: number
}

export interface DownloadState {
  id: string
  label: string
  phase: 'downloading' | 'verifying' | 'failed'
  received: number
  total: number
  error?: string
}

export interface AiStatus {
  state: AiState
  /** Display name of the loaded/selected model. */
  model?: string
  tier?: 'standard' | 'light'
  /** Human-readable detail (what is missing, the error, load time). */
  detail?: string
  /** Folders that were searched for a model file. */
  searched?: string[]
  /** The models this app knows about, with install state. */
  options: ModelOption[]
  totalRamMB: number
  download?: DownloadState
  /** Absent when the catalog has no planner model. */
  planner?: PlannerStatus
}

// ---- documents (open / save) -------------------------------------------------------------------
export interface OpenedFile {
  /** Absolute path, or null for a new unsaved workbook. */
  path: string | null
  /** File name without extension. */
  name: string
  model: WorkbookModel
  /** Features in the file that AwesomeSheet cannot keep yet (they are dropped if the file is saved). */
  lossy?: string[]
  /** Set for a format that is read but never written (.ods): saving makes an .xlsx copy. */
  imported?: boolean
  /** Set when this is unsaved work brought back after a crash. */
  restored?: { savedAt: string; note?: string }
}

/** A copy of an unsaved document, kept so a crash does not lose it. */
export interface AutosaveRequest {
  model: WorkbookModel
  name: string
}
/** `canceled` = the user closed the dialog (not an error). */
export type OpenResult = { ok: true; file: OpenedFile } | { ok: false; canceled?: boolean; error?: string }

export interface SaveRequest {
  model: WorkbookModel
  /** Index of the sheet the user is looking at (CSV saves only this sheet). */
  activeSheet: number
  /** Current file path, or null if the workbook has never been saved. */
  path: string | null
  /** Force the "Save As" dialog. */
  saveAs: boolean
  suggestedName: string
}
export type SaveResult =
  | { ok: true; path: string; name: string; note?: string }
  | { ok: false; canceled?: boolean; error?: string }

export type MenuAction =
  | { type: 'new' | 'open' | 'save' | 'saveAs' | 'closeRequested' | 'loadPending' | 'print' | 'exportPdf' | 'checkUpdates' }
  | { type: 'openRecent'; path: string }
  | { type: 'language'; code: string }

export type UpdateResult =
  | { status: 'newer'; current: string; release: Release }
  | { status: 'current'; current: string }
  | { status: 'error'; message: string }

export type UnsavedChoice = 'save' | 'discard' | 'cancel'

export interface PrintJob {
  mode: 'print' | 'pdf'
  /** A complete page made by shared/printHtml.ts. */
  html: string
  /** The document's name, for the PDF file. */
  name: string
}
export type PrintResult = { ok: true; path?: string } | { ok: false; cancelled?: boolean; error?: string }

export interface AwesomeSheetApi {
  readonly platform: string
  readonly appVersion: string
  /** True when started with AWESOMESHEET_DEBUG=1 (exposes the Univer API on window.__univer for tests). */
  readonly debug: boolean
  /** Debug mode only: make main send a File-menu action to the renderer (tests cannot click native menus). */
  readonly debugMenu?: (a: MenuAction) => void
  /** Debug mode only: the real native menu, and a way to click one of its items by path ("File > Save"). */
  readonly debugMenuItems?: () => Promise<{ path: string; accelerator?: string; enabled: boolean }[]>
  readonly debugClickMenu?: (path: string) => Promise<boolean>
  readonly debugLastPrompt?: () => Promise<string | null>
  /** The language of the spreadsheet's menus when this window opened (ADR-0044); 'en-US' style. */
  readonly language: string
  /** How Windows writes dates and numbers here (ADR-0047). */
  readonly region: Region
  /** Looking for a newer release (ADR-0045). `atStart` answers only when the person turned that on and there is one. */
  readonly updates: {
    check(): Promise<UpdateResult>
    atStart(): Promise<UpdateResult | null>
  }
  /** Print and Export as PDF (ADR-0041): the renderer lays the page out, the main process prints it. */
  readonly print: {
    run(job: PrintJob): Promise<PrintResult>
  }
  /** Sheet protection passwords (ADR-0040): hashed and checked the way Excel does. */
  readonly protect: {
    hash(password: string): Promise<{ algorithmName: string; hashValue: string; saltValue: string; spinCount: number }>
    check(password: string, stored: object): Promise<boolean>
  }
  readonly file: {
    /**
     * Shows the Open dialog and reads the chosen file. An empty, untouched window gets the file; otherwise it opens
     * in a window of its own and the result is `canceled`.
     */
    open(): Promise<OpenResult>
    /** Opens a file from the Open Recent list (main refuses paths that are not in that list). */
    openRecent(path: string): Promise<OpenResult>
    /** The file given on the command line / double-clicked, if any (returned once). */
    takeInitialFile(): Promise<OpenResult | null>
    save(req: SaveRequest): Promise<SaveResult>
    /** Keeps the window title and close-confirmation in sync with the document. */
    setDocState(state: { name: string; dirty: boolean }): void
    confirmUnsaved(name: string): Promise<UnsavedChoice>
    /** Closes the window without asking again (after the renderer saved or the user discarded). */
    closeNow(): void
    onMenu(cb: (a: MenuAction) => void): () => void
    /** Shows the Open dialog in a cloud-synced folder (CloudFolder.path). */
    openFrom(folder: string): Promise<OpenResult>
    /** Opens a file that was dragged onto the window. */
    openDropped(file: File): Promise<OpenResult>
    /** A new, empty window. */
    newWindow(): void
    /** This window now shows a new workbook that has no file yet. */
    newDocument(): void
    /** This window is no longer empty, so the file waiting for it should get a window of its own. */
    pendingElsewhere(): void
    autosave(req: AutosaveRequest): Promise<void>
  }
  readonly data: {
    /** Reads a web address. Only ever on the user's request (or a refresh the user asked for). */
    fetch(url: string, options?: DataFetchOptions): Promise<DataFetchResult>
    /** Keeps a key on this PC (encrypted by Windows) for the site of `url`; null when it cannot be kept safely. */
    keepKey(url: string, key: string): Promise<string | null>
    /** Forgets a key kept on this PC. */
    forgetKey(id: string): Promise<void>
    cloudFolders(): Promise<CloudFolder[]>
  }
  readonly ai: {
    getStatus(): Promise<AiStatus>
    /** Subscribe to status changes. Returns an unsubscribe function. */
    onStatus(cb: (s: AiStatus) => void): () => void
    generateFormula(req: FormulaRequest): Promise<FormulaResult>
    /** A playbook from the function wiki whose name or phrases appear in the request (steps are plain-English operations), or null. */
    findPlaybook(request: string): Promise<{ name: string; steps: string[] } | null>
    /** The function wiki's answer to "how do I use X?" / "which function ...?", or null when the request is not such a question. */
    describe(request: string): Promise<WikiAnswer[] | null>
    /** Starts (or resumes) downloading a catalog model; progress arrives through onStatus. */
    downloadModel(id: string): Promise<{ ok: boolean; error?: string }>
    cancelDownload(): Promise<void>
    /** Drafts a work plan with the planner model; progress arrives through onPlanProgress. */
    generatePlan(req: PlanRequest): Promise<PlanResult>
    cancelPlan(): Promise<void>
    onPlanProgress(cb: (p: PlanProgress) => void): () => void
    /** Answers a question in words with the Calculation agent's model; the text so far arrives through onChatProgress. */
    chat(req: ChatRequest): Promise<ChatResult>
    cancelChat(): Promise<void>
    onChatProgress(cb: (text: string) => void): () => void
    /** Switches to an installed model. */
    useModel(id: string): Promise<{ ok: boolean; error?: string }>
    /** Deletes a downloaded model file to free disk space. */
    deleteModel(id: string): Promise<{ ok: boolean; error?: string }>
  }
}

declare global {
  interface Window {
    awesomesheet: AwesomeSheetApi
  }
}
