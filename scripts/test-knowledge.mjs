// Unit checks for the function wiki: parsing, search, and what the model is shown (run: node scripts/test-knowledge.mjs).
// The checks on the real wiki files (every function classified, examples present) live in scripts/check-knowledge.mjs.
import assert from 'node:assert/strict'
import { parseKnowledge, KnowledgeIndex, renderEntry, renderReference, REFERENCE_HEADER, stem, tokens } from '../src/shared/knowledge.ts'

let n = 0
const t = (name, fn) => { try { fn(); n++ } catch (e) { console.error(`FAIL  ${name}`); throw e } }

const SAMPLE = `
# Math & trig

Some prose that must be ignored.

## Totals and products

### SUMIFS
- syntax: SUMIFS(sum_range, criteria_range1, criteria1, ...)
- use when: you need a total for the rows that meet one or more conditions
  (for example the total sales of one region).
- ask: total, sum where, add up only, total for the north region, total per category
- example: =SUMIFS(D2:D13,B2:B13,"North")
- example: =SUMIFS(D2:D13,B2:B13,"North",C2:C13,">=100")
- notes: all ranges must have the same size
- instead: SUMPRODUCT when you need OR logic

### SUM
- syntax: SUM(number1, [number2], ...)
- use when: you want to add numbers
- ask: total, add up, sum of a column, grand total
- example: =SUM(D2:D13)

# Statistical

## Counting

### COUNTIF
- syntax: COUNTIF(range, criteria)
- use when: you want to count the cells that meet one condition
- ask: how many, count where, number of orders over 100, count the cells equal to
- example: =COUNTIF(D2:D13,">100")

## Averages

| AVERAGE | AVERAGE(number1, [number2], ...) | the mean of the numbers | mean, average, typical |
| MEDIAN | MEDIAN(number1, [number2], ...) | the middle value | middle, median |

# Recipes

## Lookups

### Look up a value from another column
- ask: look up, find the price of, get the manager of, what is the, match the id
- functions: XLOOKUP, INDEX, MATCH
- use when: you have an id or name and want the matching value from another column
- example: =INDEX(E2:E13,MATCH(1005,A2:A13,0))
- notes: exact match: use 0 as the last argument of MATCH
`

const entries = parseKnowledge(SAMPLE)
const byName = (nm) => entries.find((e) => e.name === nm)

t('parse: functions, tables and recipes', () => {
  assert.equal(entries.length, 6)
  assert.deepEqual(entries.map((e) => e.name), ['SUMIFS', 'SUM', 'COUNTIF', 'AVERAGE', 'MEDIAN', 'Look up a value from another column'])
  assert.equal(byName('SUMIFS').kind, 'function'); assert.equal(byName('Look up a value from another column').kind, 'recipe')
  assert.equal(byName('SUMIFS').category, 'Math & trig'); assert.equal(byName('SUMIFS').subcategory, 'Totals and products')
  assert.equal(byName('COUNTIF').category, 'Statistical'); assert.equal(byName('AVERAGE').subcategory, 'Averages')
})
t('parse: fields and continuation lines', () => {
  const e = byName('SUMIFS')
  assert.equal(e.syntax, 'SUMIFS(sum_range, criteria_range1, criteria1, ...)')
  assert.equal(e.use, 'you need a total for the rows that meet one or more conditions (for example the total sales of one region).')
  assert.deepEqual(e.ask, ['total', 'sum where', 'add up only', 'total for the north region', 'total per category'])
  assert.equal(e.examples.length, 2); assert.equal(e.examples[1], '=SUMIFS(D2:D13,B2:B13,"North",C2:C13,">=100")')
  assert.equal(e.notes, 'all ranges must have the same size'); assert.equal(e.instead, 'SUMPRODUCT when you need OR logic')
})
t('parse: table rows become one-line entries', () => {
  const e = byName('MEDIAN')
  assert.equal(e.syntax, 'MEDIAN(number1, [number2], ...)'); assert.equal(e.use, 'the middle value'); assert.deepEqual(e.ask, ['middle', 'median'])
})
t('parse: recipes list their functions', () => assert.deepEqual(byName('Look up a value from another column').functions, ['XLOOKUP', 'INDEX', 'MATCH']))
t('parse: user entries override built-in ones with the same id', () => {
  const user = parseKnowledge('### SUM\n- use when: our own meaning of SUM\n- example: =SUM(A:A)\n', { source: 'user' })
  const idx = new KnowledgeIndex([...entries, ...user])
  assert.equal(idx.find('SUM').use, 'our own meaning of SUM')
  assert.equal(idx.size, 6)
})
t('parse: windows line endings', () => assert.equal(parseKnowledge('### ABS\r\n- use when: absolute value\r\n- example: =ABS(-1)\r\n')[0].examples[0], '=ABS(-1)'))

t('stem and tokens', () => {
  assert.equal(stem('totals'), stem('total')); assert.equal(stem('counting'), stem('count')); assert.equal(stem('ranked'), stem('rank'))
  assert.equal(stem('summing'), stem('sum')); assert.equal(stem('averages'), stem('average')); assert.equal(stem('categories'), stem('category'))
  assert.deepEqual(tokens('How many orders are over 100?'), ['how', 'many', 'order', 'over'], 'numbers are not search terms')
})

const idx = new KnowledgeIndex(entries)
const top = (q, o) => idx.search(q, o).map((h) => h.entry.name)

t('search: finds the entry a person would expect', () => {
  assert.equal(top('how many orders are over 100')[0], 'COUNTIF')
  assert.equal(top('total sales for the north region')[0], 'SUMIFS')
  assert.equal(top('the average of the numbers')[0], 'AVERAGE')
  assert.equal(top('look up the manager of region west')[0], 'Look up a value from another column')
})
t('search: a function named in the request is always included', () => {
  const hits = idx.search('use MEDIAN on column D')
  assert.equal(hits[0].entry.name, 'MEDIAN'); assert.ok(hits[0].exact)
  assert.equal(idx.search('median of the salaries')[0].entry.name, 'MEDIAN')
})
t('search: nothing relevant gives nothing', () => {
  assert.deepEqual(top('zzz qqq'), [])
  assert.deepEqual(top(''), [])
})
t('search: limit, kinds and relative cut-off', () => {
  assert.ok(idx.search('total sum add up', { limit: 1 }).length === 1)
  assert.ok(idx.search('look up total', { kinds: ['recipe'] }).every((h) => h.entry.kind === 'recipe'))
  assert.ok(idx.search('total', { relative: 0.99 }).length >= 1)
})

t('search: words that name the sheet\'s own data are ignored', () => {
  // "average" is what the request wants; "north" only names a value in the sheet
  assert.equal(idx.search('average of the north units', { ignore: ['North', 'Units'] })[0].entry.name, 'AVERAGE')
  assert.deepEqual(idx.search('north units', { ignore: ['North', 'Units'] }), [])
})

t('render: one compact line per entry', () => {
  const line = renderEntry(byName('SUMIFS'))
  assert.match(line, /^- SUMIFS\(sum_range, criteria_range1, criteria1, \.\.\.\): you need a total for the rows/)
  assert.match(line, /Instead: SUMPRODUCT when you need OR logic\./)
  assert.match(line, /e\.g\. =SUMIFS\(D2:D13,B2:B13,"North"\)$/)
  assert.ok(!line.includes('\n'))
})
t('render: the reference block', () => {
  const hits = idx.search('total sales for the north region', { limit: 2 })
  const ref = renderReference(hits)
  assert.ok(ref.startsWith(REFERENCE_HEADER))
  assert.ok(ref.split('\n').length >= 2)
  assert.ok(ref.length <= 700 + 200)
  assert.equal(renderReference([]), '')
  assert.ok(renderReference(hits, 10).split('\n').length === 2, 'always keeps the first entry, even when it is longer than the budget')
})
t('render: missing functions are flagged so the model does not use them', () => {
  const e = { ...byName('SUM'), status: 'missing' }
  assert.match(renderEntry(e), /NOT AVAILABLE here/)
})

console.log(`knowledge checks passed (${n})`)

// ---- looking a request up for the assistant (dataWords, lookup, and where the block goes in the prompt)
import { dataWords, lookup, MIN_SCORE } from '../src/shared/knowledge.ts'
import { buildUserPrompt } from '../src/shared/prompt.ts'
const ctx = { headers: ['Region', 'Units', 'Price'], firstColumn: 0, headerRow: 1, dataRows: 2, extent: 'A1:C3', sampleRows: [['North', 12, 1.5], ['South', 7, 2]], others: [{ headers: ['Manager'], sampleRows: [['Ann']] }] }
t('dataWords: headers and text cells, not numbers', () => assert.deepEqual(dataWords(ctx).sort(), ['Ann', 'Manager', 'North', 'Price', 'Region', 'South', 'Units']))
t('lookup: nothing without an index or without a fit', () => {
  assert.deepEqual(lookup(null, 'average', ctx), { text: '', names: [] })
  assert.deepEqual(lookup(idx, 'zzz qqq', ctx), { text: '', names: [] })
})
t('lookup: a request about the average finds AVERAGE and shows a short block', () => {
  const r = lookup(idx, 'the average of the numbers', ctx, { minScore: 0 }) // the toy corpus scores low
  assert.ok(r.names.includes('AVERAGE')); assert.ok(r.text.startsWith(REFERENCE_HEADER)); assert.ok(r.text.length < 900)
  assert.equal(r.names.length, r.text.split('\n').length - 1)
})
t('lookup: the sheet\'s own words are not what is searched for', () => assert.deepEqual(lookup(idx, 'north units', ctx), { text: '', names: [] }))
t('MIN_SCORE is a positive number', () => assert.ok(MIN_SCORE > 0))
t('prompt: the reference goes between the sheet and the request, and is optional', () => {
  const req = { context: { headers: ['A'], firstColumn: 0, headerRow: 1, dataRows: 1, extent: 'A1:A2', sampleRows: [[1]] }, target: 'C1', request: 'total' }
  const without = buildUserPrompt(req)
  const withRef = buildUserPrompt(req, 'Reference (x):\n- SUM: y')
  assert.equal(without.includes('Reference'), false)
  assert.match(withRef, /First rows:\n2: 1\n\nReference \(x\):\n- SUM: y\n\nTarget cell: C1\nRequest: total$/)
  assert.equal(withRef.replace('Reference (x):\n- SUM: y\n\n', ''), without, 'removing the block gives exactly the old prompt')
})
console.log(`knowledge lookup checks passed (${n})`)

// ---- playbooks
import { findPlaybook } from '../src/shared/knowledge.ts'
const PB = parseKnowledge(`
### Clean my export
- ask: clean my export, tidy the import
- use when: a CSV was pasted
- do: trim spaces; convert text to numbers;
  delete empty rows

### Not a playbook
- ask: total of everything
- use when: nothing
- example: =SUM(A:A)
`, { source: 'user' })
const pbIndex = new KnowledgeIndex(PB)
t('playbook: steps are read, including a continued line', () => assert.deepEqual(PB[0].steps, ['trim spaces', 'convert text to numbers', 'delete empty rows']))
t('playbook: found by its name or an ask phrase, as whole words', () => {
  assert.equal(findPlaybook(pbIndex, 'please clean my export now')?.name, 'Clean my export')
  assert.equal(findPlaybook(pbIndex, 'Tidy the import!')?.name, 'Clean my export')
  assert.equal(findPlaybook(pbIndex, 'clean my exports')?.name ?? null, null, 'only whole words')
  assert.equal(findPlaybook(pbIndex, 'total of everything'), null, 'an entry without steps is not a playbook')
  assert.equal(findPlaybook(pbIndex, 'clean the data'), null)
  assert.equal(findPlaybook(null, 'clean my export'), null)
})
console.log(`knowledge playbook checks passed (${n})`)

// ---- the wiki as help
import { answerHelp, describeEntry } from '../src/shared/knowledge.ts'
import { loadKnowledge } from '../src/main/knowledge.ts'
const real = loadKnowledge(new URL('../knowledge', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const help = (q) => answerHelp(real, q)?.map((e) => e.name) ?? null
t('help: questions about a function by name', () => {
  assert.deepEqual(help('How do I use XLOOKUP?'), ['XLOOKUP'])
  assert.deepEqual(help('explain SUMIFS'), ['SUMIFS'])
  assert.deepEqual(help('what does vlookup do'), ['VLOOKUP'])
  assert.deepEqual(help('syntax of DATEDIF'), ['DATEDIF'])
  assert.deepEqual(help('how does the TEXTJOIN function work?'), ['TEXTJOIN'])
  assert.deepEqual(help('what is MAX'), ['MAX'])
  assert.deepEqual(help('tell me about STDEV.S'), ['STDEV.S'])
})
t('help: formula requests are not mistaken for help', () => {
  for (const q of ['what is the average of column D', 'what is max', 'how do I get the total of the units', 'explain the total', 'what does the north region sell', 'total units sold', '']) assert.equal(help(q), null, q)
})
t('help: "which function ..." searches the wiki', () => {
  const names = help('which function counts the unique values in a column')
  assert.ok(names && names.length >= 1 && names.some((n) => /unique|UNIQUE|COUNT/i.test(n)), JSON.stringify(names))
  assert.equal(help('which function should I use to remove extra spaces')?.includes('TRIM'), true)
  assert.equal(help('which function zzz qqq'), null)
})
t('help: an entry is described in short lines', () => {
  const a = describeEntry(real.find('XLOOKUP'))
  assert.equal(a.title, 'XLOOKUP'); assert.ok(a.lines[0].startsWith('XLOOKUP(')); assert.ok(a.lines.some((l) => l.startsWith('Example: =XLOOKUP(')))
  assert.ok(a.lines.some((l) => l.startsWith('Use it when you want to')))
  assert.match(describeEntry(real.find('FORECAST.ETS')).lines[0], /Not available/)
})
console.log(`knowledge help checks passed (${n})`)
