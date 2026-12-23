// Unsaved work kept on disk so a crash or power cut does not lose it: one JSON file per window in <userData>/recovery,
// removed when the document is saved or the window is closed on purpose. Node-only (no Electron) so it can be tested.
import fs from 'node:fs/promises'
import path from 'node:path'
import type { WorkbookModel } from '../shared/workbook.ts'

export interface Snapshot {
  version: 1
  id: string
  /** ISO time the snapshot was taken. */
  savedAt: string
  name: string
  /** The file the document came from (null = never saved). */
  path: string | null
  /** Features of that file the app cannot keep (so saving over it still asks). */
  lossy: string[]
  model: WorkbookModel
}

export class RecoveryStore {
  private readonly dir: () => string
  /** Writes and removals of one snapshot run in order, so a slow write cannot come back after its removal. */
  private jobs = new Map<string, Promise<void>>()

  constructor(dir: () => string) {
    this.dir = dir
  }

  private file(id: string): string {
    return path.join(this.dir(), `${id}.json`)
  }

  private queue(id: string, job: () => Promise<void>): Promise<void> {
    const next = (this.jobs.get(id) ?? Promise.resolve()).then(job).catch(() => undefined)
    this.jobs.set(id, next)
    return next
  }

  write(s: Snapshot): Promise<void> {
    return this.queue(s.id, async () => {
      await fs.mkdir(this.dir(), { recursive: true })
      const tmp = `${this.file(s.id)}.tmp`
      await fs.writeFile(tmp, JSON.stringify(s))
      await fs.rename(tmp, this.file(s.id))
    })
  }

  remove(id: string): Promise<void> {
    return this.queue(id, () => fs.rm(this.file(id), { force: true }))
  }

  async read(id: string): Promise<Snapshot | null> {
    await this.jobs.get(id)
    try {
      const s = JSON.parse(await fs.readFile(this.file(id), 'utf8')) as Snapshot
      return s?.version === 1 && typeof s.name === 'string' && Array.isArray(s.model?.sheets) ? { ...s, id, lossy: Array.isArray(s.lossy) ? s.lossy : [] } : null
    } catch {
      return null
    }
  }

  /** Every readable snapshot, oldest first. */
  async list(): Promise<Snapshot[]> {
    let names: string[]
    try {
      names = await fs.readdir(this.dir())
    } catch {
      return []
    }
    const found = await Promise.all(names.filter((n) => n.endsWith('.json')).map((n) => this.read(n.slice(0, -5))))
    return found.filter((s): s is Snapshot => !!s).sort((a, b) => a.savedAt.localeCompare(b.savedAt))
  }
}
