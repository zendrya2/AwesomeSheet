import { createUniver, defaultTheme, LocaleType, merge } from '@univerjs/presets'
import { UniverSheetsCorePreset } from '@univerjs/preset-sheets-core'
import sheetsCoreEnUS from '@univerjs/preset-sheets-core/locales/en-US'
import { UniverSheetsConditionalFormattingPreset } from '@univerjs/preset-sheets-conditional-formatting'
import conditionalFormattingEnUS from '@univerjs/preset-sheets-conditional-formatting/locales/en-US'
import { UniverSheetsDataValidationPreset } from '@univerjs/preset-sheets-data-validation'
import dataValidationEnUS from '@univerjs/preset-sheets-data-validation/locales/en-US'
import { UniverSheetsDrawingPreset } from '@univerjs/preset-sheets-drawing'
import drawingEnUS from '@univerjs/preset-sheets-drawing/locales/en-US'
import { UniverSheetsFilterPreset } from '@univerjs/preset-sheets-filter'
import filterEnUS from '@univerjs/preset-sheets-filter/locales/en-US'
import { UniverSheetsFindReplacePreset } from '@univerjs/preset-sheets-find-replace'
import findReplaceEnUS from '@univerjs/preset-sheets-find-replace/locales/en-US'
import { UniverSheetsHyperLinkPreset } from '@univerjs/preset-sheets-hyper-link'
import hyperLinkEnUS from '@univerjs/preset-sheets-hyper-link/locales/en-US'
import { UniverSheetsNotePreset } from '@univerjs/preset-sheets-note'
import noteEnUS from '@univerjs/preset-sheets-note/locales/en-US'
import { UniverSheetsSortPreset } from '@univerjs/preset-sheets-sort'
import sortEnUS from '@univerjs/preset-sheets-sort/locales/en-US'
import '@univerjs/preset-sheets-core/lib/index.css'
import '@univerjs/preset-sheets-conditional-formatting/lib/index.css'
import '@univerjs/preset-sheets-data-validation/lib/index.css'
import '@univerjs/preset-sheets-drawing/lib/index.css'
import '@univerjs/preset-sheets-filter/lib/index.css'
import '@univerjs/preset-sheets-find-replace/lib/index.css'
import '@univerjs/preset-sheets-hyper-link/lib/index.css'
import '@univerjs/preset-sheets-note/lib/index.css'
import '@univerjs/preset-sheets-sort/lib/index.css'
import './style.css'
import { applyEngineFixes } from './engineFixes'
import { applyExcelFixes } from './excelFixes'
import { applyLookupSpeed } from './lookupSpeed'
import { registerExcelExtras } from './excelExtras'
import { mountAssistant } from './assistant'
import { mountDocument } from './document'
import { mountGrowingGrid } from './grow'
import { mountLiveCharts } from './liveCharts'
import { setLiveCharts } from './charts'
import { mountUndoBatching } from './undoBatch'
import { mountDateResults } from './dateResults'
import { mountDataTools } from './dataTools'
import { documentReplaced, documentSaved, setFileProvider } from './connections'
import { languagePack, localeId } from './languages'
import { setRegion } from '../shared/infer.ts'
import { mountUpdates } from './updates'
import { mountOutline } from './outline'
import { openPrintDialog } from './print'
import { enforceAll, mountProtection } from './protection'
import { setFolderOpener } from './getdata'

// Correct the few built-in functions that differ from Excel (must run before the engine registers them), and the
// engine's handling of colouring and validation rules (ADR-0027). Exact lookups are indexed (ADR-0034).
applyExcelFixes()
applyEngineFixes()
applyLookupSpeed()

// The chosen language of the menus and dialogs (View > Language, ADR-0044); English words are replaced only in English.
const language = window.awesomesheet.language
setRegion(window.awesomesheet.region) // for Text to Columns and the like (ADR-0047)
const translated = language === 'en-US' ? undefined : await languagePack(language)

// Excel-like features that Univer provides under the Apache-2.0 licence (ADR-0019). Charts, pivot tables and
// print are Univer "Pro" (commercial) and are NOT included.
const HIDDEN_MENUS = [
  'sheet.contextMenu.permission', 'sheet.command.add-range-protection-from-toolbar', 'sheet.command.add-range-protection-from-context-menu',
  'sheet.command.add-range-protection-from-sheet-bar', 'sheet.command.change-sheet-protection-from-sheet-bar', 'sheet.command.delete-worksheet-protection-from-sheet-bar',
  'sheet.command.view-sheet-permission-from-sheet-bar', 'sheet.command.view-sheet-permission-from-context-menu',
  'sheet.command.set-range-protection-from-context-menu', 'sheet.command.delete-range-protection-from-context-menu',
]

const PROTECT_ALERTS = ['alertContent', 'commonErr', 'editErr', 'operatorSheetErr', 'pasteErr', 'setStyleErr', 'cutErr', 'setRowColStyleErr', 'formulaErr']

const { univer, univerAPI } = createUniver({
  locale: translated ? localeId(language) : LocaleType.EN_US,
  locales: {
    ...(translated ? { [localeId(language)]: translated } : {}),
    [LocaleType.EN_US]: merge(
      {},
      sheetsCoreEnUS,
      conditionalFormattingEnUS,
      dataValidationEnUS,
      drawingEnUS,
      filterEnUS,
      findReplaceEnUS,
      hyperLinkEnUS,
      noteEnUS,
      sortEnUS,
      // the library talks of "the creator" of a protected range; here the user protects their own sheet (ADR-0040)
      Object.fromEntries(['sheets', 'sheets-ui'].map((plugin) => [plugin, { permission: { dialog: Object.fromEntries(PROTECT_ALERTS.map((k) => [k, 'This sheet is protected. Use Data > Protect > Unprotect sheet to change it.'])) } }])),
      // "Replace failed" says nothing; these are the two reasons it happens
      { 'find-replace': { replace: { 'all-failure': 'Nothing was replaced: formula results and protected cells cannot be replaced' } } },
    ),
  },
  theme: defaultTheme,
  presets: [
    // the library's own protection menus keep their rules outside the file; ours (Data > Protect) is the one that is saved
    UniverSheetsCorePreset({ container: 'sheet', menu: Object.fromEntries(HIDDEN_MENUS.map((id) => [id, { hidden: true }])) }),
    UniverSheetsConditionalFormattingPreset(),
    UniverSheetsDataValidationPreset(),
    UniverSheetsDrawingPreset({ collaboration: false }),
    UniverSheetsFilterPreset(),
    UniverSheetsFindReplacePreset(),
    UniverSheetsHyperLinkPreset(),
    UniverSheetsNotePreset(),
    UniverSheetsSortPreset(),
  ],
})

registerExcelExtras(univerAPI)
mountGrowingGrid(univerAPI) // more rows and columns as the end of a sheet comes near (ADR-0030)
setLiveCharts(mountLiveCharts(univer, univerAPI)) // charts follow their cells (ADR-0035)
mountUndoBatching(univer)
mountDateResults(univerAPI) // =date+n shows a date (Q35)
const tools = mountDataTools(univerAPI) // Data tab: Text to Columns, Remove Duplicates, Clean up
univerAPI.createWorkbook({ name: 'Untitled', locale: LocaleType.EN_US }) // new workbooks default to zhCN, which also changes number-format names (dddd, AM/PM)
const assistant = mountAssistant(univerAPI, document.getElementById('assistant')!, tools)
mountProtection(univerAPI) // Data tab: Protect (ADR-0040)
mountUpdates() // Help > Check for updates (ADR-0045)
window.awesomesheet.file.onMenu((a) => {
  if (a.type !== 'language') return
  void (async () => {
    if (a.code !== 'en-US') univerAPI.loadLocales(localeId(a.code), await languagePack(a.code))
    univerAPI.setLocale(localeId(a.code))
  })()
})
// light or dark, as View > Appearance or Windows says (ADR-0043)
const dark = window.matchMedia('(prefers-color-scheme: dark)')
univerAPI.toggleDarkMode(dark.matches)
dark.addEventListener('change', (e) => univerAPI.toggleDarkMode(e.matches))
const outline = mountOutline(univerAPI) // Data > Group (ADR-0042)
const doc = mountDocument(univerAPI, () => { assistant.reset(); documentReplaced() }, documentSaved, async () => { await enforceAll(univerAPI); outline.refresh() }, (mode, name) => void openPrintDialog(univerAPI, mode, name)) // File > Print (ADR-0041)
setFileProvider(() => doc.state.path) // saved Get data connections belong to the file (ADR-0039)
setFolderOpener((folder) => doc.openFrom(folder)) // Data > Get data > Open from OneDrive / Google Drive

// Test hook: only available when the app is started with AWESOMESHEET_DEBUG=1.
if (window.awesomesheet.debug) {
  Object.assign(window, { __univer: univerAPI, __doc: doc, __tools: tools })
}
