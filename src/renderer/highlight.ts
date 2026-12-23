// "Highlight units over 100" (ADR-0046): adds an ordinary conditional formatting rule, or takes the rules off. Which
// cells and which rule is decided in shared/highlight.ts; this file reads the table and hands the rule to the grid.
import { columnLetter } from '../shared/prompt.ts'
import { HIGHLIGHT_COLORS, planHighlight, type HighlightIntent, type HighlightPlan } from '../shared/highlight.ts'
import { resolveColumn } from '../shared/intent.ts'
import { done, fail, type Outcome } from './outcome'
import { activeSheet, type Sheet, type UniverAPI } from './sheet'
import { conditionColumns, summarySource } from './summary'
import { asOneUndoStep } from './undoBatch'

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

const NUMBER_RULE = {
  gt: 'whenNumberGreaterThan', ge: 'whenNumberGreaterThanOrEqualTo', lt: 'whenNumberLessThan',
  le: 'whenNumberLessThanOrEqualTo', eq: 'whenNumberEqualTo', ne: 'whenNumberNotEqualTo',
} as const

function addRule(sheet: Sheet, plan: HighlightPlan, color: { fill: string; text: string }): void {
  const builder = sheet.newConditionalFormattingRule()
  const start = () => {
    const rule = plan.rule
    switch (rule.type) {
      case 'number': return builder[NUMBER_RULE[rule.op]](rule.value)
      case 'between': return builder.whenNumberBetween(rule.value, rule.value2)
      case 'textEquals': return builder.whenTextEqualTo(rule.value)
      case 'textContains': return builder.whenTextContains(rule.value)
      case 'rank': return builder.setRank({ isBottom: rule.bottom, isPercent: rule.percent, value: rule.count })
      case 'formula': return builder.whenFormulaSatisfied(`=${rule.formula}`)
    }
  }
  const ranges = plan.ranges.map(([row, col, rows, cols]) => sheet.getRange(row, col, rows, cols).getRange())
  sheet.addConditionalFormattingRule(start().setBackground(color.fill).setFontColor(color.text).setRanges(ranges).build())
}

export function highlight(api: UniverAPI, intent: HighlightIntent): Outcome {
  const sheet = activeSheet(api)
  if (!sheet) return fail('Open a sheet first.')
  if (intent.test === 'clear') {
    const count = sheet.getConditionalFormattingRules().length
    if (!count) return done('This sheet has no highlight rules to remove.', 0)
    sheet.clearConditionalFormatRules()
    return done(`Removed ${plural(count, 'highlight rule')} from this sheet.`)
  }

  const src = summarySource(sheet)
  if ('error' in src) return fail('I need a table with a title above each column, with the cursor in it.')
  const [r0, c0, r1, c1] = src.rect
  const columns = conditionColumns(src)
  const active = sheet.getSelection()?.getActiveRange()?.getRange().startColumn
  const unitId = api.getActiveWorkbook()!.getId()
  const color = HIGHLIGHT_COLORS[intent.color ?? 'yellow']

  // plain colouring of the titles or of one column: no rule, so nothing to follow
  if (intent.test === 'header' || intent.test === 'column') {
    let range = sheet.getRange(r0, c0, 1, c1 - c0 + 1)
    let what = 'the title row'
    if (intent.test === 'column') {
      const col = intent.column ? resolveColumn(intent.column, src.headers, c0) : null
      if (col === null || col < c0 || col > c1) return fail('That column is not part of the table.')
      range = sheet.getRange(r0, col, r1 - r0 + 1, 1)
      what = `column ${columnLetter(col)}`
    }
    asOneUndoStep(unitId, () => { range.setBackgroundColor(color.fill); range.setFontColor(color.text) })
    return done(`Coloured ${what} ${intent.color ?? 'yellow'}.`)
  }

  const plan = planHighlight(intent, { columns, row: r0 + 1, col: c0, ...(active !== undefined && active >= c0 && active <= c1 ? { active: active - c0 } : {}) })
  if ('error' in plan) return fail(plan.error)
  addRule(sheet, plan, color)
  const thing = plan.rows ? 'row' : 'cell'
  const now = plan.matched ? `${plural(plan.matched, thing)} ${plan.matched === 1 ? 'is' : 'are'} coloured now` : `no ${thing} matches yet`
  return done(`Highlighting ${plan.rows ? 'rows' : 'cells'} in ${intent.color ?? 'yellow'}: ${plan.words}; ${now}. It is a conditional formatting rule, so the colour follows the values.`)
}
