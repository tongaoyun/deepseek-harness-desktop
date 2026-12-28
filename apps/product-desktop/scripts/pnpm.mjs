/** pnpm entry handed to the official packager: every step runs unchanged, with product packages and builder settings added. */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../..')
const HOST = 'apps/desktop-host'
/** Workspace packages shipped only by the product desktop. */
export const PRODUCT_PACKAGES = ['packages/deepseek-harness-product/desktop', 'packages/deepseek-harness-product/runtime',
  'packages/deepseek-harness-product/product', 'packages/deepseek-harness-product/experts', 'packages/extensions/ui-deepseek-harness-product']

/** @param {readonly string[]} args Official pnpm arguments. @returns {string[]} The same step without the aggregate type checks that preflight owns, or using the product builder configuration. */
export function productPnpmArguments(args) {
  if (args[0] === 'run' && args[1] === 'build') return ['run', 'build:artifacts', '--stage-dsh-docs', ...args.slice(2)]
  if (args[0] === 'run' && args[1] === 'build:official') return ['run', 'build:artifacts', '--stage-dsh-docs', '--profile', 'official', ...args.slice(2)]
  const config = args.indexOf('--config')
  if (args[1] !== 'electron-builder' || config < 0) return [...args]
  return args.with(config + 1, join(root, 'apps/product-desktop/electron-builder.config.mjs'))
}

/** @param {readonly string[]} args Official pnpm arguments. @returns {string | undefined} Tarball directory when this step packs the private Desktop Host. */
export function hostPackDestination(args) {
  return args[0] === '--dir' && args[1] === HOST && args[2] === 'pack' ? args[args.indexOf('--pack-destination') + 1] : undefined
}

/**
 * Make the packed Desktop Host depend on the product, so the official dependency closure installs both.
 * @param {string} directory Directory containing the packed Host and product tarballs.
 * @returns {void}
 */
export function linkProductToHost(directory) {
  const hosts = readdirSync(directory).filter(name => /^deepseek-ai-dsh-desktop-host-.*\.tgz$/u.test(name))
  if (hosts.length !== 1) throw new Error('Expected one packed Desktop Host')
  const product = JSON.parse(readFileSync(join(root, PRODUCT_PACKAGES[0], 'package.json'), 'utf8'))
  const stage = mkdtempSync(join(tmpdir(), 'product-host-pack-'))
  try {
    const tar = args => execFileSync('tar', args, { cwd: directory, stdio: ['ignore', 'inherit', 'inherit'] })
    tar(['-xzf', hosts[0], '-C', stage])
    const path = join(stage, 'package/package.json')
    const manifest = JSON.parse(readFileSync(path, 'utf8'))
    manifest.dependencies[product.name] = product.version
    writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`)
    tar(['-czf', hosts[0], '-C', stage, 'package'])
  } finally { rmSync(stage, { recursive: true, force: true }) }
}

function pnpm(args, cwd = process.cwd()) {
  const result = spawnSync(process.execPath, [process.env.PRODUCT_PNPM_ENTRY, ...args], { cwd, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) process.exit(result.status ?? 1)
}

if (process.argv[1] === import.meta.filename) {
  const args = process.argv.slice(2)
  pnpm(productPnpmArguments(args))
  const destination = hostPackDestination(args)
  if (destination !== undefined) {
    const output = resolve(destination)
    pnpm(['-r', '--workspace-concurrency=4', ...PRODUCT_PACKAGES.map(directory => `--filter=./${directory}`),
      'pack', '--pack-destination', output], root)
    const files = new Set(readdirSync(output))
    for (const directory of PRODUCT_PACKAGES) {
      const { name, version } = JSON.parse(readFileSync(join(root, directory, 'package.json'), 'utf8'))
      const filename = `${name.replace(/^@/u, '').replace('/', '-')}-${version}.tgz`
      if (!files.has(filename)) throw new Error(`Missing packed product module: ${filename}`)
    }
    linkProductToHost(destination)
  }
}
