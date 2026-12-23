// Model catalog (ADR-0006 / ADR-0010). Order = preference: the first model found on disk is used.
// sha256/bytes are those of verified downloads; the downloader checks them.

/** The tiers the formula assistant can run on. */
export type FormulaTier = 'standard' | 'light'

export interface ModelEntry {
  id: string
  /** 'planner' is the optional model for work plans (ADR-0025). It is never used as the formula assistant. */
  tier: FormulaTier | 'planner'
  /** The name people see: the job the model does (ADR-0028). */
  label: string
  /** The model's own name, shown as small print. */
  modelName: string
  file: string
  url: string
  sha256: string
  bytes: number
  license: string
  /** Rough RAM needed while running (measured peak RSS, MB). */
  ramMB: number
}

export const MODEL_CATALOG: readonly ModelEntry[] = [
  {
    id: 'gemma-4-e2b',
    tier: 'standard',
    label: 'Calculation agent',
    modelName: 'Gemma 4 E2B',
    file: 'gemma-4-E2B-it-Q4_K_M.gguf',
    url: 'https://huggingface.co/unsloth/gemma-4-E2B-it-GGUF/resolve/main/gemma-4-E2B-it-Q4_K_M.gguf',
    sha256: '740185b21d22ceb83a11c3aa62ad5842ef32c70f6096d756bbee85a1e4ec34b8',
    bytes: 3106738272,
    license: 'apache-2.0',
    ramMB: 2800,
  },
  {
    id: 'qwen2.5-coder-1.5b',
    tier: 'light',
    label: 'Calculation agent (small)',
    modelName: 'Qwen2.5-Coder 1.5B',
    file: 'qwen2.5-coder-1.5b-instruct-q4_k_m.gguf',
    url: 'https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-1.5b-instruct-q4_k_m.gguf',
    sha256: 'cc324af070c2ecbfd324a30884d2f951a7ff756aba85cb811a6ec436933bb046',
    bytes: 1117320768,
    license: 'apache-2.0',
    ramMB: 1800,
  },
  {
    // Work plans (ADR-0025): loaded only while a plan is drafted, on PCs with enough memory.
    // Size and hash from the Hugging Face file listing, checked by downloading it (2026-12-22).
    id: 'gemma-4-e4b-planner',
    tier: 'planner',
    label: 'Planner',
    modelName: 'Gemma 4 E4B',
    file: 'gemma-4-E4B-it-Q4_K_M.gguf',
    url: 'https://huggingface.co/unsloth/gemma-4-E4B-it-GGUF/resolve/main/gemma-4-E4B-it-Q4_K_M.gguf',
    sha256: '85a896a047553e842f25297ee5b031d64ff30147d9c4af17b1e4b394cd1fab87',
    bytes: 4977171584,
    license: 'apache-2.0',
    ramMB: 6000,
  },
]

/** What a PC can do with the planner model. */
export type PlannerFit = 'good' | 'slow' | 'no'

/** A "16 GB" PC reports a little less than 16,384 MB, so the floor sits below it. */
export const PLANNER_MIN_RAM_MB = 15_000
export const PLANNER_GOOD_RAM_MB = 24_000
export const PLANNER_GOOD_THREADS = 8

export function plannerFit(totalRamMB: number, cpuThreads: number): PlannerFit {
  if (totalRamMB < PLANNER_MIN_RAM_MB) return 'no'
  return totalRamMB >= PLANNER_GOOD_RAM_MB && cpuThreads >= PLANNER_GOOD_THREADS ? 'good' : 'slow'
}

export function plannerFitNote(totalRamMB: number, cpuThreads: number): string {
  const pc = `This PC has ${Math.round(totalRamMB / 1024)} GB of memory and ${cpuThreads} processor threads`
  const fit = plannerFit(totalRamMB, cpuThreads)
  if (fit === 'no') return `${pc}. Drafting a plan needs at least 16 GB of memory. You can still type the tasks yourself and get the schedule.`
  if (fit === 'slow') return `${pc}. It can draft plans, but slowly, and other programs may feel it while it works. 32 GB is the comfortable size.`
  return `${pc}: a good fit for the Planner.`
}

/**
 * Picks the model tier for a PC (ADR-0010/0013, changed by ADR-0020). Always the standard model: on the benchmarks the light
 * model is right far less often (16/37 and 14/41 vs 32/37 and 31/41) and mostly gives wrong answers that look plausible, so a slower
 * but correct assistant beats a fast, unreliable one even on a weak PC. The light model stays installable on request.
 */
export function recommendTier(_totalRamMB: number): FormulaTier {
  return 'standard'
}
