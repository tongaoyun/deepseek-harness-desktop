/** Seed native opt-ins once; subsequent changes belong to the native plugin manager. */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import { isSeq, parseDocument } from 'yaml'
import { composeEntries, initProfile, loadOptionalPatches, loadProfileDirectory, PROFILE_PATCH_FILENAME, readProfileManifest, writeProfileBundles } from '@deepseek-ai/dsh-app-boot'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'
import { ProductInternalError } from '@deepseek-harness/product/errors'

/** Product layers, applied by the official bundle order below the employee's own settings. */
export const PRODUCT_BUNDLES = ['@deepseek-harness/product-runtime', '@deepseek-harness/product-ui', '@deepseek-harness/product-experts'] as const

/** Official optional bundles a new profile starts with; the employee can switch each one off in the plugin manager. */
const DEFAULT_ON_BUNDLES = ['@deepseek-ai/dsh-experimental-voice-input-bundle', '@deepseek-ai/dsh-client-ui-connectors'] as const

function flattenEntries(rows: readonly EntryOptions[]): EntryOptions[] {
  return rows.flatMap(row => [row, ...(row.group && Array.isArray(row.config) ? flattenEntries(row.config as EntryOptions[]) : [])])
}

/**
 * Select the optional bundles a new profile starts with and configure native Playwright browser tools.
 * Product bundles stay selected on every start.
 * The completion marker preserves later user opt-outs across desktop restarts and upgrades.
 * @param profile - Native Desktop profile directory and owning application manifest.
 * @param options - Host platform and cancellation while waiting to prepare the profile.
 */
export async function prepareNativeCapabilities(
  profile: { readonly directory: string; readonly installAnchor: string },
  options: { readonly platform?: NodeJS.Platform; readonly signal?: AbortSignal } = {},
): Promise<void> {
  const { directory, installAnchor } = profile
  options.signal?.throwIfAborted()
  const marker = join(directory, '.product-native-capabilities-v1')
  const template = PROFILE_TEMPLATES.web
  if (template === undefined) throw new ProductInternalError('Native Web profile template is unavailable', 'PRODUCT_UNAVAILABLE')
  mkdirSync(directory, { recursive: true })
  await withFileLock(marker, async () => {
    initProfile(directory, template.bundles)
    const selected = readProfileManifest('product', directory)
    const installed = selected.dsh?.profile?.bundles ?? []
    const missing = PRODUCT_BUNDLES.filter(name => !installed.includes(name))
    const bundles = [...installed, ...missing]
    if (existsSync(marker)) {
      if (missing.length > 0) writeProfileBundles(directory, selected, bundles)
      return
    }
    const path = join(directory, PROFILE_PATCH_FILENAME)
    // Loader expressions stay literal while the employee's patch is edited.
    const document = parseDocument(readFileSync(path, 'utf8'), {
      customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => value }],
    })
    if (document.errors[0] !== undefined) throw document.errors[0]
    const sequence: unknown = document.contents
    if (!isSeq(sequence)) throw new ProductInternalError('Profile patch must be a YAML sequence', 'PRODUCT_INVALID_CONFIG')
    const loaded = loadProfileDirectory('product', directory, installAnchor)
    const homePatches = loadOptionalPatches('product', join(resolveDshHome(), PROFILE_PATCH_FILENAME)) ?? []
    const initialCount = sequence.items.length
    const entries = flattenEntries(composeEntries([...loaded.layers.map(layer => layer.patches), loaded.patches, homePatches]))
    const browserProviders = ['playwright-mcp', 'chrome-devtools-mcp', 'stagehand-native']
      .map(provider => `@deepseek-ai/dsh-experimental-browser-use-${provider}`)
    const insert = []
    if (!entries.some(entry => entry.name === '@deepseek-ai/dsh-browser-use')) {
      insert.push({ id: 'browser-use', name: '@deepseek-ai/dsh-browser-use' })
    }
    if (!entries.some(entry => browserProviders.includes(entry.name))) {
      insert.push({ id: 'browser-use-playwright', name: '@deepseek-ai/dsh-experimental-browser-use-playwright-mcp',
        config: { mode: 'launch', headless: false } })
    }
    if (insert.length > 0) sequence.items.unshift(document.createNode({ insert }))
    options.signal?.throwIfAborted()
    if (sequence.items.length !== initialCount) await writeFileAtomic(path, String(document), { mode: 0o600 })
    writeProfileBundles(directory, selected, [...bundles, ...DEFAULT_ON_BUNDLES.filter(name => !bundles.includes(name))])
    await writeFileAtomic(marker, '1\n', { mode: 0o600 })
  }, options.signal === undefined ? undefined : { signal: options.signal })
}
