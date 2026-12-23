import { app } from 'electron'

/**
 * Test hooks (debug IPC, dialog overrides, catalog overrides) exist only when AWESOMESHEET_DEBUG=1 AND the app
 * is not a packaged release (tests of the packaged build also set AWESOMESHEET_ALLOW_DEBUG_PACKAGED=1).
 */
export const isTestMode = (): boolean =>
  process.env.AWESOMESHEET_DEBUG === '1' && (!app.isPackaged || process.env.AWESOMESHEET_ALLOW_DEBUG_PACKAGED === '1')
