// The languages the spreadsheet's own menus and dialogs can use (ADR-0044). Right-to-left languages are left out:
// the grid does not lay sheets out right to left.
export const LANGUAGES: readonly (readonly [code: string, name: string])[] = [
  ['en-US', 'English'], ['ca-ES', 'Català'], ['de-DE', 'Deutsch'], ['es-ES', 'Español'], ['fr-FR', 'Français'],
  ['id-ID', 'Bahasa Indonesia'], ['it-IT', 'Italiano'], ['ja-JP', '日本語'], ['ko-KR', '한국어'], ['pl-PL', 'Polski'],
  ['pt-BR', 'Português (Brasil)'], ['ru-RU', 'Русский'], ['sk-SK', 'Slovenčina'], ['vi-VN', 'Tiếng Việt'],
  ['zh-CN', '简体中文'], ['zh-TW', '繁體中文（台灣）'], ['zh-HK', '繁體中文（香港）'],
]

export const isLanguage = (code: unknown): code is string => LANGUAGES.some(([c]) => c === code)
