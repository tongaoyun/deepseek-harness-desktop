import { defineConfig } from 'tsdown'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { cleanProductOutputs } from '../build-outputs.ts'

const require = createRequire(import.meta.url)
const zodLicense = readFileSync(require.resolve('zod/package.json').replace(/package\.json$/u, 'LICENSE'), 'utf8')

/** Bundle the product boundary for Electron's main process and preload. */
export default defineConfig(({ env }) => env?.DSH_BUILD_FACE === 'client' ? [] : [{
  cwd: import.meta.dirname,
  entry: ['lib/types/auth-screen.js', 'lib/types/index.js', 'lib/types/protocol.js', 'lib/types/bridge.js', 'lib/types/dingtalk-auth.js', 'lib/types/errors.js', 'lib/types/company-team.js', 'lib/types/content-categories.js', 'lib/types/content-paths.js', 'lib/types/agent-spec.js', 'lib/types/content-files.js', 'lib/types/library.js', 'lib/types/connectors.js', 'lib/types/host-channel.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: cleanProductOutputs(import.meta.dirname),
}, {
  // The AI publication skill copies this self-contained artifact into sparse checkouts.
  cwd: import.meta.dirname,
  entry: ['lib/types/company-content.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
  deps: { alwaysBundle: ['zod', '@deepseek-ai/dsh-error'] },
  banner: `/*! Bundled zod:\n${zodLicense}*/`,
}])
