/** Seed native opt-ins once; subsequent changes belong to the native plugin manager. */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { composeEntries, flattenProfileEntries, parseProfilePatchDocument, initProfile, loadOptionalPatches, loadProfileDirectory, PROFILE_PATCH_FILENAME, readProfileManifest, writeProfileBundles } from '@deepseek-ai/dsh-app-boot'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import { PROFILE_TEMPLATES } from '@deepseek-ai/dsh-official-bundles'

/**
 * Enable the shipped CUA and voice bundles and configure native Playwright browser tools.
 * The completion marker preserves later user opt-outs across desktop restarts and upgrades.
 * @param profile - Native Desktop profile directory and owning application manifest.
 * @param options - Host platform and cancellation while waiting to prepare the profile.
 */
export async function prepareNativeCapabilities(
  profile: { readonly directory: string; readonly installAnchor: string },
  options: { readonly platform?: NodeJS.Platform; readonly signal?: AbortSignal } = {},
): Promise<void> {
  const { directory, installAnchor } = profile
  const platform = options.platform ?? process.platform
  options.signal?.throwIfAborted()
  const marker = join(directory, '.product-native-capabilities-v1')
  const template = PROFILE_TEMPLATES.web
  if (template === undefined) throw new Error('Native Web profile template is unavailable')
  mkdirSync(directory, { recursive: true })
  await withFileLock(marker, async () => {
    initProfile(directory, template.bundles)
    if (existsSync(marker)) return
    const path = join(directory, PROFILE_PATCH_FILENAME)
    const { document, sequence } = parseProfilePatchDocument(readFileSync(path, 'utf8'))
    const loaded = loadProfileDirectory('product', directory, installAnchor)
    const homePatches = loadOptionalPatches('product', join(resolveDshHome(), PROFILE_PATCH_FILENAME)) ?? []
    const manifest = readProfileManifest('product', directory)
    const bundles = [...manifest.dsh?.profile?.bundles ?? []]
    const additions = ['@deepseek-ai/dsh-experimental-voice-input-bundle',
      ...platform === 'darwin' ? ['@deepseek-ai/dsh-cua-bundle'] : []]
    for (const name of additions) if (!bundles.includes(name)) bundles.push(name)
    const entries = flattenProfileEntries(composeEntries([...loaded.layers.map(layer => layer.patches), loaded.patches, homePatches]))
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
    if (platform === 'darwin' && !loaded.patches.some(patch => patch.id === 'agent-preset-registry' && patch.config !== undefined)) {
      sequence.items.unshift(document.createNode({ id: 'agent-preset-registry', config: { default: 'ptc' } }))
    }
    options.signal?.throwIfAborted()
    await writeFileAtomic(path, String(document), { mode: 0o600 })
    writeProfileBundles(directory, manifest, bundles)
    await writeFileAtomic(marker, '1\n', { mode: 0o600 })
  }, options.signal === undefined ? undefined : { signal: options.signal })
}
