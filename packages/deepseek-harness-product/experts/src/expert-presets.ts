/** Resolve fixed expert instructions through the official preset registry, including on cold resume. */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { AgentPresetRegistry, PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import { contentDirectory, hasFileCode, installContentTree, readContentTree } from '@deepseek-harness/product/content-files'
import { z } from 'zod'

const payloadSchema = z.object({ base: z.string().min(1).nullable(), persona: z.string().min(1) }).strict()
type PresetSource = z.infer<typeof payloadSchema>
const presetModule = new URL(import.meta.url.endsWith('.ts') ? './expert-preset.ts' : './expert-preset.js', import.meta.url).href
const tree = { metadata: 'preset.json' }

function presetId(document: string): string {
  return `expert-${createHash('sha256').update(document).digest('hex')}`
}

/**
 * Bind employee-owned definitions to native composition and restoration.
 * @param ctx Plugin lifecycle and restore event owner.
 * @param root Employee-owned directory for immutable preset snapshots, when signed in.
 * @returns Registers the exact expert composition and returns its id.
 */
export function bindExpertPresets(ctx: Context, root: string | undefined) {
  const pending = new Map<string, Promise<void>>()
  const register = (presets: AgentPresetRegistry, id: string, source: PresetSource): Promise<void> => {
    const current = pending.get(id)
    if (current !== undefined) return current
    const definition: PresetDefinition = {
      id, selectable: false, defaultable: false,
      plugins: [{ name: presetModule, config: { persona: source.persona } }],
    }
    const operation = (async () => {
      const remove = await presets.register(source.base === null ? definition : presets.derive(source.base, definition))
      try { ctx.effect(() => remove, 'expert-preset') }
      catch (error) { await remove(); throw error }
    })()
    pending.set(id, operation)
    void operation.catch(() => { pending.delete(id) })
    return operation
  }
  const read = async (id: string): Promise<PresetSource> => {
    if (root === undefined) throw new Error('Expert preset storage is unavailable')
    await contentDirectory(root)
    const { files, metadata } = await readContentTree(join(root, id), tree)
    const source = payloadSchema.parse(metadata)
    if (Object.keys(files).length > 0 || presetId(JSON.stringify(source)) !== id) throw new Error('Expert preset snapshot is damaged')
    return source
  }
  if (root !== undefined) ctx.on('agent-preset/restore-definition', async id => {
    if (!/^expert-[a-f0-9]{64}$/u.test(id)) return
    const presets = ctx.get('agentPresets')
    if (presets === undefined) return
    let source: PresetSource
    try { source = await read(id) }
    catch (error) { if (hasFileCode(error, 'ENOENT')) return; throw error }
    await register(presets, id, source)
  })
  return async (presets: AgentPresetRegistry, base: string | null, persona: string, signal: AbortSignal): Promise<string> => {
    signal.throwIfAborted()
    const source = { base, persona }
    const document = JSON.stringify(source)
    const id = presetId(document)
    if (root !== undefined) {
      await contentDirectory(root, true)
      await installContentTree(join(root, id), { ...tree, files: {}, document }, () => read(id), signal)
    }
    await register(presets, id, source)
    signal.throwIfAborted()
    return id
  }
}
