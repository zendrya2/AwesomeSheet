// The planner model's prompt and the grammar that makes its reply a plan (ADR-0025). Pure code, shared by the main process
// (which runs the model) and the tests. The reply is a line format, not JSON, for the reason in ADR-0005's addendum: small
// models stumble on quotes inside JSON strings, and a line format needs about half the tokens, which matters on a CPU.

export type PlanDetail = 'outline' | 'normal' | 'detailed'

export const PLAN_DETAILS: Record<PlanDetail, { label: string; tasks: number; maxTokens: number }> = {
  outline: { label: 'Outline, about 10 tasks', tasks: 10, maxTokens: 900 },
  normal: { label: 'Normal, about 18 tasks', tasks: 18, maxTokens: 1300 },
  detailed: { label: 'Detailed, about 28 tasks', tasks: 28, maxTokens: 1800 },
}

export const PLAN_LIMITS_REQUEST = { minGoal: 8, maxGoal: 800, maxPeople: 12, maxPersonLength: 40, maxChange: 400, maxPlan: 8000 } as const

/** The fixed part of the conversation, so the model's cache of it is reused from one draft to the next. */
export const PLAN_SYSTEM_PROMPT = `You are the planning assistant inside a spreadsheet app. You turn a goal into a realistic work plan.
Reply with ONLY the plan, in exactly this format, one item per line:
Plan: <short title>
# <phase name>
1. <task> | <working days> | after <task numbers, or none>

Rules:
- Group the work into 3 to 6 phases. Start each phase with a line that begins with "# ".
- Number the tasks 1, 2, 3 ... in the order they appear.
- Each task is one concrete action that starts with a verb, in 3 to 8 words.
- Working days is your best estimate for ONE person, a whole number from 1 to 20. Use 0 for a milestone such as "Go live".
- "after" lists the numbers of earlier tasks that must finish first. Use "none" when the task can start right away. Tasks that can run in parallel should wait for the same earlier task.
- When the goal lists people, end every task line with one of their names, like this: 1. Draft the copy | 3 | after none | Ana
- Finish with a milestone.
- Do not work out dates. Do not write anything else.

Example
Goal: Launch a website for a small bakery. About 6 tasks.
Plan: Bakery website launch
# Plan
1. Agree the pages and goals | 1 | after none
2. Collect photos and the menu | 3 | after none
# Build
3. Design the page layout | 4 | after 1
4. Build the pages | 5 | after 2, 3
# Launch
5. Test on phone and laptop | 2 | after 4
6. Website goes live | 0 | after 5`

/** Names for the owner field: one line each, nothing that could break the grammar or the line format. */
export function cleanPeople(list: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of list) {
    const name = String(raw ?? '').replace(/["\\|#\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, PLAN_LIMITS_REQUEST.maxPersonLength).trim()
    if (name === '' || seen.has(name.toLowerCase())) continue
    seen.add(name.toLowerCase())
    out.push(name)
    if (out.length >= PLAN_LIMITS_REQUEST.maxPeople) break
  }
  return out
}

/** "Ana, Ben and Chloe" typed in the dialog -> ["Ana", "Ben", "Chloe"]. */
export function splitPeople(text: string): string[] {
  return cleanPeople(text.split(/\s*(?:,|;|\band\b|&|\n)\s*/i))
}

export interface PlanPromptRequest {
  goal: string
  detail: PlanDetail
  people: readonly string[]
  /** A follow-up: the plan so far (in the line format) and what should change. */
  revise?: { plan: string; change: string }
}

export function buildPlanPrompt(req: PlanPromptRequest): string {
  const people = cleanPeople(req.people)
  const goal = req.goal.replace(/\s+/g, ' ').trim()
  const detail = PLAN_DETAILS[req.detail] ?? PLAN_DETAILS.normal
  const owners = people.length ? `\nPeople: ${people.join(', ')}. Give every task one of these people as its owner.` : ''
  if (!req.revise) return `Goal: ${goal} About ${detail.tasks} tasks.${owners}`
  // each task line is written the way the reply must be, so the model copies the lines it keeps
  const plan = req.revise.plan.split('\n').map((line) => line.trim()).filter(Boolean).join('\n').slice(0, PLAN_LIMITS_REQUEST.maxPlan)
  const change = req.revise.change.replace(/\s+/g, ' ').trim()
  const next = 1 + Math.max(0, ...[...plan.matchAll(/^(\d{1,2})\./gm)].map((m) => Number(m[1])))
  return [
    ...(goal ? [`Goal: ${goal}`] : []),
    'This is the plan so far:',
    plan,
    '',
    `Change it like this: ${change}`,
    '',
    'Reply with the whole plan with that change made, and nothing else changed:',
    '- Copy every line the change does not touch, with its number.',
    `- A new task gets number ${next} or higher, even when you put it in the middle, so the "after" numbers stay right.`,
    '- Put a new task in the phase it belongs to. Do not add phases or milestones the change does not ask for.',
    '- "Shorter" means leaving tasks out or giving them fewer days.',
  ].join('\n') + owners
}

/** A rewritten plan needs room for all of it, however long it has grown. */
export function planMaxTokens(req: PlanPromptRequest): number {
  const base = (PLAN_DETAILS[req.detail] ?? PLAN_DETAILS.normal).maxTokens
  return req.revise ? Math.min(2200, Math.max(base, Math.ceil(req.revise.plan.length / 3) + 500)) : base
}

const quote = (s: string): string => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

/**
 * GBNF grammar for the reply: a title, then phases of tasks. Numbers cannot start with zero, days run 0 to 99, a name has no
 * "|" and no line break. With people given, every task ends with one of their names, so an owner is never invented.
 */
export function planGrammar(people: readonly string[] = []): string {
  const names = cleanPeople(people)
  const owner = names.length > 0 ? ` " | " (${names.map(quote).join(' | ')})` : ''
  return [
    'root ::= title phase+',
    'title ::= "Plan: " line "\\n"',
    'phase ::= "# " line "\\n" task+',
    `task ::= id ". " name " | " days " | after " deps${owner} "\\n"`,
    'deps ::= "none" | id (", " id)*',
    'id ::= [1-9] [0-9]?',
    'days ::= "0" | [1-9] [0-9]?',
    'name ::= [^|\\n#] [^|\\n]{2,70}',
    'line ::= [^\\n] [^\\n]{2,60}',
  ].join('\n') + '\n'
}
