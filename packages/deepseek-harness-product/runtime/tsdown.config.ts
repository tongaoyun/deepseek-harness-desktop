import { defineConfig } from 'tsdown'
import { cleanProductOutputs } from '../build-outputs.ts'

export default defineConfig(({ env }) => env?.DSH_BUILD_FACE === 'client' ? [] : {
  entry: ['lib/types/index.js', 'lib/types/credentials.js', 'lib/types/company-content.js', 'lib/types/inference-default.js'],
  outDir: 'lib', format: ['esm'], platform: 'node', target: 'es2024',
  fixedExtension: false, dts: false, clean: cleanProductOutputs(import.meta.dirname),
})
