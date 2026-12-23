// A correction to Univer's formula engine itself (corrections to single functions are in excelFixes.ts). Call
// applyEngineFixes() before createUniver().
//
// Colouring (conditional formatting) and validation rules hand their formulas to the engine as "other formulas",
// which are not the content of any cell. Univer 1.6.3 leaves them at its default position, row -1 and column -1,
// and puts the copies for the rest of the rule's range at -1 plus their offset: real cells at the top left of the
// sheet. Whatever refers to those cells then seems to depend on the rule, the engine finds circular references that
// do not exist, and ordinary formulas are left holding old numbers. ROW() and COLUMN() in a rule are off by the
// same amount. See ADR-0027, and run scripts/e2e-recalc.mjs after upgrading Univer.
import { FormulaDependencyGenerator, FormulaDependencyTree, FormulaDependencyTreeType, FormulaDependencyTreeVirtual } from '@univerjs/engine-formula'

type Tree = { type: number; isVirtual: boolean; unitId: string; subUnitId: string; formulaId?: string; row: number; column: number }
type RuleData = Record<string, Record<string, Record<string, { ranges: { startRow: number; startColumn: number }[] } | undefined> | undefined> | undefined>
type Method = (this: unknown, ...args: unknown[]) => unknown

function replace(proto: object, name: string, make: (original: Method) => Method): void {
  const methods = proto as Record<string, Method | undefined>
  const original = methods[name]
  if (typeof original !== 'function') throw new Error(`engineFixes: ${name} is no longer part of Univer's formula engine`)
  methods[name] = make(original)
}

const isRuleFormula = (tree: unknown): boolean => (tree as Tree).type === FormulaDependencyTreeType.OTHER_FORMULA

let applied = false
export function applyEngineFixes(): void {
  if (applied) return
  applied = true

  // Nothing can refer to the result of a rule's formula, and editing a cell does not edit a rule.
  for (const proto of [FormulaDependencyTree.prototype, FormulaDependencyTreeVirtual.prototype]) {
    replace(proto, 'toRTreeItem', (original) => function (...args) { return isRuleFormula(this) ? [] : original.apply(this, args) })
    replace(proto, 'inRangeData', (original) => function (...args) { return !isRuleFormula(this) && original.apply(this, args) })
  }

  // It is still evaluated from somewhere: the first cell of its range. The copies work theirs out from that one.
  replace(FormulaDependencyGenerator.prototype, '_registerOtherFormulas', (original) => function (...args) {
    const [rules, , trees] = args as [RuleData, string[], Tree[]]
    const from = trees.length
    original.apply(this, args)
    for (const tree of trees.slice(from)) {
      const first = tree.isVirtual ? undefined : rules[tree.unitId]?.[tree.subUnitId]?.[tree.formulaId ?? '']?.ranges[0]
      if (first) { tree.row = first.startRow; tree.column = first.startColumn }
    }
  })
}
