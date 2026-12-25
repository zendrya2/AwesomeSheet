// Assistant sidebar, three helpers (ADR-0028, ADR-0038):
//   Calculation agent: request -> (model) formula -> preview in the target cell (or down a column) -> Keep / Undo.
//   Planner: goal -> (model) task list shown in the chat -> the sheet is only written when the user says so.
//   Chat: question -> words only; it never changes the sheet.
// The models never compute values or dates; the sheet engine does (ADR-0005). One automatic retry on engine errors.
import type { AiStatus, ChatResult, DownloadState, FormulaRequest, PlanResult } from '../shared/api'
import { asksForEveryRow, parseIntent, type Intent } from '../shared/intent.ts'
import { columnLetter } from '../shared/prompt.ts'
import { describeDate, formatPlan, parsePlan, schedulePlan, titleFromGoal, type ParsedPlan } from '../shared/plan.ts'
import { PLAN_LIMITS_REQUEST, splitPeople } from '../shared/planPrompt.ts'
import { columnTarget, fillColumn, restoreColumn, snapshotColumn } from './assist'
import { intentLabel, type DataTools } from './dataTools'
import { completeLines, defaultStart, writePlan } from './plan'
import { loadSample } from './sample'
import { isProtected, protectedNote } from './protection'
import { activeCellAddress, activeSheet, applyFormula, hasContent, isCellEdit, readContext, restoreCell, snapshotCell, type UniverAPI } from './sheet'

/** A formula shown on the sheet that the user has not kept yet. */
interface Pending {
  card: Card
  restore: () => void
}

interface Card {
  el: HTMLElement
  setStatus(text: string, kind?: 'busy' | 'ok' | 'err' | 'muted'): void
  setResult(formula: string, display: string): void
  setBody(body: HTMLElement | null): void
  setActions(actions: { label: string; primary?: boolean; run: () => void }[]): void
}

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** Greetings and "what can you do" get a fixed, true answer: no model needed. */
const CAPABILITIES = `I can:
\u2022 write a formula: "total units sold in the North region"
\u2022 fill a column: "price times units for each row"
\u2022 fill down, add a total row, explain a formula, summarise a table
\u2022 find and fix problems in a sheet: "check my data"
\u2022 tidy data: split a column, remove duplicates, sort, trim spaces
\u2022 make a chart or a summary table: "make a bar chart of units by region"
\u2022 highlight cells by a rule: "highlight units over 100"
\u2022 print or save as PDF: "save as pdf"
\u2022 draft a work plan (Planner), and answer questions (Chat).`
const asksWhatICan = (text: string): boolean =>
  /^(?:(?:hi|hello|hey|good (?:morning|afternoon|evening))(?: there)?|help(?: me)?|what can (?:you|i ask you to) do(?: (?:for me|here))?|what can i ask(?: you)?|how do you work|who are you)[\s?!.]*$/i.test(text.trim())

type Mode = 'calc' | 'plan' | 'chat'
const MODES: Record<Mode, { name: string; help: string; placeholder: string; send: string }> = {
  calc: { name: 'Calculation agent', help: 'Writes formulas and tidies the sheet', placeholder: 'e.g. total units sold in the North region, or: split column A by comma', send: 'Send' },
  plan: { name: 'Planner', help: 'Turns a goal into a dated work plan', placeholder: 'What do you want to get done? e.g. Move our office in March with 5 people', send: 'Draft plan' },
  chat: { name: 'Chat', help: 'Answers questions; it changes nothing', placeholder: 'Ask about spreadsheets or this app, e.g. how do I freeze the top row?', send: 'Ask' },
}

/** The drafted tasks as a short list, for a card in the chat. */
function planList(plan: ParsedPlan): HTMLElement {
  const box = h('div', 'as-plan')
  if (plan.title) box.append(h('div', 'as-plan-title', plan.title))
  let phase = ''
  for (const t of plan.tasks) {
    if (t.phase !== phase) { phase = t.phase; box.append(h('div', 'as-plan-phase', phase)) }
    const row = h('div', 'as-plan-task')
    row.title = t.after.length ? `Waits for ${t.after.join(', ')}` : 'Can start right away'
    row.append(h('span', 'as-plan-n', `${t.id}`), h('span', 'as-plan-name', t.owner ? `${t.name} \u00b7 ${t.owner}` : t.name), h('span', 'as-plan-days', t.days === 0 ? '\u25c6' : `${t.days} d`))
    box.append(row)
  }
  return box
}

export interface AssistantController {
  /** Forget the conversation and any unresolved preview (called when the document is replaced). */
  reset(): void
}

export function mountAssistant(api: UniverAPI, root: HTMLElement, tools: DataTools): AssistantController {
  const ai = window.awesomesheet.ai

  root.innerHTML = ''
  const header = h('div', 'as-header')
  header.append(h('span', 'as-title', 'Assistant'))
  const badge = h('span', 'as-badge')
  header.append(badge)
  const detail = h('div', 'as-detail')
  const feed = h('div', 'as-feed')
  const empty = h('div', 'as-empty')
  empty.append(h('p', '', 'Describe what you want in plain English and the Calculation agent writes the formula. It never calculates the numbers itself; the spreadsheet does, and you can undo.'))
  empty.append(h('p', '', 'It can also tidy the sheet without the AI model, for example: "split column A by comma", "remove duplicates", "sort by price descending", "trim spaces" or "freeze the top row". It can draw and summarise too: "make a bar chart of units by region", "summarize units by region", "summarise this table", "explain this formula". For a work plan, choose Planner below.'))
  const sampleLink = h('button', 'as-link', 'Load sample sales data')
  empty.append(sampleLink)
  const emptyPlan = h('div', 'as-empty as-empty-plan')
  emptyPlan.append(h('p', '', 'Tell the Planner what you want to get done. It drafts the tasks, how long each takes and what has to wait for what; then ask for changes under the draft.'))
  emptyPlan.append(h('p', '', 'Nothing goes on your sheet until you say so. The dates are worked out by the spreadsheet, not by the Planner.'))
  const emptyChat = h('div', 'as-empty as-empty-chat')
  emptyChat.append(h('p', '', 'Ask anything about spreadsheets or this app. The answer is written by the model on this computer; it cannot see your values and changes nothing.'))
  feed.append(empty, emptyPlan, emptyChat)

  const form = h('form', 'as-form')
  const modes = h('div', 'as-modes')
  modes.setAttribute('role', 'group')
  modes.setAttribute('aria-label', 'Who should help')
  const modeButtons = (Object.keys(MODES) as Mode[]).map((m) => {
    const b = h('button', 'as-mode', MODES[m].name)
    b.type = 'button'
    b.dataset.mode = m
    b.title = MODES[m].help
    b.addEventListener('click', () => { setMode(m); input.focus() })
    modes.append(b)
    return b
  })
  const chip = h('div', 'as-chip')
  const input = h('textarea', 'as-input')
  input.rows = 2
  const send = h('button', 'as-send', 'Send')
  send.type = 'submit'
  // people must be able to report what the model wrote (Microsoft Store policy 11.16, ADR-0052)
  const report = h('button', 'as-link as-report', 'Report a bad answer')
  report.type = 'button'
  report.title = 'Opens the project’s issue page on GitHub in your browser'
  report.addEventListener('click', () => { window.open('https://github.com/zendrya2/AwesomeSheet/issues/new') })
  form.append(modes, chip, input, send, report)
  root.append(header, detail, feed, form)

  let status: AiStatus = { state: 'loading', detail: 'Starting…', options: [], totalRamMB: 0 }
  let busy = false
  let pending: Pending | null = null
  let mode: Mode = 'calc'
  let drafting = false // a plan is being written in the chat
  let chatting = false
  let history: { q: string; a: string }[] = []

  // ---- status ---------------------------------------------------------------------------------
  const gb = (bytes: number): string => (bytes / 1e9).toFixed(1)
  let showModels = false

  function renderDownload(dl: DownloadState): HTMLElement {
    const box = h('div', 'as-dl')
    const pct = dl.total > 0 ? Math.min(100, Math.floor((dl.received / dl.total) * 100)) : 0
    if (dl.phase === 'failed') {
      box.append(h('div', 'as-dl-err', `Download of ${dl.label} failed: ${dl.error ?? 'unknown error'}`))
      return box
    }
    box.append(h('div', 'as-dl-text', dl.phase === 'verifying'
      ? `Verifying ${dl.label}… (checking the file is complete and unmodified)`
      : `Downloading ${dl.label}… ${gb(dl.received)} of ${gb(dl.total)} GB (${pct}%)`))
    const bar = h('div', 'as-bar')
    const fill = h('div', 'as-bar-fill')
    fill.style.width = `${dl.phase === 'verifying' ? 100 : pct}%`
    bar.append(fill)
    box.append(bar)
    if (dl.phase === 'downloading') {
      const cancel = h('button', 'as-btn', 'Cancel')
      cancel.type = 'button'
      cancel.addEventListener('click', () => { void ai.cancelDownload() })
      box.append(cancel)
    }
    return box
  }

  function renderModels(intro: boolean, only?: 'planner'): HTMLElement {
    const box = h('div', 'as-models')
    if (intro) {
      box.append(h('p', 'as-intro', 'Download the Calculation agent once to ask for formulas in plain English. It runs on this computer, so your spreadsheets never leave it. The Planner is optional, for work plans. Downloads come from huggingface.co.'))
      const ramGB = (status.totalRamMB / 1024).toFixed(1)
      box.append(h('p', 'as-ram', `This PC has about ${ramGB} GB of memory.${status.totalRamMB < 6000 ? ' That is on the low side: the assistant will take longer to load and to answer, but it will still work. Close other programs while you use it.' : ''}`))
    }
    const busy = !!status.download && status.download.phase !== 'failed'
    for (const o of status.options.filter((x) => !only || x.tier === only)) {
      const row = h('div', 'as-model')
      const top = h('div', 'as-model-top')
      top.append(h('span', 'as-model-name', o.label))
      if (o.recommended) top.append(h('span', 'as-tag as-tag-rec', o.tier === 'planner' ? 'Good fit for this PC' : 'Recommended for this PC'))
      if (o.active) top.append(h('span', 'as-tag as-tag-on', 'In use'))
      else if (o.installed) top.append(h('span', 'as-tag', 'Installed'))
      row.append(top)
      const about = o.tier === 'standard' ? 'Writes formulas from what you ask. Best quality.'
        : o.tier === 'light' ? 'Smaller and faster, but gets many answers wrong (not recommended).'
          : o.fit === 'no' ? 'Optional: makes work plans. Needs a PC with 16 GB of memory or more.'
            : o.fit === 'slow' ? 'Optional: makes work plans. Slow on this PC; 32 GB is the comfortable size.'
              : 'Optional: makes work plans.'
      row.append(h('div', 'as-model-about', about))
      row.append(h('div', 'as-model-sub', `${o.modelName} · ${gb(o.bytes)} GB download · needs about ${(o.ramMB / 1000).toFixed(1)} GB of memory${o.tier === 'planner' ? ' while drafting' : ''}`))
      const actions = h('div', 'as-actions')
      const add = (label: string, run: () => void, primary = false, disabled = false): void => {
        const b = h('button', primary ? 'as-btn as-primary' : 'as-btn', label)
        b.type = 'button'
        b.disabled = disabled
        b.addEventListener('click', run)
        actions.append(b)
      }
      if (!o.installed) {
        const pct = o.partialBytes > 0 ? Math.floor((o.partialBytes / o.bytes) * 100) : 0
        const thisOne = busy && status.download?.id === o.id
        add(thisOne ? 'Downloading…' : o.partialBytes > 0 ? `Resume download (${pct}% done)` : `Download (${gb(o.bytes)} GB)`, () => { void ai.downloadModel(o.id) }, o.recommended && o.tier !== 'planner', busy || o.fit === 'no')
      } else {
        if (!o.active && o.tier !== 'planner') add('Use this model', () => { void ai.useModel(o.id) }, false, busy)
        add('Delete', () => { void ai.deleteModel(o.id) }, false, busy)
      }
      row.append(actions)
      box.append(row)
    }
    return box
  }

  function manageModels(): void {
    const toggle = h('button', 'as-link', showModels ? 'Hide models' : 'Manage models…')
    toggle.type = 'button'
    toggle.addEventListener('click', () => { showModels = !showModels; renderStatus() })
    detail.append(toggle)
    if (showModels || status.download) detail.append(renderModels(false))
  }

  function renderCalculationStatus(): void {
    badge.className = `as-badge as-${status.state}`
    const names = { missing: 'No model', loading: 'Loading model…', ready: `Ready · ${status.model ?? ''}`, error: 'Model error' }
    badge.textContent = names[status.state]
    if (status.state === 'missing') {
      detail.append(renderModels(true))
    } else if (status.state === 'error') {
      detail.append(h('div', 'as-dl-err', status.detail ?? ''))
      detail.append(renderModels(false))
    } else if (status.state === 'loading') {
      detail.append(h('div', '', status.detail && status.detail !== 'Loading model…' ? status.detail : 'The model loads in the background. This takes a few seconds.'))
    } else {
      manageModels()
    }
  }

  function renderPlannerStatus(): void {
    const p = status.planner
    const [kind, name] = !p || p.fit === 'no' ? ['missing', 'Planner unavailable']
      : !p.installed ? ['missing', 'Planner not downloaded']
        : p.phase === 'loading' ? ['loading', 'Loading Planner…']
          : p.phase === 'drafting' ? ['loading', 'Planning…'] : ['ready', `Ready · ${p.label}`]
    badge.className = `as-badge as-${kind}`
    badge.textContent = name
    if (!p) detail.append(h('div', '', 'This version has no Planner.'))
    else if (p.fit === 'no') detail.append(h('div', '', p.fitNote))
    else if (!p.installed) detail.append(renderModels(false, 'planner'))
    else manageModels()
  }

  function renderStatus(): void {
    detail.replaceChildren()
    if (status.download) detail.append(renderDownload(status.download))
    if (mode === 'plan') renderPlannerStatus()
    else renderCalculationStatus()
    refreshControls()
  }

  function setMode(next: Mode): void {
    mode = next
    renderStatus()
  }

  function refreshControls(): void {
    const sheet = activeSheet(api)
    const multi = (api.getActiveWorkbook()?.getSheets().length ?? 1) > 1
    for (const b of modeButtons) {
      b.setAttribute('aria-pressed', String(b.dataset.mode === mode))
      b.disabled = busy
    }
    chip.textContent = mode === 'plan' ? 'A plan goes on a new sheet, when you say so'
      : mode === 'chat' ? 'Answers only: the sheet is not changed'
      : sheet ? `Result goes in: ${multi ? `${sheet.getSheetName()}!` : ''}${activeCellAddress(sheet)}` : ''
    input.placeholder = MODES[mode].placeholder
    const talked = feed.querySelector('.as-card') !== null
    empty.style.display = mode !== 'calc' || talked || (sheet && hasContent(sheet)) ? 'none' : 'block'
    emptyPlan.style.display = mode === 'plan' && !talked ? 'block' : 'none'
    emptyChat.style.display = mode === 'chat' && !talked ? 'block' : 'none'
    // operations such as splitting or sorting need no model, so the box works while the model is missing or loading
    input.disabled = busy
    send.disabled = busy
    send.textContent = busy ? 'Working…' : MODES[mode].send
  }

  // ---- cards ----------------------------------------------------------------------------------
  function addCard(request: string, target: string): Card {
    const el = h('div', 'as-card')
    el.append(h('div', 'as-req', request), h('div', 'as-meta', `→ ${target}`))
    const statusEl = h('div', 'as-status')
    const resultEl = h('div', 'as-result')
    const actionsEl = h('div', 'as-actions')
    el.append(statusEl, resultEl, actionsEl)
    empty.style.display = 'none'
    emptyPlan.style.display = 'none'
    emptyChat.style.display = 'none'
    feed.prepend(el)
    return {
      el,
      setStatus(text, kind = 'muted') {
        statusEl.textContent = text
        statusEl.className = `as-status as-s-${kind}`
      },
      setResult(formula, display) {
        resultEl.replaceChildren()
        const code = h('code', 'as-formula', formula)
        resultEl.append(code)
        if (display !== '') resultEl.append(h('div', 'as-value', `= ${display}`))
      },
      setBody(body) {
        if (body) resultEl.replaceChildren(body)
        else resultEl.replaceChildren()
      },
      setActions(actions) {
        actionsEl.replaceChildren()
        for (const a of actions) {
          const b = h('button', a.primary ? 'as-btn as-primary' : 'as-btn', a.label)
          b.type = 'button'
          b.addEventListener('click', a.run)
          actionsEl.append(b)
        }
      },
    }
  }

  // ---- preview handling -----------------------------------------------------------------------
  function undoPending(note: string): void {
    if (!pending) return
    pending.restore()
    pending.card.setActions([])
    pending.card.setStatus(note, 'muted')
    pending = null
  }

  // ---- operations (no model needed) ------------------------------------------------------------
  const CommandExecuted = 'CommandExecuted'
  /** An Undo button that only undoes what this card did: once the user edits something else it steps aside for Ctrl+Z. */
  function attachUndo(card: Card, message: string, steps: number, afterUndo?: () => void): void {
    let changedSince = false
    let listener: { dispose(): void } | undefined
    const watch = setTimeout(() => {
      listener = api.addEvent(api.Event[CommandExecuted], (e) => {
        if (isCellEdit(e)) changedSince = true
      }) as { dispose(): void }
    }, 800)
    card.setActions([{
      label: 'Undo',
      run: () => {
        clearTimeout(watch)
        listener?.dispose()
        card.setActions([])
        if (changedSince) {
          card.setStatus(`${message}\nYou have changed the sheet since, so use Ctrl+Z to step back.`, 'muted')
          return
        }
        void (async () => {
          for (let i = 0; i < steps; i++) await api.undo()
          card.setStatus('Undone', 'muted')
          afterUndo?.()
        })()
      },
    }])
  }

  function runOperation(request: string, intent: Intent): void {
    const card = addCard(request, intentLabel(intent))
    const outcome = tools.run(intent)
    card.setStatus(outcome.message, outcome.ok ? 'ok' : 'err')
    if (outcome.ok && outcome.undoSteps > 0) attachUndo(card, outcome.message, outcome.undoSteps)
    if (intent.kind === 'overview' && outcome.ok) card.setActions([{ label: 'Make a summary table', run: () => tools.summary() }])
    if (outcome.lookUp) void addGuide(card, outcome.message, outcome.lookUp)
    input.value = ''
  }

  /** An explanation names a function it cannot put into words: the function guide usually can. */
  async function addGuide(card: Card, message: string, names: string[]): Promise<void> {
    const found: string[] = []
    for (const name of names) {
      const entry = (await ai.describe(`explain ${name}`).catch(() => null))?.[0]
      if (entry) found.push(`${entry.title}: ${entry.lines.find((l) => l.startsWith('Use it when')) ?? entry.lines[0] ?? ''}`)
    }
    if (found.length) card.setStatus(`${message}\n\n${found.join('\n')}`, 'ok')
  }

  // ---- Chat (words only) ------------------------------------------------------------------------
  async function chat(question: string): Promise<void> {
    busy = true
    const card = addCard(question, 'Chat')
    input.value = ''
    refreshControls()
    try {
      if (asksWhatICan(question)) { card.setStatus(CAPABILITIES, 'ok'); return }
      const guide = await ai.describe(question).catch(() => null)
      if (guide) { card.setStatus(guide.map((a) => `${a.title}\n${a.lines.join('\n')}`).join('\n\n'), 'ok'); return }
      const t0 = Date.now()
      const seconds = (): number => Math.round((Date.now() - t0) / 1000)
      const answer = (text: string): HTMLElement => h('div', 'as-answer', text)
      let got = false
      chatting = true
      card.setStatus('Thinking\u2026', 'busy')
      card.setActions([{ label: 'Stop', run: () => { void ai.cancelChat() } }])
      const tick = setInterval(() => { if (!got) card.setStatus(`Thinking (${seconds()} s)\u2026`, 'busy') }, 500)
      const stop = ai.onChatProgress((text) => {
        got = true
        card.setStatus(`Writing (${seconds()} s)`, 'busy')
        card.setBody(answer(text))
      })
      let res: ChatResult
      try {
        const sheet = activeSheet(api)
        const headers = (sheet ? readContext(sheet)?.headers : undefined) ?? []
        res = await ai.chat({ question: question.slice(0, 1000), headers: headers.map((h) => h.slice(0, 200)), history })
      } finally {
        stop()
        clearInterval(tick)
        card.setActions([])
        chatting = false
      }
      if (!res.ok || !res.text) {
        card.setBody(null)
        card.setStatus(res.canceled ? 'Stopped.' : res.error ?? 'No answer was written. Ask again in other words.', res.canceled ? 'muted' : 'err')
        return
      }
      card.setBody(answer(res.text))
      card.setStatus(`${res.canceled ? 'Stopped early. ' : ''}Written by the model on this computer in ${seconds()} s. It can be wrong, so check what matters.`, 'muted')
      history = [...history, { q: question.slice(0, 1000), a: res.text.slice(0, 4000) }].slice(-3)
    } catch (e) {
      card.setStatus(`Something went wrong: ${e instanceof Error ? e.message : String(e)}`, 'err')
      card.setActions([])
    } finally {
      busy = false
      refreshControls()
    }
  }

  // ---- a formula for every row (ADR-0038) ---------------------------------------------------------
  async function fillEveryRow(request: string, header?: string): Promise<void> {
    undoPending('Undone (replaced by a new request)')
    const sheet = activeSheet(api)
    const context = sheet ? readContext(sheet, api) : null
    const target = columnTarget(api, request, header)
    const card = addCard(request, 'error' in target ? 'Every row' : `${columnLetter(target.col)}${target.firstRow + 1}:${columnLetter(target.col)}${target.lastRow + 1}`)
    try {
      const refused = protectedNote(sheet)
      if ('error' in target || !context || refused) {
        card.setStatus(refused ?? ('error' in target ? target.error : 'The sheet is empty.'), 'err')
        return
      }
      const cell = `${columnLetter(target.col)}${target.firstRow + 1}`
      const rows = target.lastRow - target.firstRow + 1
      const snapshot = snapshotColumn(target)
      const restore = (): void => restoreColumn(target, snapshot)
      card.setStatus('Thinking\u2026', 'busy')
      const write = (retry?: FormulaRequest['retry']): ReturnType<typeof ai.generateFormula> => ai.generateFormula({ context, target: cell, request, fill: true, ...(retry ? { retry } : {}) })
      let res = await write()
      if (!res.ok || !res.formula) {
        card.setStatus(res.error ?? 'No formula was produced.', 'err')
        return
      }
      let ms = res.ms
      let filled = await fillColumn(api, target, res.formula)
      if (filled.error) {
        card.setStatus(`That formula returned ${filled.error}. Trying once more\u2026`, 'busy')
        restore()
        const retry = await write({ formula: res.formula, error: filled.error })
        ms += retry.ms
        if (retry.ok && retry.formula) {
          res = retry
          filled = await fillColumn(api, target, retry.formula)
        }
      }
      if (filled.error) {
        restore()
        card.setResult(filled.formula, '')
        card.setStatus(`Couldn't get a working formula (${filled.error}). Your sheet was not changed. Try rephrasing.`, 'err')
        return
      }
      card.setResult(filled.formula, filled.display)
      const notes = [`Preview: "${target.name}" filled for ${rows} ${rows === 1 ? 'row' : 'rows'} \u00b7 ${(ms / 1000).toFixed(1)} s`]
      if (filled.errors) notes.push(`${filled.errors} ${filled.errors === 1 ? 'row shows' : 'rows show'} an error, often from empty cells`)
      if (filled.same) notes.push('every row shows the same result, so check that this is what you meant')
      card.setStatus(notes.join(' \u00b7 '), 'ok')
      pending = { card, restore }
      card.setActions([
        {
          label: 'Keep', primary: true,
          run: () => {
            if (pending?.card !== card) return
            card.setActions([])
            card.setStatus(`Kept "${target.name}" (Ctrl+Z also undoes it)`, 'ok')
            pending = null
          },
        },
        { label: 'Undo', run: () => { if (pending?.card === card) undoPending('Undone') } },
      ])
      input.value = ''
    } catch (e) {
      card.setStatus(`Something went wrong: ${e instanceof Error ? e.message : String(e)}`, 'err')
    } finally {
      busy = false
      refreshControls()
    }
  }

  /**
   * Steps written in the function wiki (usually the user's own notes): "clean my export: trim spaces; convert text to
   * numbers; delete empty rows". They are the same plain-English operations as above, and nothing runs unless every
   * step is understood; it stops at the first step that fails or needs a decision.
   */
  function runPlaybook(request: string, playbook: { name: string; steps: string[] }, headers: string[]): void {
    const card = addCard(request, `Playbook: ${playbook.name}`)
    input.value = ''
    const intents = playbook.steps.map((step) => parseIntent(step, headers))
    const bad = intents.findIndex((i) => i === null)
    if (bad >= 0) {
      card.setStatus(`Step ${bad + 1} ("${playbook.steps[bad]}") is not something I know how to do, so I did not run any of the steps.`, 'err')
      return
    }
    const lines: string[] = []
    let undo = 0
    let ok = true
    for (let i = 0; i < intents.length; i++) {
      const out = tools.run(intents[i] as Intent)
      lines.push(`${i + 1}. ${playbook.steps[i]}: ${out.message}`)
      undo += out.undoSteps
      if (!out.ok || out.dialog) { ok = false; lines.push(`Stopped at step ${i + 1}.`); break }
    }
    card.setStatus(lines.join('\n'), ok ? 'ok' : 'err')
    if (undo > 0) attachUndo(card, lines.join('\n'), undo)
  }

  function needsModel(): string {
    const why = status.state === 'loading' ? 'The Calculation agent is still loading.' : status.state === 'missing' ? 'The Calculation agent has not been downloaded yet (see above).' : 'The Calculation agent is not available.'
    return `${why} Formulas need it. These work without it: split column A by comma, remove duplicates, sort by a column, trim spaces, change capitals, convert text to numbers, delete empty rows, freeze the top row, make a bar chart of units by region, summarize units by region, plan a product launch.`
  }

  // ---- work plans -------------------------------------------------------------------------------
  const canDraft = (): boolean => !!status.planner?.installed && status.planner.fit !== 'no'

  /** A finished (or stopped) draft: the list, what it adds up to, and the choice of what to do with it. */
  function offerPlan(card: Card, plan: ParsedPlan, goal: string, how: string): void {
    const start = defaultStart()
    const schedule = schedulePlan(plan.tasks, start)
    const count = `${plan.tasks.length} ${plan.tasks.length === 1 ? 'task' : 'tasks'}, ${schedule.workingDays} working ${schedule.workingDays === 1 ? 'day' : 'days'}`
    card.setBody(planList(plan))
    card.setStatus(`${how} ${count}. Starting ${describeDate(start)}, it finishes ${describeDate(schedule.finish)}; "Edit first" changes the start. The days and their order are estimates, so check them.`, 'ok')
    const offer = (): void => card.setActions([
      {
        label: 'Put on a new sheet', primary: true,
        run: () => {
          const outcome = writePlan(api, plan, { title: plan.title || titleFromGoal(goal), start })
          card.setStatus(outcome.message, outcome.ok ? 'ok' : 'err')
          if (outcome.ok) attachUndo(card, outcome.message, outcome.undoSteps, offer)
        },
      },
      { label: 'Edit first', run: () => tools.plan({ goal, tasks: formatPlan(plan) }) },
    ])
    offer()
    addReviseBox(card, plan, goal)
  }

  /** Under a draft: ask for a change, and the Planner writes a new draft from this one (the old card stays). */
  function addReviseBox(card: Card, plan: ParsedPlan, goal: string): void {
    const form = h('form', 'as-revise')
    const box = h('input', 'as-revise-input')
    box.type = 'text'
    box.maxLength = PLAN_LIMITS_REQUEST.maxChange
    box.placeholder = 'What should change?'
    box.setAttribute('aria-label', 'What should change in this plan?')
    const go = h('button', 'as-btn', 'Revise')
    go.type = 'submit'
    form.append(box, go)
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      const change = box.value.trim()
      if (!change || busy) return
      box.value = ''
      void draftPlan(change, goal, plan)
    })
    card.el.append(form)
  }

  /** The Planner in the chat: drafts into a card; the sheet is not touched. With `from`, the request is a change to that draft. */
  async function draftPlan(request: string, goal: string, from?: ParsedPlan): Promise<void> {
    undoPending('Undone (replaced by a new request)')
    const card = addCard(request, 'Planner')
    card.el.classList.add('as-card-plan')
    input.value = ''
    const p = status.planner
    try {
      if (!p || p.fit === 'no' || !p.installed) {
        card.setStatus(!p ? 'This version has no Planner.' : p.fit === 'no' ? p.fitNote : 'The Planner is not downloaded yet. Use the Download button above, or type the tasks yourself.', 'err')
        card.setActions([{ label: 'Type the tasks myself', run: () => tools.plan({ goal }) }])
        return
      }
      if (!from && goal.length < PLAN_LIMITS_REQUEST.minGoal) {
        card.setStatus('Say what the plan is for in a sentence, for example "Move our office in March".', 'err')
        return
      }
      busy = true
      drafting = true
      refreshControls()
      const t0 = Date.now()
      const seconds = (): number => Math.round((Date.now() - t0) / 1000)
      let text = ''
      card.setStatus('Starting the Planner…', 'busy')
      card.setActions([{ label: 'Stop', run: () => { void ai.cancelPlan() } }])
      const tick = setInterval(() => {
        if (!text) card.setStatus(status.planner?.phase === 'loading' ? `Loading the Planner (${seconds()} s)…` : `Thinking (${seconds()} s)…`, 'busy')
      }, 500)
      const stopListening = ai.onPlanProgress((progress) => {
        text = progress.text
        const count = progress.tasks === 0 ? '' : `: ${progress.tasks} ${progress.tasks === 1 ? 'task' : 'tasks'} so far`
        card.setStatus(`Writing the plan${count} (${seconds()} s)`, 'busy')
        card.setBody(planList(parsePlan(completeLines(text))))
      })
      let result: PlanResult
      try {
        const owners = from ? splitPeople(from.tasks.map((t) => t.owner).filter(Boolean).join(', ')) : []
        result = await ai.generatePlan({
          goal: goal.slice(0, PLAN_LIMITS_REQUEST.maxGoal), detail: 'normal', people: owners,
          ...(from ? { revise: { plan: formatPlan(from), change: request.slice(0, PLAN_LIMITS_REQUEST.maxChange) } } : {}),
        })
      } catch (e) {
        result = { ok: false, error: e instanceof Error ? e.message : String(e), ms: 0 }
      } finally {
        stopListening()
        clearInterval(tick)
      }
      // half a revision would lose the rest of the plan, so a stopped one is dropped
      const plan = parsePlan(result.ok ? result.text ?? '' : result.canceled && !from ? completeLines(text) : '')
      if (plan.tasks.length === 0) {
        card.setBody(null)
        if (from) {
          card.setStatus(result.canceled ? 'Stopped. The draft before this change is unchanged.' : result.error ?? 'The Planner did not write a changed plan. The draft before is unchanged.', 'err')
          card.setActions([])
          return
        }
        card.setStatus(result.canceled ? 'Stopped before any task was written.' : result.error ?? 'The Planner did not write any tasks. Say a bit more about what you want to get done.', 'err')
        card.setActions([{ label: 'Type the tasks myself', run: () => tools.plan({ goal }) }])
        return
      }
      const took = `${Math.round(result.ms / 1000)} s`
      offerPlan(card, plan, goal, !result.ok ? 'Stopped early, keeping what was written.' : from ? `Revised in ${took}.` : `Drafted in ${took}.`)
    } catch (e) {
      card.setStatus(`Something went wrong: ${e instanceof Error ? e.message : String(e)}`, 'err')
      card.setActions([])
    } finally {
      busy = false
      drafting = false
      refreshControls()
    }
  }

  // ---- main flow ------------------------------------------------------------------------------
  async function ask(text: string): Promise<void> {
    if (busy || !text.trim()) return
    // With the Planner chosen, the whole message is the goal.
    if (mode === 'plan') { await draftPlan(text.trim(), text.trim()); return }
    if (mode === 'chat') { await chat(text.trim()); return }
    if (asksWhatICan(text)) {
      undoPending('Undone (replaced by a new request)')
      addCard(text.trim(), 'Calculation agent').setStatus(CAPABILITIES, 'ok')
      input.value = ''
      return
    }
    busy = true // before the first await, so a second Enter cannot start a second request
    const known = activeSheet(api)
    const headers = (known ? readContext(known)?.headers : undefined) ?? []
    const intent = parseIntent(text, headers)
    // "plan ..." typed to the Calculation agent goes to the Planner when it can draft; otherwise to the dialog.
    if (intent?.kind === 'plan' && intent.goal && canDraft()) { await draftPlan(text.trim(), intent.goal); return }
    // a playbook the user wrote for "clean my export" comes before the built-in check
    const playbook = intent && intent.kind !== 'check' ? null : await ai.findPlaybook(text.trim()).catch(() => null)
    const everyRow = intent || playbook ? null : asksForEveryRow(text)
    const help = intent || playbook || everyRow ? null : await ai.describe(text.trim()).catch(() => null)
    if (intent || playbook || help || status.state !== 'ready') {
      undoPending('Undone (replaced by a new request)')
      if (playbook) runPlaybook(text.trim(), playbook, headers)
      else if (intent) runOperation(text.trim(), intent)
      else if (help) {
        const card = addCard(text.trim(), 'Function guide')
        card.setStatus(help.map((a) => `${a.title}\n${a.lines.join('\n')}`).join('\n\n'), 'ok')
        input.value = ''
      }
      else {
        addCard(text.trim(), 'Calculation agent').setStatus(needsModel(), 'err')
        input.value = ''
      }
      busy = false
      refreshControls()
      return
    }
    refreshControls()
    if (everyRow) { await fillEveryRow(text.trim(), everyRow.header); return }
    // Nothing changes in the user's sheet without a confirmation: an unresolved preview is rolled back.
    undoPending('Undone (replaced by a new request)')

    const sheet = activeSheet(api)
    const context = sheet ? readContext(sheet, api) : null
    const target = sheet ? activeCellAddress(sheet) : 'A1'
    const card = addCard(text.trim(), target)
    try {
      if (!sheet || !context) {
        card.setStatus('The sheet is empty. Add some data (or load the sample data) first.', 'err')
        return
      }
      const cell = sheet.getActiveCell()
      if (isProtected(sheet) && !(cell && sheet.getWorksheetPermission().canEditCell(cell.getRow(), cell.getColumn()))) {
        card.setStatus(`${target} is locked. ${protectedNote(sheet)!}`, 'err')
        return
      }
      const snapshot = snapshotCell(sheet, target)
      card.setStatus('Thinking…', 'busy')
      let res = await ai.generateFormula({ context, target, request: text.trim() })
      if (!res.ok || !res.formula) {
        card.setStatus(res.error ?? 'No formula was produced.', 'err')
        return
      }
      let formula = res.formula
      let note = res.note
      let ms = res.ms
      let guide = res.guide
      let applied = await applyFormula(api, sheet, target, formula)
      let attempts = 1
      if (applied.error) {
        card.setStatus(`That formula returned ${applied.error}. Trying once more…`, 'busy')
        const retry = await ai.generateFormula({ context, target, request: text.trim(), retry: { formula, error: applied.error } })
        ms += retry.ms
        if (retry.ok && retry.formula) {
          formula = retry.formula
          note = retry.note
          guide = retry.guide ?? guide
          applied = await applyFormula(api, sheet, target, formula)
          attempts = 2
        }
      }
      const secs = (ms / 1000).toFixed(1)
      if (applied.error) {
        restoreCell(sheet, target, snapshot) // never leave a broken formula in the user's sheet
        card.setResult(formula, '')
        card.setStatus(`Couldn't get a working formula (${applied.error}). Your sheet was not changed. Try rephrasing.`, 'err')
        return
      }
      card.setResult(formula, applied.display)
      card.setStatus(`Preview in ${target} · ${secs} s${attempts === 2 ? ' · fixed on retry' : ''}${note ? ` · ${note}` : ''}${guide?.length ? ` · looked up in the function guide: ${guide.join(', ')}` : ''}`, 'ok')
      pending = { card, restore: () => restoreCell(sheet, target, snapshot) }
      card.setActions([
        {
          label: 'Keep', primary: true,
          run: () => {
            if (pending?.card !== card) return
            card.setActions([])
            card.setStatus(`Kept in ${target} (Ctrl+Z also undoes it)`, 'ok')
            pending = null
          },
        },
        { label: 'Undo', run: () => { if (pending?.card === card) undoPending('Undone') } },
      ])
      input.value = ''
    } catch (e) {
      card.setStatus(`Something went wrong: ${e instanceof Error ? e.message : String(e)}`, 'err')
    } finally {
      busy = false
      refreshControls()
    }
  }

  // ---- wiring ---------------------------------------------------------------------------------
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    void ask(input.value)
  })
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void ask(input.value)
    }
  })
  sampleLink.addEventListener('click', () => {
    const sheet = activeSheet(api)
    if (sheet) loadSample(sheet, api.getActiveWorkbook() ?? undefined)
    refreshControls()
  })
  api.addEvent(api.Event.SelectionChanged, () => refreshControls())
  // The selection event is not reliable in every situation (observed: stale label after a mouse click),
  // so also re-read the active cell shortly after any pointer/key interaction and on a slow timer.
  const refreshSoon = (): void => { setTimeout(refreshControls, 0) }
  document.getElementById('sheet')?.addEventListener('pointerup', refreshSoon, true)
  document.getElementById('sheet')?.addEventListener('keyup', refreshSoon, true)
  setInterval(refreshControls, 500)

  ai.onStatus((s) => { status = s; renderStatus() })
  void ai.getStatus().then((s) => { status = s; renderStatus() })
  renderStatus()

  return {
    reset() {
      // The old sheet is about to be disposed, so a pending preview is simply dropped (not restored).
      pending = null
      if (drafting) void ai.cancelPlan()
      if (chatting) void ai.cancelChat()
      history = []
      feed.replaceChildren(empty, emptyPlan, emptyChat)
      refreshControls()
    },
  }
}
