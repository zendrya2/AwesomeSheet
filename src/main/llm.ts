import { app } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AiStatus, ChatRequest, ChatResult, DownloadState, FormulaRequest, FormulaResult, ModelOption, PlanProgress, PlanRequest, PlanResult, PlannerStatus } from '../shared/api'
import { MODEL_CATALOG, plannerFit, plannerFitNote, recommendTier, type FormulaTier, type ModelEntry } from '../shared/models'
import { PLAN_SYSTEM_PROMPT, buildPlanPrompt, planGrammar, planMaxTokens } from '../shared/planPrompt'
import { tidyReply } from '../shared/plan'
import { KnowledgeIndex, answerHelp, describeEntry, findPlaybook, lookup, type WikiAnswer } from '../shared/knowledge'
import { CHAT_SYSTEM_PROMPT, FORMULA_GRAMMAR, SYSTEM_PROMPT, buildChatPrompt, buildUserPrompt, expandSampleRanges, extractFormula, plainAnswer, quoteSheetNames } from '../shared/prompt'
import { loadKnowledge } from './knowledge'
import { DownloadError, downloadFile, partialSize } from './download'
import { readSettings, writeSetting } from './settings'
import { isTestMode } from './testmode'

type Llama = Awaited<ReturnType<typeof import('node-llama-cpp').getLlama>>
type LlamaModel = Awaited<ReturnType<Llama['loadModel']>>
type LlamaContext = Awaited<ReturnType<LlamaModel['createContext']>>
type Session = InstanceType<typeof import('node-llama-cpp').LlamaChatSession>
type Grammar = Awaited<ReturnType<Llama['createGrammar']>>
type BaseStatus = Omit<AiStatus, 'options' | 'totalRamMB' | 'download' | 'planner'>

const GENERATION_TIMEOUT_MS = 90_000
const PLAN_TIMEOUT_MS = 8 * 60_000
/** The planner holds several GB, so it is let go after this long without a draft. */
const PLANNER_IDLE_MS = 5 * 60_000

/** Debug mode only: a canned draft, so the Plan dialog can be tested without a model. */
const testPlanReply = (): string | undefined => (isTestMode() ? process.env.AWESOMESHEET_TEST_PLAN_REPLY : undefined)

/** Debug mode only: a canned chat answer, so the Chat can be tested without a model. */
const testChatReply = (): string | undefined => (isTestMode() ? process.env.AWESOMESHEET_TEST_CHAT_REPLY : undefined)
const CHAT_TIMEOUT_MS = 3 * 60_000

/** Memory-bound work: a few threads are as fast as all of them and leave the PC usable. */
const llamaThreads = (): number => Math.max(2, Math.min(4, os.cpus().length - 1))

const progressOf = (text: string): PlanProgress => ({ text, tasks: (text.match(/^\d+\. [^\n]*\n/gm) ?? []).length })

/** The catalog; debug mode can substitute entries (tests serve a model from a local server). */
function catalog(): readonly ModelEntry[] {
  if (isTestMode() && process.env.AWESOMESHEET_TEST_CATALOG) {
    try {
      return JSON.parse(process.env.AWESOMESHEET_TEST_CATALOG) as ModelEntry[]
    } catch {
      /* fall through to the real catalog */
    }
  }
  return MODEL_CATALOG
}

/** Where downloaded models are stored (and the first place we look). */
export function downloadDir(): string {
  return process.env.AWESOMESHEET_MODELS_DIR || path.join(app.getPath('userData'), 'models')
}

/** Folders searched for model files, most specific first. */
export function modelSearchDirs(): string[] {
  const dirs = [
    downloadDir(),
    path.join(app.getPath('userData'), 'models'),
    // dev convenience: <project>/models (disabled in tests that need a clean "no model installed" state)
    ...(isTestMode() && process.env.AWESOMESHEET_NO_DEV_MODELS === '1' ? [] : [path.join(app.getAppPath(), 'models')]),
  ]
  return [...new Set(dirs)]
}

function findFile(entry: ModelEntry): string | null {
  for (const dir of modelSearchDirs()) {
    const filePath = path.join(dir, entry.file)
    if (fs.existsSync(filePath)) return filePath
  }
  return null
}

function readPreferred(): string | null {
  const v = readSettings().preferredModel
  return typeof v === 'string' ? v : null
}
const writePreferred = (id: string | null): void => writeSetting('preferredModel', id)

/** The model to load: forced by env, else the user's choice, else the first installed in catalog order. */
function chooseModel(): { entry: ModelEntry; filePath: string } | null {
  const forced = process.env.AWESOMESHEET_MODEL
  const all = catalog().filter((m) => m.tier !== 'planner') // the planner is never the formula assistant
  const preferred = readPreferred()
  const order = forced
    ? all.filter((m) => m.id === forced)
    : [...all.filter((m) => m.id === preferred), ...all.filter((m) => m.id !== preferred)]
  for (const entry of order) {
    const filePath = findFile(entry)
    if (filePath) return { entry, filePath }
  }
  return null
}

/**
 * Owns the llama.cpp model and the model files. Loads in the background (loading takes ~10-20 s),
 * answers one request at a time, reuses one chat session so the cached prompt prefix is kept (ADR-0004),
 * and manages downloads / switching / deleting models (ADR-0013).
 */
export class LlmService {
  private base: BaseStatus = { state: 'missing' }
  private dl: DownloadState | undefined
  private dlCtl: AbortController | null = null
  private listeners = new Set<(s: AiStatus) => void>()
  private llama: Llama | null = null
  private model: LlamaModel | null = null
  private context: LlamaContext | null = null
  private session: Session | null = null
  /** Debug/test mode only: the last user prompt sent to the model, so tests can check what the model really sees. */
  lastUserPrompt: string | null = null
  /** The function wiki: undefined = not loaded yet, null = missing. `mine` holds only the user's own entries. */
  private kb: { all: KnowledgeIndex; mine: KnowledgeIndex | null } | null | undefined
  private grammar: Grammar | null = null
  private activeId: string | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private chatAbort: { owner: number; ctl: AbortController } | null = null
  private totalRamMB = Number(isTestMode() ? process.env.AWESOMESHEET_TEST_TOTAL_RAM_MB : 0) || Math.round(os.totalmem() / 1048576)
  private cpuThreads = os.cpus().length
  // the planner model for work plans (ADR-0025), loaded only while it is wanted
  private plannerModel: LlamaModel | null = null
  private plannerContext: LlamaContext | null = null
  private plannerSession: Session | null = null
  private plannerLoadedId: string | null = null
  private plannerPhase: PlannerStatus['phase'] = 'idle'
  private plannerIdle: ReturnType<typeof setTimeout> | null = null
  private planAbort: AbortController | null = null

  // ---- status --------------------------------------------------------------------------------
  private partialBytes(m: ModelEntry): number {
    try {
      return fs.statSync(path.join(downloadDir(), `${m.file}.partial`)).size
    } catch {
      return 0
    }
  }

  private options(): ModelOption[] {
    const recommended = recommendTier(this.totalRamMB)
    const fit = plannerFit(this.totalRamMB, this.cpuThreads)
    let recommendedGiven = false
    return catalog().map((m) => {
      const planner = m.tier === 'planner'
      const isRec = planner ? fit === 'good' : m.tier === recommended && !recommendedGiven
      if (isRec && !planner) recommendedGiven = true
      return {
        id: m.id, label: m.label, modelName: m.modelName, tier: m.tier, bytes: m.bytes, ramMB: m.ramMB,
        installed: findFile(m) !== null, partialBytes: this.partialBytes(m), recommended: isRec,
        active: !planner && this.activeId === m.id, ...(planner ? { fit } : {}),
      }
    })
  }

  private plannerEntry(): ModelEntry | null {
    return catalog().find((m) => m.tier === 'planner') ?? null
  }

  private plannerStatus(): PlannerStatus | undefined {
    const entry = this.plannerEntry()
    if (!entry) return undefined
    return {
      id: entry.id, label: entry.label, modelName: entry.modelName, bytes: entry.bytes, ramMB: entry.ramMB,
      installed: testPlanReply() !== undefined || findFile(entry) !== null,
      partialBytes: this.partialBytes(entry),
      fit: plannerFit(this.totalRamMB, this.cpuThreads),
      fitNote: plannerFitNote(this.totalRamMB, this.cpuThreads),
      phase: this.plannerPhase,
    }
  }

  getStatus(): AiStatus {
    return { ...this.base, options: this.options(), totalRamMB: this.totalRamMB, download: this.dl, planner: this.plannerStatus() }
  }

  onStatus(cb: (s: AiStatus) => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  private publish(base?: BaseStatus): void {
    if (base) this.base = base
    const s = this.getStatus()
    for (const cb of this.listeners) cb(s)
  }

  // ---- loading -------------------------------------------------------------------------------
  async start(): Promise<void> {
    const found = chooseModel()
    if (!found) {
      this.activeId = null
      this.publish({ state: 'missing', searched: modelSearchDirs(), detail: 'No AI model is installed yet.' })
      return
    }
    const { entry, filePath } = found
    const tier = entry.tier as FormulaTier // chooseModel leaves the planner out
    this.activeId = entry.id
    this.publish({ state: 'loading', model: entry.label, tier, detail: 'Loading model…' })
    const t0 = Date.now()
    try {
      // node-llama-cpp is ESM-only; the main bundle is CJS, so load it dynamically (it is kept external).
      const { getLlama, LlamaChatSession, resolveChatWrapper } = await import('node-llama-cpp')
      this.llama ??= await getLlama({ gpu: false, maxThreads: llamaThreads() })
      this.model = await this.llama.loadModel({ modelPath: filePath })
      this.context = await this.model.createContext({ contextSize: 2048 })
      this.grammar = await this.llama.createGrammar({ grammar: FORMULA_GRAMMAR })
      // Thinking must be off in the chat template, not via a token budget (ADR-0004 addendum).
      const chatWrapper = resolveChatWrapper(this.model, {
        customWrapperSettings: { jinjaTemplate: { reasoning: false }, gemma4: { reasoning: false } },
      })
      this.session = new LlamaChatSession({
        contextSequence: this.context.getSequence(),
        systemPrompt: SYSTEM_PROMPT,
        chatWrapper,
      })
      this.publish({ state: 'ready', model: entry.label, tier, detail: `Loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s` })
    } catch (e) {
      await this.unload()
      this.activeId = null
      this.publish({
        state: 'error', model: entry.label, tier,
        detail: `Could not load the model: ${e instanceof Error ? e.message : String(e)}`,
      })
    }
  }

  /** Frees the model's memory (waits for a running request to finish first). */
  private async unload(): Promise<void> {
    await this.queue.catch(() => undefined)
    this.session = null
    this.grammar = null
    try {
      await this.context?.dispose()
      await this.model?.dispose()
    } catch {
      /* already gone */
    }
    this.context = null
    this.model = null
  }

  // ---- model management ----------------------------------------------------------------------
  async useModel(id: string): Promise<{ ok: boolean; error?: string }> {
    const entry = catalog().find((m) => m.id === id)
    if (!entry) return { ok: false, error: 'Unknown model.' }
    if (entry.tier === 'planner') return { ok: false, error: 'The Planner makes work plans. It does not replace the Calculation agent.' }
    if (!findFile(entry)) return { ok: false, error: 'That model is not downloaded yet.' }
    writePreferred(id)
    await this.unload()
    await this.start()
    return { ok: true }
  }

  async deleteModel(id: string): Promise<{ ok: boolean; error?: string }> {
    const entry = catalog().find((m) => m.id === id)
    if (!entry) return { ok: false, error: 'Unknown model.' }
    if (this.dl?.id === id && this.dl.phase !== 'failed') return { ok: false, error: 'This model is being downloaded. Cancel the download first.' }
    const file = path.join(downloadDir(), entry.file)
    const inFolder = fs.existsSync(file) || fs.existsSync(`${file}.partial`)
    if (!inFolder) {
      return findFile(entry)
        ? { ok: false, error: 'This model file is outside the app\'s model folder. Delete it manually to free the space.' }
        : { ok: false, error: 'That model is not installed.' }
    }
    if (entry.tier === 'planner') {
      if (this.planAbort) return { ok: false, error: 'A plan is being drafted. Stop it first.' }
      await this.unloadPlanner() // Windows cannot delete a memory-mapped file
    }
    if (this.activeId === id) {
      await this.unload()
      this.activeId = null
    }
    try {
      fs.rmSync(file, { force: true })
      fs.rmSync(`${file}.partial`, { force: true })
    } catch (e) {
      return { ok: false, error: `Could not delete the file: ${e instanceof Error ? e.message : String(e)}` }
    }
    if (this.dl?.id === id) this.dl = undefined
    // If we just deleted the active model, fall back to another installed one (or the "missing" state).
    if (this.base.state === 'ready' || this.base.state === 'error' || this.base.state === 'loading') {
      if (this.activeId === null) await this.start()
      else this.publish()
    } else {
      this.publish()
    }
    return { ok: true }
  }

  async downloadModel(id: string): Promise<{ ok: boolean; error?: string }> {
    const entry = catalog().find((m) => m.id === id)
    if (!entry) return { ok: false, error: 'Unknown model.' }
    if (this.dlCtl) return { ok: false, error: 'A download is already running.' }
    if (findFile(entry)) return { ok: false, error: 'That model is already installed.' }
    const ctl = new AbortController()
    this.dlCtl = ctl
    const total = entry.bytes
    this.dl = { id, label: entry.label, phase: 'downloading', received: await partialSize(path.join(downloadDir(), entry.file)), total }
    this.publish()
    let lastPush = 0
    // Runs in the background; progress reaches the UI through status events (throttled).
    void (async () => {
      try {
        await downloadFile({
          url: entry.url,
          dest: path.join(downloadDir(), entry.file),
          sha256: entry.sha256,
          bytes: entry.bytes,
          signal: ctl.signal,
          onPhase: (phase) => { this.dl = { ...this.dl!, phase }; this.publish() },
          onProgress: (received) => {
            const now = Date.now()
            if (now - lastPush < 250 && received < total) return
            lastPush = now
            this.dl = { ...this.dl!, received }
            this.publish()
          },
        })
        this.dl = undefined
        this.dlCtl = null
        // First model on this PC: use it right away. Otherwise just list it as installed (the planner never becomes the assistant).
        if (entry.tier !== 'planner' && (this.base.state === 'missing' || this.base.state === 'error')) {
          writePreferred(id)
          await this.start()
        } else {
          this.publish()
        }
      } catch (e) {
        this.dlCtl = null
        if (e instanceof DownloadError && e.code === 'aborted') {
          this.dl = undefined // partial file is kept so the download can be resumed
        } else {
          this.dl = { ...this.dl!, phase: 'failed', error: e instanceof Error ? e.message : String(e) }
        }
        this.publish()
      }
    })()
    return { ok: true }
  }

  cancelDownload(): void {
    this.dlCtl?.abort()
  }

  // ---- function wiki -------------------------------------------------------------------------
  /** Loaded on first use (a few milliseconds). */
  private loadWiki(): { all: KnowledgeIndex; mine: KnowledgeIndex | null } | null {
    if (this.kb !== undefined) return this.kb
    this.kb = null
    try {
      const builtIn = app.isPackaged ? path.join(process.resourcesPath, 'knowledge') : path.join(app.getAppPath(), 'knowledge')
      // tests point the user folder at a temporary one
      const mine = isTestMode() && process.env.AWESOMESHEET_TEST_USER_KB ? process.env.AWESOMESHEET_TEST_USER_KB : path.join(app.getPath('userData'), 'knowledge')
      const all = loadKnowledge(builtIn, mine)
      const own = all.entries().filter((e) => e.source === 'user')
      this.kb = all.size > 0 ? { all, mine: own.length > 0 ? new KnowledgeIndex(own) : null } : null
    } catch {
      /* the assistant works without the wiki */
    }
    return this.kb
  }

  /**
   * What is shown to the model as reference. By default only the user's own entries: in the A/B test the built-in wiki did
   * not improve the local models' answers and cost about a second per request (ADR-0023). AWESOMESHEET_KB=all shows the
   * built-in entries too, AWESOMESHEET_KB=0 switches the wiki off (playbooks included).
   */
  private knowledge(): KnowledgeIndex | null {
    const mode = process.env.AWESOMESHEET_KB
    if (mode === '0') return null
    const wiki = this.loadWiki()
    return mode === 'all' || mode === '1' ? wiki?.all ?? null : wiki?.mine ?? null
  }

  /** The wiki's answer to a question about functions ("how do I use XLOOKUP?"), or null. */
  describe(request: string): WikiAnswer[] | null {
    if (process.env.AWESOMESHEET_KB === '0') return null
    return answerHelp(this.loadWiki()?.all ?? null, request)?.map(describeEntry) ?? null
  }

  /** Steps the user (or the wiki) wrote down for a request, e.g. "clean my export" (see knowledge/README.md). */
  findPlaybook(request: string): { name: string; steps: string[] } | null {
    const e = process.env.AWESOMESHEET_KB === '0' ? null : findPlaybook(this.loadWiki()?.all ?? null, request)
    return e ? { name: e.name, steps: e.steps.slice(0, 12) } : null
  }

  // ---- generation ----------------------------------------------------------------------------
  generateFormula(req: FormulaRequest): Promise<FormulaResult> {
    const run = (): Promise<FormulaResult> => this.generateNow(req)
    const p = this.queue.then(run, run)
    this.queue = p.catch(() => undefined)
    return p
  }

  private async generateNow(req: FormulaRequest): Promise<FormulaResult> {
    const t0 = Date.now()
    if (this.base.state !== 'ready' || !this.session || !this.grammar) {
      return { ok: false, error: `The AI model is not ready (${this.base.state}).`, ms: 0 }
    }
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), GENERATION_TIMEOUT_MS)
    try {
      this.session.resetChatHistory() // independent requests; the shared prefix stays cached
      const ref = lookup(this.knowledge(), req.request, req.context)
      const userPrompt = buildUserPrompt(req, ref.text)
      if (isTestMode()) this.lastUserPrompt = userPrompt
      const raw = await this.session.prompt(userPrompt, {
        grammar: this.grammar,
        temperature: 0,
        maxTokens: 160,
        signal: abort.signal,
        stopOnAbortSignal: true,
      })
      const extracted = extractFormula(raw)
      const ms = Date.now() - t0
      if (!extracted) return { ok: false, error: 'The model did not return a formula. Try rephrasing.', ms }
      const expanded = expandSampleRanges(extracted, req.context, req.request)
      const sheetNames = [req.context.sheetName, ...(req.context.others ?? []).map((o) => o.name)].filter((n): n is string => !!n)
      const quoted = quoteSheetNames(expanded.formula, sheetNames)
      const note = [expanded.note, quoted.note].filter(Boolean).join('; ') || undefined
      return { ok: true, formula: quoted.formula, note, ms, guide: ref.names }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), ms: Date.now() - t0 }
    } finally {
      clearTimeout(timer)
    }
  }

  // ---- help chat (ADR-0038) --------------------------------------------------------------------
  chat(owner: number, req: ChatRequest, onText: (text: string) => void): Promise<ChatResult> {
    const run = (): Promise<ChatResult> => this.chatNow(owner, req, onText)
    const p = this.queue.then(run, run)
    this.queue = p.catch(() => undefined)
    return p
  }

  cancelChat(owner: number): void {
    if (this.chatAbort?.owner === owner) this.chatAbort.ctl.abort()
  }

  private async chatNow(owner: number, req: ChatRequest, onText: (text: string) => void): Promise<ChatResult> {
    const t0 = Date.now()
    const context = { headers: req.headers, sampleRows: [] }
    const prompt = buildChatPrompt(req, lookup(this.knowledge(), req.question, context).text)
    if (isTestMode()) this.lastUserPrompt = prompt
    const canned = testChatReply()
    if (canned !== undefined) {
      onText(plainAnswer(canned.slice(0, Math.ceil(canned.length / 2))))
      return { ok: true, text: plainAnswer(canned), ms: Date.now() - t0 }
    }
    if (this.base.state !== 'ready' || !this.session) {
      return { ok: false, error: this.base.state === 'loading' ? 'The model is still loading. Ask again in a moment.' : 'Chat uses the Calculation agent\u2019s model, which is not downloaded yet (see above).', ms: 0 }
    }
    const ctl = new AbortController()
    this.chatAbort = { owner, ctl }
    const timer = setTimeout(() => ctl.abort(), CHAT_TIMEOUT_MS)
    let text = ''
    try {
      this.session.setChatHistory([
        { type: 'system', text: CHAT_SYSTEM_PROMPT },
        ...req.history.flatMap((t) => [{ type: 'user' as const, text: t.q }, { type: 'model' as const, response: [t.a] }]),
      ])
      const raw = await this.session.prompt(prompt, {
        temperature: 0.2,
        maxTokens: 400,
        signal: ctl.signal,
        stopOnAbortSignal: true,
        onTextChunk: (chunk) => { text += chunk; onText(plainAnswer(text)) },
      })
      return { ok: true, text: plainAnswer(raw), canceled: ctl.signal.aborted, ms: Date.now() - t0 }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e), canceled: ctl.signal.aborted, ms: Date.now() - t0 }
    } finally {
      clearTimeout(timer)
      this.chatAbort = null
    }
  }

  // ---- work plans (ADR-0025) ------------------------------------------------------------------
  private setPlannerPhase(phase: PlannerStatus['phase']): void {
    if (this.plannerPhase === phase) return
    this.plannerPhase = phase
    this.publish()
  }

  /** Writes a draft plan with the planner model. One at a time; cancelPlan() stops it. */
  async generatePlan(req: PlanRequest, onProgress: (p: PlanProgress) => void): Promise<PlanResult> {
    const t0 = Date.now()
    const failed = (error: string, canceled?: boolean): PlanResult => ({ ok: false, error, canceled, ms: Date.now() - t0 })
    if (this.planAbort) return failed('A plan is already being drafted.')
    const abort = new AbortController()
    this.planAbort = abort
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; abort.abort() }, PLAN_TIMEOUT_MS)
    const stopped = (): PlanResult => failed(timedOut ? 'Drafting took more than 8 minutes, so it was stopped.' : 'Stopped.', !timedOut)
    this.keepPlanner()
    let setAside = false // the assistant's model made way for the planner
    try {
      const canned = testPlanReply()
      if (canned !== undefined) {
        const text = await this.replayDraft(canned, onProgress, abort.signal)
        return abort.signal.aborted ? stopped() : { ok: true, text, ms: Date.now() - t0 }
      }
      const entry = this.plannerEntry()
      if (!entry) return failed('This version has no Planner.')
      const file = findFile(entry)
      if (!file) return failed('The Planner is not downloaded yet.')
      if (plannerFit(this.totalRamMB, this.cpuThreads) === 'no') return failed(plannerFitNote(this.totalRamMB, this.cpuThreads))
      if (this.plannerLoadedId !== entry.id) {
        const needMB = entry.ramMB * 0.75
        let freeMB = os.freemem() / 1048576
        if (freeMB < needMB && this.model) {
          // not enough room for both models (usual on a 16 GB PC): the assistant's model comes back after the draft
          this.publish({ ...this.base, state: 'loading', detail: 'The Calculation agent is set aside while the Planner works.' })
          await this.unload()
          setAside = true
          freeMB = os.freemem() / 1048576
        }
        if (freeMB < needMB) {
          return failed(`Not enough free memory. The planner needs about ${(entry.ramMB / 1000).toFixed(0)} GB and ${(freeMB / 1024).toFixed(1)} GB is free. Close other programs and try again.`)
        }
      }
      await this.loadPlanner(entry, file, abort.signal)
      if (abort.signal.aborted) return stopped()
      this.setPlannerPhase('drafting')
      const grammar = await this.llama!.createGrammar({ grammar: planGrammar(req.people) })
      this.plannerSession!.resetChatHistory() // the fixed system prompt stays cached between drafts
      let text = ''
      let sent = 0
      const raw = await this.plannerSession!.prompt(buildPlanPrompt(req), {
        grammar,
        temperature: 0.5,
        topP: 0.9,
        maxTokens: planMaxTokens(req),
        signal: abort.signal,
        stopOnAbortSignal: true,
        onTextChunk: (chunk) => {
          text += chunk
          if (chunk.includes('\n') || Date.now() - sent >= 250) { sent = Date.now(); onProgress(progressOf(text)) }
        },
      })
      if (abort.signal.aborted) return stopped()
      onProgress(progressOf(raw))
      return { ok: true, text: tidyReply(raw, req.revise?.plan), ms: Date.now() - t0 }
    } catch (e) {
      if (abort.signal.aborted) return stopped()
      await this.unloadPlanner()
      return failed(`Could not draft the plan: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      clearTimeout(timer)
      this.planAbort = null
      this.setPlannerPhase('idle')
      if (setAside) {
        await this.unloadPlanner()
        void this.start() // bring the assistant back
      } else {
        this.keepPlanner(true)
      }
    }
  }

  cancelPlan(): void {
    this.planAbort?.abort()
  }

  private async loadPlanner(entry: ModelEntry, file: string, signal: AbortSignal): Promise<void> {
    if (this.plannerSession && this.plannerLoadedId === entry.id) return
    await this.unloadPlanner()
    this.setPlannerPhase('loading')
    const { getLlama, LlamaChatSession, resolveChatWrapper } = await import('node-llama-cpp')
    this.llama ??= await getLlama({ gpu: false, maxThreads: llamaThreads() })
    const model = await this.llama.loadModel({ modelPath: file, loadSignal: signal })
    this.plannerModel = model
    this.plannerContext = await model.createContext({ contextSize: 4096 })
    const chatWrapper = resolveChatWrapper(model, {
      customWrapperSettings: { jinjaTemplate: { reasoning: false }, gemma4: { reasoning: false } },
    })
    this.plannerSession = new LlamaChatSession({ contextSequence: this.plannerContext.getSequence(), systemPrompt: PLAN_SYSTEM_PROMPT, chatWrapper })
    this.plannerLoadedId = entry.id
  }

  private async unloadPlanner(): Promise<void> {
    this.keepPlanner()
    const context = this.plannerContext
    const model = this.plannerModel
    this.plannerSession = null
    this.plannerContext = null
    this.plannerModel = null
    this.plannerLoadedId = null
    try {
      await context?.dispose()
      await model?.dispose()
    } catch {
      /* already gone */
    }
  }

  /** Cancels the idle timer; with `restart`, starts it again (the model is let go after PLANNER_IDLE_MS). */
  private keepPlanner(restart = false): void {
    if (this.plannerIdle) clearTimeout(this.plannerIdle)
    this.plannerIdle = null
    if (restart && this.plannerModel) {
      this.plannerIdle = setTimeout(() => { if (!this.planAbort) void this.unloadPlanner() }, PLANNER_IDLE_MS)
      this.plannerIdle.unref?.()
    }
  }

  /** Debug mode: plays a canned draft line by line, the way the model streams it. */
  private async replayDraft(reply: string, onProgress: (p: PlanProgress) => void, signal: AbortSignal): Promise<string> {
    this.setPlannerPhase('drafting')
    const pause = Number(process.env.AWESOMESHEET_TEST_PLAN_DELAY) || 20
    let text = ''
    for (const line of reply.split('\n')) {
      if (signal.aborted) break
      text += `${line}\n`
      onProgress(progressOf(text))
      await new Promise((r) => setTimeout(r, pause))
    }
    return text
  }

  async dispose(): Promise<void> {
    this.dlCtl?.abort()
    this.planAbort?.abort()
    await this.unloadPlanner()
    await this.unload()
    try {
      await this.llama?.dispose()
    } catch {
      /* shutting down */
    }
  }
}
