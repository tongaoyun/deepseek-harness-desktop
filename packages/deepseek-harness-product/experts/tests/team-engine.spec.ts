/* oxlint-disable -- Imported community source keeps its upstream style. */
import type { StartExpert } from '../src/expert-personas.ts'
import { SessionId } from '@deepseek-ai/dsh-session'
import { TEST_TEAMS } from './fixtures/teams.ts'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { MessageId } from '@deepseek-ai/dsh-llm'
import { requireAgentTeam, createTeamDispatcher, blocksNativeDelegation, nativeTeamMemberName } from '../src/team-engine.ts'

import { createNativeTeam as native, createTeamAgent, nativeTeamMember } from './native-team.ts'
import { createTestContext } from './context.ts'

describe('专家团运行引擎能力分流', () => {
  it('requires the official service and an enabled session', async () => {
    const agent = await createTeamAgent()
    const ctx = createTestContext({ get: () => undefined })
    expect(() => requireAgentTeam(ctx, agent, 'en')).toThrow('Agent Team is unavailable')
    const { service } = native()
    service.isEnabled.mockReturnValue(false)
    const host = createTestContext({ get: () => service })
    expect(() => requireAgentTeam(host, agent, 'en')).toThrow('Enable Agent Team')
  })
  it('只拦截本插件队友的递归委派，不影响通信和主理人', async () => {
    const { subagents } = native()
    const agent = await createTeamAgent()
    expect(blocksNativeDelegation(subagents, agent, 'subagent')).toBe(false)
    subagents.namesOf.mockReturnValue({ self: `agency-${'a'.repeat(20)}`, parent: 'lead' })
    for (const tool of ['summon_expert', 'subagent', 'subagent_fork', 'workflow']) {
      expect(blocksNativeDelegation(subagents, agent, tool)).toBe(true)
    }
    expect(blocksNativeDelegation(subagents, agent, 'send_message')).toBe(false)
  })
  it('按当前智能体作用域检测工具，不能误读全局工具表', async () => {
    const { service } = native()
    const get = vi.fn((_name: string, scope?: unknown) => scope === agent ? {} : undefined)
    const agent = await createTeamAgent(createTestContext({ get: (key: string) => key === 'tools' ? { get } : undefined }))
    const ctx = createTestContext({ get: (key: string) => key === 'agentTeams' ? service : undefined })
    expect(requireAgentTeam(ctx, agent, 'en')).toBe(service)
    expect(get).toHaveBeenCalledWith('wait_agent', agent)
  })
  it('requires Agent Team tools in the session scope', async () => {
    const { service } = native()
    const ctx = createTestContext({ get: () => service })
    const agent = await createTeamAgent()
    expect(() => requireAgentTeam(ctx, agent, 'en')).toThrow('Agent Team tools are unavailable')
  })
})

describe('原生专家团启动语义', () => {
  let dispatchNativeTeam: ReturnType<typeof createTeamDispatcher>
  const personas: string[] = []
  const startExpert: StartExpert = (persona, start) => { personas.push(persona); return start(SessionId('reserved-child')) }
  beforeEach(() => { personas.length = 0; dispatchNativeTeam = createTeamDispatcher() })
  const team = TEST_TEAMS[0]
  const input = async () => ({
    team, revision: 1, task: '评审现有方案', enabled: team.members.map(m => m.expertSlug),
    experts: team.members.map(m => ({ slug: m.expertSlug, name: m.expertSlug, nameEn: m.expertSlug, division: 'engineering', divisionZh: '工程', description: '', descriptionEn: '', emoji: '', custom: false })),
    startExpert, readPersona: async () => 'fixed expert instructions', agent: await createTeamAgent(), provider: 'spawn', signal: new AbortController().signal,
  })
  it('limits overlapping dispatch to its owning plugin and releases admission after settlement', async () => {
    const first = native(), second = native()
    const args = await input()
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<string>()
    const pending = dispatchNativeTeam({ ...args, ...first, readPersona: async () => {
      entered.resolve()
      return release.promise
    } })
    onTestFinished(async () => { release.resolve('fixed expert instructions'); await pending })
    await entered.promise
    await expect(dispatchNativeTeam({ ...args, ...first })).rejects.toThrow('正在创建专家团')
    expect(first.service.createTask).not.toHaveBeenCalled()
    const other = createTeamDispatcher()
    await expect(other({ ...args, ...second })).resolves.toMatchObject({ dispatch: { started: 3 } })
    release.resolve('fixed expert instructions')
    await expect(pending).resolves.toMatchObject({ dispatch: { started: 3 } })
    await expect(dispatchNativeTeam({ ...args, ...first })).resolves.toMatchObject({ dispatch: { started: 0 } })
  })
  it('英文环境使用英文显示名，同时保留稳定队友标识', async () => {
    const { service, subagents } = native()
    const args = await input()
    args.experts = args.experts.map(expert => ({ ...expert, name: '中文专家', nameEn: 'Expert' }))
    const report = await dispatchNativeTeam({ ...args, service, subagents, locale: 'en' })
    expect(subagents.startActivation.mock.calls[0][0].label).toBe('Expert')
    expect(subagents.startActivation.mock.calls[0][0].name).toMatch(/^agency-[0-9a-f]{20}$/u)
    expect(report.dispatch.members[0].expert).toBe('Expert')
    expect(report.team).toEqual(args.team)
    expect(report.coordinator).not.toMatch(/[\u3400-\u9fff]/u)
    expect(service.createTask.mock.calls[0][1].subject).toContain(args.team.name)
  })
  it('创建队友与任务，报告启动状态而非虚构完成结果', async () => {
    const { service, subagents } = native()
    const result = await dispatchNativeTeam({ ...await input(), service, subagents, maxDepth: 2 })
    expect(subagents.startActivation).toHaveBeenCalledTimes(3)
    expect(subagents.startActivation.mock.calls.every(([request]) => request.maxDepth === 2)).toBe(true)
    expect(service.createTask).toHaveBeenCalledTimes(3)
    expect(result.dispatch.started).toBe(3)
    expect(personas[0]).toBe('fixed expert instructions')
    expect(subagents.startActivation.mock.calls[0][0].childId).toBe('reserved-child')
    expect(subagents.startActivation.mock.calls[0][0].prompt).toContainEqual({ type: 'text', text: expect.stringContaining('本次任务编号') })
    expect(JSON.stringify(subagents.startActivation.mock.calls[0][0].prompt)).not.toContain('fixed expert instructions')
    expect(result.instruction).toContain('wait_agent')
  })
  it('读取专家期间团队被编辑时，任务和队友仍使用本次冻结的团队', async () => {
    const { service, subagents } = native()
    const args = { ...await input(), team: structuredClone(team) }
    const captured = structuredClone(args.team)
    const persona = Promise.withResolvers<string>()
    const pending = dispatchNativeTeam({ ...args, service, subagents, readPersona: () => persona.promise })
    args.team.id = 'team-custom-replacement'
    args.team.name = '另一个专家团'
    persona.resolve('fixed expert instructions')
    const result = await pending
    expect(result.team).toEqual(captured)
    expect(service.createTask.mock.calls.map(call => call[1].subject)).toEqual(
      captured.members.map(member => `${captured.name}：${member.expertSlug}`),
    )
    expect(subagents.startActivation.mock.calls.map(call => call[0].name)).toEqual(
      captured.members.map(member => nativeTeamMemberName(captured.id, member.expertSlug, member.expertSha256!, 'fixed expert instructions')),
    )
    expect({ team: result.team.id, tasks: service.createTask.mock.calls.map(call => call[1].subject),
      members: result.dispatch.members.map(member => member.name) }).toMatchSnapshot()
  })
  it('创建失败只报告失败，不重复走普通路径', async () => {
    const { service, subagents } = native()
    subagents.startActivation.mockRejectedValue(new Error('名额已满'))
    const result = await dispatchNativeTeam({ ...await input(), service, subagents })
    expect(result.dispatch.started).toBe(0)
    expect(result.dispatch.members.every(m => m.status === 'failed' && m.error.includes('名额已满'))).toBe(true)
    expect(service.updateTask).toHaveBeenCalledTimes(3)
    expect(result.dispatch.members.every(m => m.taskId === undefined)).toBe(true)
  })
  it('同一专家队友空闲时复用，运行中不重复派发', async () => {
    const { service, subagents, members } = native()
    const args = { ...await input(), service, subagents }
    await dispatchNativeTeam(args)
    const busy = await dispatchNativeTeam(args)
    expect(busy.dispatch.started).toBe(0)
    members.splice(0, members.length, ...members.map(member => ({ ...member, activity: 'inactive' as const })))
    const reused = await dispatchNativeTeam(args)
    expect(reused.dispatch.started).toBe(3)
    expect(subagents.startActivation).toHaveBeenCalledTimes(3)
    expect(subagents.sendMessage).toHaveBeenCalledTimes(3)
  })
  it.each(['package', 'preset'] as const)('starts a fresh teammate when its %s changes', async change => {
    const { service, subagents, members } = native()
    const args = { ...await input(), team: structuredClone(team), service, subagents }
    const first = await dispatchNativeTeam(args)
    members.splice(0, members.length, ...members.map(member => ({ ...member, activity: 'inactive' as const })))
    const updated = args.team.members[0]
    const readPersona = async (expert: { slug: string }) =>
      change === 'preset' && expert.slug === updated.expertSlug ? 'expert-updated-preset' : 'fixed expert instructions'
    if (change === 'package') {
      updated.expertSha256 = 'b'.repeat(64)
      updated.expertVersion = `0.0.0-${'b'.repeat(56)}`
    }
    const second = await dispatchNativeTeam({ ...args, readPersona })
    expect(second.dispatch.started).toBe(3)
    expect(second.dispatch.members[0].name).not.toBe(first.dispatch.members[0].name)
    expect(second.dispatch.members.slice(1).map(member => member.name)).toEqual(first.dispatch.members.slice(1).map(member => member.name))
    expect(subagents.startActivation).toHaveBeenCalledTimes(4)
    expect(subagents.sendMessage).toHaveBeenCalledTimes(2)
  })
  it.each(['one-shot', 'external'] as const)('区分原生 %s 目录成员与可恢复专家队友', async (mode) => {
    const { service, subagents, members } = native()
    const args = await input()
    const name = nativeTeamMemberName(team.id, team.members[0].expertSlug, team.members[0].expertSha256!, 'fixed expert instructions')
    const { name: _name, mode: _mode, ...member } = nativeTeamMember(name, args.agent.id, 'inactive')
    members.push(mode === 'one-shot' ? { ...member, mode } : { ...member, mode, name })
    const result = await dispatchNativeTeam({ ...args, service, subagents })
    expect(result.dispatch.started).toBe(mode === 'one-shot' ? 3 : 2)
    expect(subagents.sendMessage).not.toHaveBeenCalled()
    if (mode === 'external') {
      expect(result.dispatch.members[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('不可恢复') })
      expect(subagents.startActivation.mock.calls.some(([request]) => request.name === name)).toBe(false)
    }
  })
  it('清理失败时保留任务编号，方便用户定位任务板', async () => {
    const { service, subagents } = native()
    subagents.startActivation.mockRejectedValue(new Error('创建失败'))
    service.updateTask.mockRejectedValue(new Error('清理失败'))
    const result = await dispatchNativeTeam({ ...await input(), service, subagents })
    expect(result.dispatch.members.every(member => member.status === 'failed' && member.taskId === '1' && member.error?.includes('清理失败'))).toBe(true)
  })
  it('取消期间保留未启动成员的启动及任务清理错误', async () => {
    const { service, subagents } = native()
    const controller = new AbortController()
    const start = new Error('start failed')
    const cleanup = new Error('cleanup failed')
    subagents.startActivation.mockImplementation(async () => {
      await Promise.resolve()
      controller.abort()
      throw start
    })
    service.updateTask.mockRejectedValueOnce(cleanup)
    await expect(dispatchNativeTeam({ ...await input(), service, subagents, signal: controller.signal }))
      .rejects.toMatchObject({ code: 'EXPERT_CLEANUP_FAILED', cause: { errors: expect.arrayContaining([
        expect.objectContaining({ code: 'EXPERT_CLEANUP_FAILED', cause: expect.objectContaining({ errors: [start, cleanup] }) })]) } })
    expect(service.updateTask).toHaveBeenCalledTimes(service.createTask.mock.calls.length)
    expect(subagents.interrupt).not.toHaveBeenCalled()
  })
  it('启动前取消不创建任何队友', async () => {
    const { service, subagents } = native()
    await expect(dispatchNativeTeam({ ...await input(), service, subagents, signal: AbortSignal.abort() })).rejects.toThrow()
    expect(subagents.startActivation).not.toHaveBeenCalled()
  })
  it.each([false, true])('启动中取消会中断队友并按原版本清理任务，版本冲突=%s', async (conflict) => {
    const { service, subagents } = native()
    const args = await input()
    const controller = new AbortController()
    subagents.startActivation.mockImplementation(async (request) => {
      await Promise.resolve()
      controller.abort()
      const member = nativeTeamMember(request.name!, request.parent.id)
      return { childId: member.id, name: request.name!, messageId: MessageId('native-message'), result: Promise.resolve({ stopReason: 'completed' as const, output: [] }), dispose: async () => {} }
    })
    if (conflict) service.updateTask.mockRejectedValueOnce(new Error('stale revision'))
    const cancelled = dispatchNativeTeam({ ...args, service, subagents, signal: controller.signal })
    if (conflict) await expect(cancelled).rejects.toMatchObject({ name: 'ExpertError', code: 'EXPERT_CLEANUP_FAILED', cause: expect.any(AggregateError) })
    else await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    expect(subagents.listDescendants).toHaveBeenCalledTimes(1)
    expect(service.updateTask).toHaveBeenCalledTimes(service.createTask.mock.calls.length)
    expect(service.updateTask).toHaveBeenCalledWith(args.agent, { taskId: '1', expectedRevision: 1, action: 'delete' })
    expect(subagents.interrupt.mock.calls.length).toBe(subagents.startActivation.mock.calls.length)
    expect(subagents.interrupt).toHaveBeenCalled()
    await expect(dispatchNativeTeam({ ...args, ...native() })).resolves.toMatchObject({ dispatch: { started: 3 } })
  })
})
