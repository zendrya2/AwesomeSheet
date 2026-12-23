// Reads and writes workbook files by extension. Node-only (no Electron imports) so it can be unit-tested.
import fs from 'node:fs/promises'
import path from 'node:path'
import { LIMITS, SUPPORTED_OPEN_EXTENSIONS, type WorkbookModel } from '../../shared/workbook.ts'
import { getRegion } from '../../shared/infer.ts'
import { readCsvFile, writeCsv, type CsvDialect } from './csv.ts'
import { readOds } from './ods.ts'
import { FileFormatError, readXlsx, writeXlsx } from './xlsx.ts'

export type ReadResult = { ok: true; model: WorkbookModel } | { ok: false; error: string }
export type WriteResult = { ok: true; note?: string } | { ok: false; error: string }

const ext = (p: string): string => path.extname(p).slice(1).toLowerCase()
const baseName = (p: string): string => path.basename(p, path.extname(p))

function friendly(e: unknown, verb: string): string {
  if (e instanceof FileFormatError) return e.message
  const code = (e as NodeJS.ErrnoException)?.code
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return `The file is in use by another program or you don't have permission to ${verb} it. Close it elsewhere (for example in Excel) and try again.`
  if (code === 'ENOENT') return 'The file or folder no longer exists.'
  if (code === 'ENOSPC') return 'There is not enough free disk space.'
  return `Could not ${verb} the file: ${e instanceof Error ? e.message : String(e)}`
}

/** How each CSV or TSV file opened or saved in this run is written, so that saving it keeps its separator and decimals. */
const dialects = new Map<string, CsvDialect>()
const dialectKey = (p: string): string => path.resolve(p).toLowerCase()

export async function readWorkbookFile(filePath: string): Promise<ReadResult> {
  const e = ext(filePath)
  try {
    if (e === 'xls' || e === 'xlsb') return { ok: false, error: `.${e} files are not supported yet. In Excel, use "Save As" and choose .xlsx, then open that file.` }
    if (!(SUPPORTED_OPEN_EXTENSIONS as readonly string[]).includes(e)) return { ok: false, error: `Unsupported file type ".${e}". AwesomeSheet opens .xlsx, .xlsm, .ods, .csv and .tsv files.` }
    const stat = await fs.stat(filePath)
    if (!stat.isFile()) return { ok: false, error: 'That is not a file.' }
    const zipped = e === 'xlsx' || e === 'xlsm' || e === 'ods'
    const limit = zipped ? LIMITS.maxXlsxBytes : LIMITS.maxCsvBytes
    if (stat.size > limit) return { ok: false, error: `This file is ${(stat.size / 1048576).toFixed(0)} MB; AwesomeSheet opens files up to ${limit / 1048576} MB.` }
    const buf = await fs.readFile(filePath)
    if (e === 'csv' || e === 'tsv') {
      const read = readCsvFile(buf, baseName(filePath), e === 'tsv' ? '\t' : undefined)
      dialects.set(dialectKey(filePath), read.dialect)
      return { ok: true, model: read.model }
    }
    const model = e === 'ods' ? await readOds(buf, baseName(filePath)) : await readXlsx(buf, baseName(filePath), { macros: e === 'xlsm' })
    return { ok: true, model }
  } catch (err) {
    return { ok: false, error: friendly(err, 'open') }
  }
}

/**
 * Writes the workbook. CSV/TSV hold a single sheet, so `activeSheet` is saved and the caller is told in `note`.
 * The file is written to a temp name first and renamed, so a failed save never corrupts the original.
 */
export async function writeWorkbookFile(filePath: string, model: WorkbookModel, activeSheet: number): Promise<WriteResult> {
  const e = ext(filePath)
  const tmp = `${filePath}.awesomesheet-tmp`
  try {
    let data: Buffer
    let note: string | undefined
    if (e === 'xlsx' || e === 'xlsm') {
      data = await writeXlsx(model, { macros: e === 'xlsm' })
      if (e === 'xlsx' && model.macros) note = 'The macros were not saved: an .xlsx file cannot hold them. Save as .xlsm to keep them.'
    } else if (e === 'csv' || e === 'tsv') {
      const sheet = model.sheets[Math.min(Math.max(activeSheet, 0), model.sheets.length - 1)]
      // a new file is written as the region writes CSV (Excel does: ";" where the decimal mark is a comma)
      const decimal = getRegion().decimal
      const dialect = dialects.get(dialectKey(filePath)) ?? { delimiter: decimal === ',' ? ';' : ',', decimal }
      if (e === 'tsv') dialect.delimiter = '\t'
      data = writeCsv(sheet, dialect.delimiter, dialect.decimal)
      dialects.set(dialectKey(filePath), dialect)
      note = model.sheets.length > 1
        ? `Saved the sheet "${sheet.name}" only (CSV files hold one sheet). Formulas were saved as their values and dates and numbers as shown. Use .xlsx to keep everything.`
        : 'Formulas were saved as their values and dates and numbers as shown; other formatting is not kept in CSV files.'
    } else {
      return { ok: false, error: 'Choose .xlsx, .xlsm, .csv or .tsv as the file type.' }
    }
    await fs.writeFile(tmp, data)
    await fs.rename(tmp, filePath)
    return { ok: true, note }
  } catch (err) {
    await fs.rm(tmp, { force: true }).catch(() => undefined)
    return { ok: false, error: friendly(err, 'save') }
  }
}
