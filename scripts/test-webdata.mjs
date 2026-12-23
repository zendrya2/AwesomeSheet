// Unit checks for Get data (run: node scripts/test-webdata.mjs): finding the table in what a web address returns, typing its
// columns, share links, addresses and the open-data sources. The shapes are copied from the real services.
import assert from 'node:assert/strict'
import { OPEN_SOURCES, checkAddress, directLink, findTables, finishTable, mergeRaw, nextPageUrl, rawFromJson, sheetNameFor, sourceUrl, splitKey, tableFromJson, tableFromRows } from '../src/shared/webdata.ts'
import { dateSerial } from '../src/shared/infer.ts'

let n = 0
const t = (name, fn) => { try { fn(); n++ } catch (e) { console.error(`FAIL  ${name}`); throw e } }
const best = (json) => { const c = findTables(json)[0]; return { c, table: tableFromJson(json, c) } }

const worldBank = [
  { page: 1, pages: 1, per_page: 50, total: 2, sourceid: '2', lastupdated: '2026-12-16' },
  [
    { indicator: { id: 'SP.POP.TOTL', value: 'Population, total' }, country: { id: 'MY', value: 'Malaysia' }, countryiso3code: 'MYS', date: '2024', value: 35000000, unit: '', decimal: 0 },
    { indicator: { id: 'SP.POP.TOTL', value: 'Population, total' }, country: { id: 'MY', value: 'Malaysia' }, countryiso3code: 'MYS', date: '2023', value: null, unit: '', decimal: 0 },
  ],
]

t('a World Bank answer: the records, not the paging block', () => {
  const { c, table } = best(worldBank)
  assert.deepEqual([c.path, c.kind, c.rows], [[1], 'records', 2])
  assert.deepEqual(table.headers, ['indicator.id', 'indicator.value', 'country.id', 'country.value', 'countryiso3code', 'date', 'value', 'unit', 'decimal'])
  assert.equal(table.rows[0][3], 'Malaysia')
  assert.equal(table.rows[0][5], 2024, 'a year written as text becomes a number when the whole column is numbers')
  assert.equal(table.rows[1][6], null)
  assert.equal(table.rows[0][7], null, 'empty text is an empty cell')
})
t('exchange rates: the rates object becomes key and value', () => {
  const { c, table } = best({ amount: 1, base: 'USD', date: '2026-12-21', rates: { AUD: 1.5426, EUR: 0.93397, GBP: 0.78213, IDR: 18380, JPY: 150.1 } })
  assert.deepEqual([c.path, c.kind], [['rates'], 'map'])
  assert.deepEqual(table.headers, ['key', 'value'])
  assert.deepEqual(table.rows[1], ['EUR', 0.93397])
})
t('rate history: one row per date, dates become real dates', () => {
  const { c, table } = best({ amount: 1, base: 'USD', start_date: '2026-01-02', rates: { '2026-01-02': { EUR: 0.9, GBP: 0.8 }, '2026-01-05': { EUR: 0.91, GBP: 0.81 }, '2026-01-06': { EUR: 0.92, GBP: 0.82 } } })
  assert.deepEqual([c.path, c.kind, c.rows], [['rates'], 'map', 3])
  assert.deepEqual(table.headers, ['key', 'EUR', 'GBP'])
  assert.equal(table.rows[0][0], dateSerial(2026, 1, 2))
  assert.equal(table.formats[0], 'yyyy-mm-dd')
})
t('a forecast with parallel lists becomes columns', () => {
  const { c, table } = best({ latitude: 51.5, daily_units: { time: 'iso8601', temperature_2m_max: '\u00B0C' }, daily: { time: ['2026-12-22', '2026-12-23', '2026-12-24'], temperature_2m_max: [8.1, 7.4, 9] } })
  assert.deepEqual([c.path, c.kind, c.rows, c.cols], [['daily'], 'columns', 3, 2])
  assert.deepEqual(table.headers, ['time', 'temperature_2m_max'])
  assert.deepEqual(table.rows[2], [dateSerial(2026, 12, 24), 9])
})
t('records with nested values and lists', () => {
  const { table } = best([{ name: 'A', types: ['Public', 'Bank'], people: [{ x: 1 }], geo: { lat: 1.5, lon: 2 } }])
  assert.deepEqual(table.headers, ['name', 'types', 'people', 'geo.lat', 'geo.lon'])
  assert.deepEqual(table.rows[0], ['A', 'Public, Bank', '[1 item]', 1.5, 2])
})
t('rows with a header row, a list of values, and a single object', () => {
  const rows = best({ data: [['City', 'Population'], ['Ipoh', '759000'], ['Seremban', '620000']] })
  assert.equal(rows.c.kind, 'rows')
  assert.deepEqual(rows.table.headers, ['City', 'Population'])
  assert.deepEqual(rows.table.rows[0], ['Ipoh', 759000])
  assert.deepEqual(best(['a', 'b']).table, { headers: ['value'], rows: [['a'], ['b']], formats: [null] })
  const one = best({ id: 7, name: 'x', ok: true })
  assert.equal(one.c.kind, 'fields')
  assert.deepEqual(one.table.rows, [['id', 7], ['name', 'x'], ['ok', true]])
})
t('several tables are offered, the biggest first', () => {
  const c = findTables({ small: [{ a: 1 }], big: [{ a: 1, b: 2 }, { a: 3, b: 4 }, { a: 5, b: 6 }] })
  assert.deepEqual(c.map((x) => x.label), ['big', 'small'])
  assert.deepEqual(findTables(5), [])
  assert.deepEqual(findTables([]), [])
})

t('csv rows: headers, typed columns, ids stay text, mixed columns stay text', () => {
  const table = tableFromRows([['id', 'sold', 'price', 'share', 'when', 'mixed'], ['007', '10', '$1,200.50', '12%', '2026-12-01', '5'], ['011', '3', '$99', '7.5%', '2026-12-02', 'n/a'], ['', '', '', '', '', '']])
  assert.deepEqual(table.headers, ['id', 'sold', 'price', 'share', 'when', 'mixed'])
  assert.equal(table.rows.length, 2, 'the trailing blank line is not a row')
  assert.deepEqual(table.rows[0], ['007', 10, 1200.5, 0.12, dateSerial(2026, 12, 1), '5'])
  assert.deepEqual(table.formats, [null, null, '$#,##0.00', '0%', 'yyyy-mm-dd', null])
})
t('csv without a header row, and repeated or blank headers', () => {
  assert.deepEqual(tableFromRows([['1', '2'], ['3', '4']]).headers, ['Column 1', 'Column 2'])
  assert.deepEqual(tableFromRows([['a', 'A', ''], ['1', '2', '3']]).headers, ['a', 'A (2)', 'Column 3'])
  assert.deepEqual(tableFromRows([]), { headers: [], rows: [], formats: [] })
})
t('date-times keep their clock time', () => {
  const table = tableFromRows([['t'], ['2026-12-21T23:25:50.820Z'], ['2026-12-20 06:00']])
  assert.equal(table.formats[0], 'yyyy-mm-dd hh:mm')
  assert.ok(Math.abs(table.rows[0][0] - (dateSerial(2026, 12, 21) + (23 * 3600 + 25 * 60 + 50) / 86400)) < 1e-9)
})
t('a day-first column from the web is read as dates, like one in a file', () => {
  const table = tableFromRows([['when', 'other'], ['13/01/2024', '1/2/2024'], ['02/03/2024', '13/1/2024']])
  assert.deepEqual(table.rows.map((r) => r[0]), [dateSerial(2024, 1, 13), dateSerial(2024, 3, 2)])
  assert.equal(table.formats[0], 'dd/mm/yyyy')
  assert.equal(tableFromRows([['mixed'], ['13/01/2024'], ['01/13/2024']]).rows[0][0], '13/01/2024', 'both orders in one column stay text')
})
t('limits are reported', () => {
  const table = tableFromRows([Array.from({ length: 220 }, (_, i) => `h${i}`), Array.from({ length: 220 }, () => 'x')])
  assert.equal(table.headers.length, 200)
  assert.deepEqual(table.dropped, { rows: 0, cols: 20 })
  // five million cells at most: 200 columns leave room for 25,000 rows
  const wide = tableFromRows([Array.from({ length: 200 }, (_, i) => `h${i}`), ...Array.from({ length: 25_005 }, () => Array.from({ length: 200 }, () => 'x'))])
  assert.deepEqual([wide.rows.length, wide.dropped], [25_000, { rows: 5, cols: 0 }])
})

t('next pages: link header, next fields, numbered pages, same site only', () => {
  const here = 'https://api.example.com/items?per_page=2'
  assert.equal(nextPageUrl(here, {}, '<https://api.example.com/items?page=2>; rel="next", <https://api.example.com/items?page=9>; rel="last"'), 'https://api.example.com/items?page=2')
  assert.equal(nextPageUrl(here, { results: [1], next: '/items?cursor=abc' }, null), 'https://api.example.com/items?cursor=abc')
  assert.equal(nextPageUrl(here, { links: { next: { href: '?page=3' } } }, null), 'https://api.example.com/items?page=3')
  assert.equal(nextPageUrl(here, { '@odata.nextLink': 'https://api.example.com/items?$skip=100' }, null), 'https://api.example.com/items?$skip=100')
  assert.equal(nextPageUrl('https://api.worldbank.org/v2/x?format=json', [{ page: 1, pages: 3 }, [{}]], null), 'https://api.worldbank.org/v2/x?format=json&page=2')
  assert.equal(nextPageUrl('https://api.worldbank.org/v2/x?page=3', [{ page: 3, pages: 3 }, [{}]], null), null)
  assert.equal(nextPageUrl(here, { meta: { current_page: 2, total_pages: 5 }, data: [] }, null), 'https://api.example.com/items?per_page=2&page=3')
  assert.equal(nextPageUrl(here, { offset: 0, limit: 50, total: 120, data: [] }, null), 'https://api.example.com/items?per_page=2&offset=50')
  assert.equal(nextPageUrl(here, { next: 'https://other.example.net/items?page=2' }, null), null, 'another site is not followed')
  assert.equal(nextPageUrl(here, { next: 'http://api.example.com/items?page=2' }, null), null, 'nor an unencrypted address')
  assert.equal(nextPageUrl(here, { next: null, data: [] }, null), null)
  assert.equal(nextPageUrl(here, { next: 'tomorrow' }, null), null, 'a field called next that is not an address')
})

t('pages are joined, with columns that only some pages have', () => {
  const merged = mergeRaw([rawFromJson({ data: [{ a: 1, b: '007' }] }, { path: ['data'], kind: 'records' }), rawFromJson({ data: [{ a: 2, c: true }] }, { path: ['data'], kind: 'records' }), rawFromJson({ data: [] }, { path: ['data'], kind: 'records' }), rawFromJson({}, { path: ['data'], kind: 'records' })])
  assert.deepEqual(merged, { headers: ['a', 'b', 'c'], rows: [[1, '007', null], [2, null, true]] })
  assert.equal(finishTable(merged).rows[0][1], '007', 'still text after joining')
})

t('a key written in an address is taken out of it', () => {
  assert.deepEqual(splitKey('https://api.example.com/x?city=Ipoh&appid=1&api_key=SECRET'), { url: 'https://api.example.com/x?city=Ipoh&appid=1', name: 'api_key', key: 'SECRET' })
  assert.equal(splitKey('https://api.example.com/x?city=Ipoh'), null)
  assert.equal(splitKey('https://api.example.com/x?key=name&sig=2'), null, 'short values of "key" are not secrets')
  assert.equal(splitKey('https://api.example.com/x?key=AIzaSyD4f8x2LmQ9').name, 'key')
})

t('addresses: https is assumed, other schemes and passwords are refused', () => {
  assert.equal(checkAddress('example.com/a.json').url, 'https://example.com/a.json')
  assert.equal(checkAddress('  http://localhost:8123/x ').url, 'http://localhost:8123/x')
  for (const bad of ['', 'file:///C:/secret.txt', 'ftp://x/y', 'javascript:alert(1)', 'https://user:pw@example.com/']) assert.equal(checkAddress(bad).ok, false, bad)
})
t('share links become download links', () => {
  assert.deepEqual(directLink('https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=42'), { url: 'https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/export?format=csv&gid=42', service: 'google-sheets' })
  assert.equal(directLink('https://docs.google.com/spreadsheets/d/abc/export?format=xlsx').url, 'https://docs.google.com/spreadsheets/d/abc/export?format=xlsx')
  assert.equal(directLink('https://drive.google.com/file/d/XYZ_1/view?usp=sharing').url, 'https://drive.google.com/uc?export=download&id=XYZ_1')
  assert.equal(directLink('https://github.com/o/r/blob/main/data/p.csv').url, 'https://raw.githubusercontent.com/o/r/main/data/p.csv')
  assert.equal(directLink('https://www.dropbox.com/s/abc/x.csv?dl=0').url, 'https://www.dropbox.com/s/abc/x.csv?dl=1')
  assert.equal(directLink('https://contoso-my.sharepoint.com/:x:/g/personal/a/EaBc?e=1').url, 'https://contoso-my.sharepoint.com/:x:/g/personal/a/EaBc?e=1&download=1')
  assert.deepEqual(directLink('https://api.example.com/v1/data'), { url: 'https://api.example.com/v1/data', service: null })
})
t('open data sources build valid addresses and check what is typed', () => {
  for (const s of OPEN_SOURCES) {
    const u = sourceUrl(s, {})
    assert.ok(u.ok && checkAddress(u.url).ok && !/[{}]/.test(u.url), `${s.id}: ${u.url}`)
  }
  const rates = OPEN_SOURCES.find((s) => s.id === 'rates')
  assert.equal(sourceUrl(rates, { base: 'eur' }).url, 'https://api.frankfurter.dev/v1/latest?base=eur')
  assert.equal(sourceUrl(rates, { base: 'euro' }).ok, false)
  const history = OPEN_SOURCES.find((s) => s.id === 'rates-history')
  assert.equal(sourceUrl(history, { symbols: 'EUR,MYR' }).url, 'https://api.frankfurter.dev/v1/2026-01-01..?base=USD&symbols=EUR,MYR')
})
t('a sheet name from the address or the table', () => {
  assert.equal(sheetNameFor('https://raw.githubusercontent.com/x/y/main/data/population.csv', 'data'), 'Data')
  assert.equal(sheetNameFor('https://raw.githubusercontent.com/x/y/main/data/population.csv'), 'Population')
  assert.equal(sheetNameFor('https://api.frankfurter.dev/v1/latest?base=USD', 'rates'), 'Rates')
  assert.equal(sheetNameFor('https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?format=json', '1'), 'SP.POP.TOTL')
  assert.equal(sheetNameFor('https://docs.google.com/spreadsheets/d/abc/export?format=csv'), 'Google data')
})

console.log(`web data checks passed (${n})`)
