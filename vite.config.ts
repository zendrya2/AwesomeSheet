import { defineConfig } from 'vite'
import electron from 'vite-plugin-electron/simple'

// Main + preload are built to dist-electron/, the renderer to dist/ (see ADR-0008).
export default defineConfig({
  plugins: [
    electron({
      main: {
        entry: 'src/main/main.ts',
        // node-llama-cpp ships native binaries and is ESM-only (loaded via import()); exceljs/jszip/papaparse are
        // CJS libraries with dynamic requires. All are kept out of the bundle and shipped as node_modules.
        vite: { build: { outDir: 'dist-electron', rolldownOptions: { external: ['node-llama-cpp', 'exceljs', 'jszip', 'papaparse'] } } },
      },
      preload: {
        input: 'src/preload/preload.ts',
        vite: { build: { outDir: 'dist-electron' } },
      },
    }),
  ],
})
