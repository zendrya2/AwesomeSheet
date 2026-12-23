// The translations Univer ships, loaded only for the language that is chosen (ADR-0044).
import { LocaleType, merge } from '@univerjs/presets'
import type { ILanguagePack } from '@univerjs/core'

const FILES = import.meta.glob<{ default: ILanguagePack }>([
  '/node_modules/@univerjs/preset-sheets-*/lib/es/locales/*.js',
  '!**/{en-US,ar-SA,fa-IR}.js',
])

/** 'de-DE' is 'deDE' to Univer. */
export const localeId = (code: string): LocaleType => code.replace('-', '') as LocaleType

export async function languagePack(code: string): Promise<ILanguagePack> {
  const loaders = Object.entries(FILES).filter(([file]) => file.endsWith(`/${code}.js`)).map(([, load]) => load())
  return merge({}, ...(await Promise.all(loaders)).map((m) => m.default)) as ILanguagePack
}
