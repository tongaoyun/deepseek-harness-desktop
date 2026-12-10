import { createTestContext } from '../tests/context.ts'
import { TEST_TEAMS } from './fixtures/teams.ts'
import { emptyCompanySource } from '../tests/packages.ts'
import { describe, it, expect } from 'vitest'
import { createNativeTeam, createTeamAgent } from '../tests/native-team.ts'
import { Context } from '@deepseek-ai/cordis'
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'
import { apply } from './index.ts'
import AgencyAgentsRemote from './remote.ts'
import { MemorySettings } from './settings-memory.ts'
class TestSettings extends MemorySettings {
  protected async persist(
    _ns: SettingsNamespace,
    _section: Record<string, unknown>,
  ): Promise<void> {}
}

function volatileConfig(settings: TestSettings) {
  settings.register('agency-agents', (value) => value)
  const read = () => settings.get('agency-agents') as { personalLibraries?: Record<string, unknown> } | undefined
  return { personalLibraries: { get: () => read()?.personalLibraries ?? {} } }
}
describe('专家团宿主与远端集成', () => {
  it('个人团队创建、启用、主理人规则、三人委派、子会话隔离与停用', async () => {
    const settings = new TestSettings(new Context())
    settings.restore({ 'agency-agents': { personalLibraries: {} }, locale: { preference: 'zh' } })
    settings.register('locale', value => value)
    const services = new Map<string, unknown>()
    const tools = new Map<
      string,
      { execute(args: unknown, exec?: unknown): Promise<unknown> }
    >()
    const { service: native, subagents: nativeSubagents } = createNativeTeam()
    const ctx = createTestContext({
      settings,
      effect: () => () => {},
      on: () => () => {},
      inject: (_deps: unknown, callback: (ctx: unknown) => void) =>
        callback(ctx),
      reflect: {
        provide: (key: string, value: unknown) => services.set(key, value),
      },
      get: (key: string) => services.get(key),
      typert: { register: () => {} },
      tools: {
        guard: () => () => {},
        register: (tool: {
          name: string
          execute(args: unknown, exec?: unknown): Promise<unknown>
        }) => tools.set(tool.name, tool),
      },
      systemPrompt: { section: () => {} },
      subagents: nativeSubagents,
    })
    services.set('companyContent', await emptyCompanySource())
    services.set('agentPresets', { composedPreset: () => undefined, register: async () => async () => {} })
    await apply(ctx, { root: '', provider: 'spawn', divisions: ['product', 'design', 'engineering'], ...volatileConfig(settings) } as never)
    const remote = new AgencyAgentsRemote(ctx)
    expect((await remote.getTeams(new AbortController().signal)).teams).toEqual([])
    const { id: _fixtureId, ...firstDraft } = TEST_TEAMS[0]
    let memberCatalog = await remote.getCatalog(false, new AbortController().signal)
    for (let i = 0; i < 3; i++) memberCatalog = await remote.saveCustomExpert({ name: 'Reviewer ' + i, description: 'Review the task', division: 'engineering', prompt: 'Review independently and report evidence.' }, false, memberCatalog.revision)
    const members = memberCatalog.experts.map((expert, i) => ({ ...firstDraft.members[i], expertSlug: expert.slug }))
    const initial = await remote.saveTeam({ ...firstDraft, members }, false, memberCatalog.revision)
    expect(initial.teams).toHaveLength(1)
    const catalog = await remote.getCatalog(false, new AbortController().signal)
    for (const group of initial.teams) {
      for (const member of group.members) {
        expect(catalog.experts.some(expert => expert.slug === member.expertSlug && !expert.conflict)).toBe(true)
      }
    }
    const team = initial.teams[0]
    await expect(remote.exportTeam(team.id, initial.revision, new AbortController().signal)).rejects.toThrow('先发布成员专家')
    const enabled = await remote.setTeamEnabled(team.id, true, initial.revision)
    expect(enabled.enabledExperts).toEqual(
      expect.arrayContaining(team.members.map((m) => m.expertSlug)),
    )
    const invoke = async (
      name: string,
      args: unknown,
      exec?: unknown,
    ) => {
      const result = (await tools.get(name)!.execute(args, exec ?? {
        agent: await createTeamAgent(createTestContext({ get: (key: string) => key === 'tools' ? { get: () => ({}) } : undefined })),
        signal: new AbortController().signal,
      })) as {
        report: string
      }
      return JSON.parse(result.report)
    }
    expect(await invoke('list_expert_teams', {})).toHaveLength(1)
    expect(await invoke('get_expert_team', { team: team.id })).toMatchObject({
      id: team.id,
      coordinator: expect.stringContaining('处理分歧'),
      collaboration: { preparation: expect.any(Array), reviewChecklist: expect.any(Array) },
    })
    const brief = { team: team.id, task: '评审当前需求的价值与实现边界' }
    await expect(invoke('summon_expert_team', brief)).rejects.toThrow('Agent Team 服务不可用')
    services.set('agentTeams', native)
    native.isEnabled.mockReturnValueOnce(false)
    await expect(invoke('summon_expert_team', brief)).rejects.toThrow('开启 Agent Team')
    expect(nativeSubagents.startActivation).not.toHaveBeenCalled()
    const report = await invoke('summon_expert_team', brief)
    expect(report.dispatch.started).toBe(3)
    expect(native.createTask).toHaveBeenCalledTimes(3)
    expect(nativeSubagents.startActivation.mock.calls.map(([request]) => request.label))
      .toEqual(team.members.map(member => catalog.experts.find(expert => expert.slug === member.expertSlug)!.name))
    for (const [request] of nativeSubagents.startActivation.mock.calls) {
      expect(request.prompt).toEqual([{ type: 'text', text: expect.stringContaining('交接给主理人') }])
    }
    await expect(
      invoke(
        'summon_expert_team',
        { team: team.id, task: '递归' },
        { agent: { session: { header: { parentSession: 'parent' } } } },
      ),
    ).rejects.toThrow('专家成员')
    await expect(
      remote.setTeamEnabled(team.id, false, initial.revision),
    ).rejects.toThrow()
    await remote.setTeamEnabled(team.id, false, enabled.revision)
    await expect(
      invoke('summon_expert_team', { team: team.id, task: '再次运行' }),
    ).rejects.toThrow('未启用')
    expect(nativeSubagents.startActivation).toHaveBeenCalledTimes(3)
    const { id: _id, ...draft } = team
    const before = await remote.getTeams(new AbortController().signal)
    const custom = await remote.saveTeam({ ...draft, name: '自定义验收团', coordinatorMode: 'custom', coordinatorPrompt: '优先输出反证和待确认事项。' }, true, before.revision)
    const saved = custom.teams.find(group => group.name === '自定义验收团')!
    const customReport = await invoke('summon_expert_team', { team: saved.id, task: '评审配置变更' })
    expect(customReport.coordinator).toBe('优先输出反证和待确认事项。')
    expect(customReport.dispatch.started).toBe(3)
    const deleted = await remote.deleteTeam(saved.id, custom.revision)
    expect(deleted.enabledExperts).toEqual(custom.enabledExperts)
    await expect(invoke('get_expert_team', { team: saved.id })).rejects.toThrow('未启用')

  })
})
