// The language of the spreadsheet's menus and dialogs (View > Language, ADR-0044).
import { isLanguage } from '../shared/languages.ts'
import { readSettings, writeSetting } from './settings'

export function currentLanguage(): string {
  const code = readSettings().language
  return isLanguage(code) ? code : 'en-US'
}

export const chooseLanguage = (code: string): void => writeSetting('language', code)
