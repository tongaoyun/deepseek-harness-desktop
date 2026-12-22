/** Launch the official Electron shell with the product extension and isolated state. */
import { fileURLToPath } from 'node:url'
import { productDevelopmentEnvironment } from './environment.ts'

const root = fileURLToPath(new URL('../../..', import.meta.url))
process.chdir(root)
Object.assign(process.env, productDevelopmentEnvironment(root, process.env), {
  DSH_DESKTOP_EXTENSION: '@deepseek-harness/product-desktop',
})
await import('../../desktop/scripts/dev.ts')
