/** Fixed expert instructions compose and restore through the native Agent Preset registry. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { PERSONA_PREFIX_SECTION, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { agentOn, declare, harness } from '../../../preset/agent-preset-registry/tests/harness.ts'
import { bindExpertPresets } from '../src/expert-presets.ts'

it('restores literal instructions and roster restrictions from a fixed native preset after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'expert-presets-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const snapshots = join(root, 'presets')
  const persona = 'Keep {{project}} and {{unknown}} literally.'
  const first = await harness()
  let preset: string
  try {
    await declare(first, { id: 'standard', plugins: [] })
    const select = bindExpertPresets(first, snapshots)
    const signal = new AbortController().signal
    preset = await select(first.agentPresets, 'standard', persona, signal)
    expect(await select(first.agentPresets, 'standard', persona, signal)).toBe(preset)
  } finally { await first.fiber.dispose() }

  const restarted = await harness()
  onTestFinished(() => restarted.fiber.dispose())
  await declare(restarted, { id: 'standard', plugins: [] })
  bindExpertPresets(restarted, snapshots)
  restarted.tools.register(defineTool({
    name: 'summon_expert', description: 'Summon an expert',
    parameters: {}, output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    async execute() { return 'summoned' },
  }))
  const child = await agentOn(restarted, 'expert-child', preset)
  const assembly = await restarted.systemPrompt.assemble({ scope: child, agent: child })
  expect(assembly.sections.find(value => value.name === PERSONA_PREFIX_SECTION)?.interpolate).toBe(false)
  expect(renderPrompt(assembly)).toContain(persona)
  expect(child.ctx.tools.get('summon_expert', child)).toBeUndefined()
  const parent = await agentOn(restarted, 'expert-parent')
  expect(parent.ctx.tools.get('summon_expert', parent)).toBeDefined()
  expect(renderPrompt(await restarted.systemPrompt.assemble({ scope: parent, agent: parent }))).not.toContain(persona)
})
