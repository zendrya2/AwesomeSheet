// Light or dark (View > Appearance, ADR-0043). Electron's theme drives the menus, the title bar and the page's
// prefers-color-scheme, which the grid and the app's styles follow.
import { nativeTheme } from 'electron'
import { readSettings, writeSetting } from './settings'

export type Theme = 'system' | 'light' | 'dark'
export const THEMES: [Theme, string][] = [['system', 'Same as &Windows'], ['light', '&Light'], ['dark', '&Dark']]

export function currentTheme(): Theme {
  const theme = readSettings().theme
  return theme === 'light' || theme === 'dark' ? theme : 'system'
}

export const applyTheme = (theme: Theme = currentTheme()): void => { nativeTheme.themeSource = theme }

export function chooseTheme(theme: Theme): void {
  writeSetting('theme', theme)
  applyTheme(theme)
}

/** The colour a window shows before the page is painted. */
export const windowColor = (): string => (nativeTheme.shouldUseDarkColors ? '#1e1f22' : '#ffffff')
