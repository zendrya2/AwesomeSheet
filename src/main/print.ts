// Printing and PDF export (ADR-0041): the page arrives as finished HTML and is rendered in a hidden window with scripts
// off, so nothing that came out of a spreadsheet can run while it is printed.
import { app, BrowserWindow, dialog } from 'electron'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { PrintJob, PrintResult } from '../shared/api.ts'
import { isTestMode } from './testmode'

const MAX_HTML = 50 * 1024 * 1024

export function isPrintJob(x: unknown): x is PrintJob {
  const j = x as PrintJob
  return !!j && typeof j === 'object' && (j.mode === 'print' || j.mode === 'pdf') && typeof j.html === 'string' && j.html.length <= MAX_HTML && typeof j.name === 'string' && j.name.length <= 300
}

const safeName = (name: string): string => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'Sheet'

/** `folder`: where the open file is, offered first for the PDF. */
export async function runPrintJob(parent: BrowserWindow, job: PrintJob, folder: string | null): Promise<PrintResult> {
  let target = ''
  if (job.mode === 'pdf') {
    const fixed = isTestMode() ? process.env.AWESOMESHEET_TEST_PDF_PATH : undefined
    target = fixed ?? (await dialog.showSaveDialog(parent, { title: 'Export as PDF', defaultPath: path.join(folder ?? app.getPath('documents'), `${safeName(job.name)}.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] })).filePath ?? ''
    if (!target) return { ok: false, cancelled: true }
  }
  const page = path.join(app.getPath('temp'), `awesomesheet-print-${randomUUID()}.html`)
  await fs.promises.writeFile(page, job.html, { mode: 0o600 })
  const win = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'print' } })
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    await win.loadFile(page)
    if (job.mode === 'print') {
      return await new Promise<PrintResult>((resolve) => {
        win.webContents.print({ silent: false, printBackground: true }, (ok, reason) => {
          resolve(ok ? { ok: true } : /cancel/i.test(reason) ? { ok: false, cancelled: true } : { ok: false, error: `Printing did not start: ${reason}` })
        })
      })
    }
    const pdf = await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: '<div style="font-size:8px;width:100%;text-align:center;color:#555"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    })
    try {
      await fs.promises.writeFile(target, pdf)
    } catch (e) {
      return { ok: false, error: (e as NodeJS.ErrnoException).code === 'EBUSY' || (e as NodeJS.ErrnoException).code === 'EPERM' ? 'That PDF is open in another program. Close it there, or save under another name.' : `The PDF could not be saved: ${(e as Error).message}` }
    }
    return { ok: true, path: target }
  } catch (e) {
    return { ok: false, error: `Printing failed: ${e instanceof Error ? e.message : String(e)}` }
  } finally {
    win.destroy()
    await fs.promises.rm(page, { force: true }).catch(() => undefined)
  }
}
