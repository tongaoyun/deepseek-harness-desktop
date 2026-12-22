/** Expert instructions reach exactly the reserved child, survive a resume and disappear with a failed start. */
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { expect, it, onTestFinished, vi } from 'vitest'
import { bindExpertPersonas } from '../src/expert-personas.ts'
import { partial } from './context.ts'

async function directory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'expert-personas-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return join(root, 'personas')
}

function host(): Context {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  return ctx
}

function child(id: string, origin = 'subagent') {
  const release = vi.fn()
  const section = vi.fn((_section: { text: string }) => release)
  const restrict = vi.fn((_rule: { deny: string[] }) => release)
  const agent = partial<Agent>({ id, session: { header: { origin } },
    ctx: { systemPrompt: { section, getSectionOrder: () => 1 }, tools: { restrict } } })
  return { agent, section, restrict, release }
}

it('gives the reserved child its instructions and hides the roster tools', async () => {
  const ctx = host()
  const start = bindExpertPersonas(ctx, await directory())
  await start('只评审代码', async (id) => {
    const expert = child(id), other = child('another-child'), main = child(id, 'user')
    for (const { agent } of [expert, other, main]) await ctx.serial('agent/created', { agent, source: 'startup' })
    expect(expert.section.mock.calls.map(([section]) => section.text)).toEqual(['只评审代码'])
    expect(expert.restrict.mock.calls[0]?.[0].deny).toContain('summon_expert')
    expect(other.section).not.toHaveBeenCalled()
    expect(main.section).not.toHaveBeenCalled()
  })
})

it('restores instructions for a child resumed by a later Host', async () => {
  const root = await directory()
  const id = await bindExpertPersonas(host(), root)('固定说明', async childId => childId)
  const next = host()
  bindExpertPersonas(next, root)
  const resumed = child(id)
  await next.serial('agent/created', { agent: resumed.agent, source: 'resume' })
  expect(resumed.section.mock.calls[0]?.[0].text).toBe('固定说明')
  await next.fiber.dispose()
  expect(resumed.release).toHaveBeenCalledTimes(2)
})

it('starts concurrent experts in request order and removes the instructions of a failed start', async () => {
  const root = await directory()
  const start = bindExpertPersonas(host(), root)
  const order: string[] = []
  const results = await Promise.allSettled(['a', 'b', 'c'].map(name => start(name, async () => {
    order.push(name)
    if (name === 'b') throw new Error('start failed')
  })))
  expect(order).toEqual(['a', 'b', 'c'])
  expect(results.map(result => result.status)).toEqual(['fulfilled', 'rejected', 'fulfilled'])
  expect(await readdir(root)).toHaveLength(2)
})
