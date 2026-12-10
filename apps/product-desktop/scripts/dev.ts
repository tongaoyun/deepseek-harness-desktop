/** Product assembly launches the official Electron shell and dsh Desktop profile. */
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { productDevelopmentEnvironment } from './environment.ts'

const root = fileURLToPath(new URL('../../..', import.meta.url))
const extension = {
  DSH_DESKTOP_EXTENSION: pathToFileURL(createRequire(import.meta.url).resolve('@deepseek-harness/product-desktop')).href,
  DSH_DESKTOP_ASSEMBLY_MANIFEST: fileURLToPath(import.meta.resolve('@deepseek-harness/product-desktop/assembly.json')),
}
process.chdir(root)
Object.assign(process.env, productDevelopmentEnvironment(root, process.env), extension, {
  DSH_DESKTOP_EXTENSION_ENV: JSON.stringify(extension),
})
await import('../../desktop/scripts/dev.ts')
