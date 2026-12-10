import { defineConfig } from 'tsdown'
import { cleanProductOutputs } from '../build-outputs.ts'

export default defineConfig(({ env }) => env?.DSH_BUILD_FACE === 'client' ? [] : {
  entry: ['lib/types/index.js'], outDir: 'lib', format: ['esm'], platform: 'node', target: 'es2024',
  fixedExtension: false, dts: false, clean: cleanProductOutputs(import.meta.dirname),
  deps: { neverBundle: ['electron'] },
})
