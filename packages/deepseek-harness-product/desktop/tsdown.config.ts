import { defineConfig } from 'tsdown'
import { cleanProductOutputs } from '../build-outputs.ts'

export default defineConfig(({ env }) => env?.DSH_BUILD_FACE === 'client' ? [] : [{
  entry: ['lib/types/index.js'], outDir: 'lib', format: ['esm'], platform: 'node', target: 'es2024',
  fixedExtension: false, dts: false, clean: cleanProductOutputs(import.meta.dirname),
  deps: { neverBundle: ['electron'] },
}, {
  // Sandboxed preload scripts can require only Electron.
  entry: ['lib/types/preload.js'], outDir: 'lib', format: ['cjs'], platform: 'node', target: 'es2024',
  fixedExtension: true, dts: false, clean: false,
  deps: { neverBundle: ['electron'], alwaysBundle: [/^(?!electron$)/u] },
}])
