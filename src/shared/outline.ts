// Grouped rows or columns, Excel's "outline" (ADR-0042): each index has a level (1 to 7); the summary of a group is the
// row or column just after it.

export const MAX_LEVEL = 7

export interface Group {
  level: number
  start: number
  end: number
  /** The index just after the group, which carries the collapse button. */
  summary: number
}

/** Every group, outer ones first: for each level, the runs of neighbouring indices at that level or deeper. */
export function groupsOf(levels: ReadonlyMap<number, number>): Group[] {
  const indices = [...levels.keys()].filter((i) => levels.get(i)! > 0).sort((a, b) => a - b)
  const out: Group[] = []
  for (let level = 1; level <= MAX_LEVEL; level++) {
    let start = -1
    let last = -2
    for (const i of indices) {
      if (levels.get(i)! < level) continue
      if (i !== last + 1) {
        if (start >= 0) out.push({ level, start, end: last, summary: last + 1 })
        start = i
      }
      last = i
    }
    if (start >= 0) out.push({ level, start, end: last, summary: last + 1 })
  }
  return out
}

/** The indices to show when a group is opened: all of it but what collapsed groups inside it keep hidden. */
export function shownOnExpand(group: Group, all: readonly Group[], collapsed: ReadonlySet<number>): number[] {
  const hidden = new Set<number>()
  for (const inner of all) {
    if (inner.level <= group.level || inner.start < group.start || inner.end > group.end || !collapsed.has(inner.summary)) continue
    for (let i = inner.start; i <= inner.end; i++) hidden.add(i)
  }
  const out: number[] = []
  for (let i = group.start; i <= group.end; i++) if (!hidden.has(i)) out.push(i)
  return out
}

/** The group "Collapse" means for a selection from..to: the deepest open one holding or summarised there. */
export function toCollapse(groups: readonly Group[], from: number, to: number, isOpen: (g: Group) => boolean): Group | undefined {
  return groups.filter((g) => isOpen(g) && ((g.start <= to && g.end >= from) || (g.summary >= from && g.summary <= to)))
    .sort((a, b) => b.level - a.level || a.start - b.start)[0]
}

/** The group "Expand" means: the outermost closed one touched by the selection. */
export function toExpand(groups: readonly Group[], from: number, to: number, isOpen: (g: Group) => boolean): Group | undefined {
  return groups.filter((g) => !isOpen(g) && g.summary >= from && g.start <= to + 1).sort((a, b) => a.level - b.level || a.start - b.start)[0]
}

/** Runs of neighbouring numbers as [first, count], for hiding and showing in as few steps as possible. */
export function runs(indices: readonly number[]): [number, number][] {
  const out: [number, number][] = []
  for (const i of [...indices].sort((a, b) => a - b)) {
    const run = out[out.length - 1]
    if (run && run[0] + run[1] === i) run[1]++
    else out.push([i, 1])
  }
  return out
}
