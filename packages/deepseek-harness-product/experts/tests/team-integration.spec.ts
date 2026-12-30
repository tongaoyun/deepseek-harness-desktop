/* oxlint-disable -- Imported community source keeps its upstream style. */
import { createTestContext } from './context.ts'
import { TEST_TEAMS } from './fixtures/teams.ts'
import { emptyCompanySource } from './packages.ts'
import { describe, it, expect, vi } from 'vitest'
import { apply } from '../src/index.ts'
import AgencyAgentsRemote from '../src/remote.ts'
import { MemorySettings } from './settings.ts'

describe('专家团宿主与远端集成', () => {
  it('个人团队创建、启用、主理人规则、原生专家委派、子会话隔离与停用', async () => {
    const settings = new MemorySettings({ 'agency-agents': { personalLibraries: {} }, locale: { preference: 'zh' } })
    settings.register('locale', value => value)
    const services = new Map<string, unknown>()
    const tools = new Map<
      string,
      { execute(args: unknown, exec?: unknown): Promise<unknown> }
    >()
    const startActivation = vi.fn(async (request: { label: string }) => ({
      name: `agent-${request.label}`,
      result: Promise.resolve({ output: 'ok' }),
    }))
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
        register: (tool: {
          name: string
          execute(args: unknown, exec?: unknown): Promise<unknown>
        }) => tools.set(tool.name, tool),
      },
      systemPrompt: { section: () => {} },
      subagents: {
        getProvider: () => ({ continuable: true, capabilities: { depthLimit: true } }),
        startActivation,
      },
    })
    services.set('companyContent', await emptyCompanySource())
    await apply(ctx, { root: '', provider: 'spawn', divisions: ['product', 'design', 'engineering'], ...settings.volatileConfig() } as never)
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
    const agent = { id: 'lead-session', session: { header: {} } }
    const invoke = async (
      name: string,
      args: unknown,
      exec?: unknown,
    ) => {
      const result = (await tools.get(name)!.execute(args, exec ?? {
        agent,
        signal: new AbortController().signal,
      })) as {
        report: string
      }
      return JSON.parse(result.report)
    }
    expect(tools.has('summon_expert_team')).toBe(false)
    expect(await invoke('list_expert_teams', {})).toHaveLength(1)
    const detail = await invoke('get_expert_team', { team: team.id })
    expect(detail).toMatchObject({
      id: team.id,
      coordinator: expect.stringContaining('处理分歧'),
      collaboration: { preparation: expect.any(Array), reviewChecklist: expect.any(Array) },
    })
    expect(detail.members.map((m: { expertName: string }) => m.expertName)).toEqual(['Reviewer 0', 'Reviewer 1', 'Reviewer 2'])
    const summoned = await tools.get('summon_experts')!.execute({
      experts: detail.members.map((m: { expertName: string; duty: string }) => ({ expert: m.expertName, task: m.duty })),
    }, { agent, signal: new AbortController().signal }) as { results: Array<{ ok: boolean }> }
    expect(summoned.results.every(r => r.ok)).toBe(true)
    expect(startActivation).toHaveBeenCalledTimes(3)
    await expect(
      invoke(
        'get_expert_team',
        { team: team.id },
        { agent: { session: { header: { parentSession: 'parent' } } } },
      ),
    ).rejects.toThrow('专家成员')
    await expect(
      remote.setTeamEnabled(team.id, false, initial.revision),
    ).rejects.toThrow()
    await remote.setTeamEnabled(team.id, false, enabled.revision)
    await expect(
      invoke('get_expert_team', { team: team.id }),
    ).rejects.toThrow('未启用')
    const { id: _id, ...draft } = team
    const before = await remote.getTeams(new AbortController().signal)
    const custom = await remote.saveTeam({ ...draft, name: '自定义验收团', coordinatorMode: 'custom', coordinatorPrompt: '优先输出反证和待确认事项。' }, true, before.revision)
    const saved = custom.teams.find(group => group.name === '自定义验收团')!
    const customDetail = await invoke('get_expert_team', { team: saved.id })
    expect(customDetail.coordinator).toBe('优先输出反证和待确认事项。')
    const deleted = await remote.deleteTeam(saved.id, custom.revision)
    expect(deleted.enabledExperts).toEqual(custom.enabledExperts)
    await expect(invoke('get_expert_team', { team: saved.id })).rejects.toThrow('未启用')

  })
})
