/* oxlint-disable -- Imported community source keeps its upstream style. */
import { partial } from './context.ts'
import { TEST_TEAMS } from './fixtures/teams.ts'
import { describe, it, expect } from 'vitest'
import {
  teamInputSchema,
  effectiveCoordinator,
} from '../src/team-contract.ts'
import { createTeamLibrary } from '../src/team-library.ts'
import {
  validateAgencySettings,
  type AgencySettings,
} from '../src/expert-library.ts'
import type { ExpertSummary } from '../src/expert-contract.ts'

const experts: ExpertSummary[] = [
  ...new Set(TEST_TEAMS.flatMap((t) => t.members.map((m) => m.expertSlug))),
].map((slug) => ({
  slug,
  name: slug,
  description: '',
  division: 'engineering',
  divisionZh: '工程',
  custom: false, packageVersion: '0.0.0-' + 'a'.repeat(56), packageSha256: 'a'.repeat(64),
}))
function setup(seedTeams = false) {
  let state: AgencySettings = { enabled: [], customExperts: [], customTeams: seedTeams ? structuredClone([...TEST_TEAMS]) : [] }
  let revision = 0
  const store = {
    read: () => structuredClone(state),
    revision: () => revision,
    mutate: async (
      ops: { path: readonly string[]; value?: unknown }[],
      expected: number,
    ) => {
      if (expected !== revision) throw new Error('配置已更新')
      for (const op of ops)
        (partial<Record<string, unknown>>(state))[op.path[0]] =
          structuredClone(op.value)
      revision++
    },
  }
  const library = createTeamLibrary(
    async () => ({ all: { experts, enabled: state.enabled, revision }, shared: [] }),
    store,
  )
  return { library, store }
}
const draft = () => {
  const { id: _id, ...value } = TEST_TEAMS[0]
  return { ...value, name: '我的评审团' }
}
describe('专家团配置与执行', () => {
  it('服务错误按当前语言返回，不依赖客户端二次翻译', async () => {
    const { store } = setup()
    let locale: 'zh' | 'en' = 'zh'
    const library = createTeamLibrary(async () => ({ all: { experts, enabled: [], revision: store.revision() }, shared: [] }), store, () => locale)
    await expect(library.setEnabled('missing', true, 0)).rejects.toThrow('专家团不存在')
    locale = 'en'
    await expect(library.setEnabled('missing', true, 0)).rejects.toThrow('Team not found')
    await library.save(draft(), false, 0)
    await expect(library.save(draft(), false, 1)).rejects.toThrow('already')
    const team = (await library.snapshot()).teams[0]
    await expect(library.setEnabled(team.id, true, 9)).rejects.toThrow('Settings changed')
  })
  it.each(['save', 'enable'] as const)('%s 保留名册暂不可用的原始启用记录', async (action) => {
    const { store } = setup(true)
    const retained = ['temporarily-conflicted', 'outside-current-divisions']
    await store.mutate([{ path: ['enabled'], value: retained }], 0)
    const library = createTeamLibrary(async () => ({ all: { experts, enabled: [], revision: store.revision() }, shared: [] }), store)
    if (action === 'save') await library.save(draft(), true, 1)
    else await library.setEnabled(TEST_TEAMS[0].id, true, 1)
    expect(store.read().enabled).toEqual([...retained, ...draft().members.map(member => member.expertSlug)])
  })
  it('初始团队列表为空，可以创建个人团队', async () => {
    const { library } = setup()
    expect((await library.snapshot()).teams).toEqual([])
    const saved = await library.save({ ...draft(), name: 'Product Review Team' }, false, 0)
    expect(saved.teams).toHaveLength(1)
  })
  it('不把旧名册与新团队配置拼成同一个快照', async () => {
    const { store } = setup()
    await store.mutate([{ path: ['enabledTeams'], value: [] }], 0)
    const library = createTeamLibrary(async () => ({ all: { experts, enabled: [], revision: 0 }, shared: [] }), store)
    await expect(library.snapshot()).rejects.toThrow('配置已更新')
  })
  it('持久化拒绝非法标识、重复标识和名称', () => {
    const team = {
      ...draft(),
      id: 'team-custom-12345678-1234-4234-8234-123456789012',

    }
    expect(() =>
      validateAgencySettings({ enabled: [], customTeams: [{ ...team, id: 'team-product' }] }),
    ).toThrow()
    expect(() =>
      validateAgencySettings({ enabled: [], customTeams: [team, team] }),
    ).toThrow()
    expect(() =>
      validateAgencySettings({
        enabled: [],
        customTeams: [team, { ...team, id: TEST_TEAMS[1].id }],
      }),
    ).toThrow()
  })
  it('拒绝重复成员、空自定义提示词和多于八人', () => {
    expect(
      teamInputSchema.safeParse({
        ...draft(),
        members: [draft().members[0], draft().members[0]],
      }).success,
    ).toBe(false)
    expect(
      teamInputSchema.safeParse({
        ...draft(),
        coordinatorMode: 'custom',
        coordinatorPrompt: ' ',
      }).success,
    ).toBe(false)
    expect(
      teamInputSchema.safeParse({
        ...draft(),
        members: Array.from({ length: 9 }, (_, i) => ({ ...draft().members[0], expertSlug: `expert-${i}` })),
      }).success,
    ).toBe(false)
  })
  it('模板和自定义只生效一份', () => {
    expect(
      effectiveCoordinator({
        ...TEST_TEAMS[0],
        coordinatorMode: 'custom',
        coordinatorPrompt: '仅输出决策依据',
      }),
    ).toBe('仅输出决策依据')
  })
  it('启用团队与成员原子写入；停用团队保留成员；拒绝过期写入', async () => {
    const { library } = setup(true)
    const enabled = await library.setEnabled(TEST_TEAMS[0].id, true, 0)
    expect(enabled.enabledTeams).toContain(TEST_TEAMS[0].id)
    expect(enabled.enabledExperts).toEqual(
      TEST_TEAMS[0].members.map((m) => m.expertSlug),
    )
    await expect(
      library.setEnabled(TEST_TEAMS[1].id, true, 0),
    ).rejects.toThrow()
    const disabled = await library.setEnabled(TEST_TEAMS[0].id, false, 1)
    expect(disabled.enabledTeams).toEqual([])
    expect(disabled.enabledExperts).toEqual(enabled.enabledExperts)
  })
  it.each(['save', 'enable'] as const)('%s 个人团队拒绝公司团队内部成员且不修改配置', async (action) => {
    const { store } = setup()
    const bundled: ExpertSummary = { ...experts[0], slug: `team-member-${'b'.repeat(64)}`, company: true, teamMember: true }
    const team = { ...TEST_TEAMS[0], members: TEST_TEAMS[0].members.map((member, index) =>
      index === 1 ? { ...member, expertSlug: bundled.slug } : member) }
    await store.mutate([{ path: ['customTeams'], value: [team] }], 0)
    const library = createTeamLibrary(async () => ({
      all: { experts: [...experts, bundled], enabled: [], revision: store.revision() }, shared: [],
    }), store)
    const before = store.read()
    await expect(action === 'save' ? library.save(team, false, 1) : library.setEnabled(team.id, true, 1))
      .rejects.toThrow('团队成员已删除或名称冲突')
    expect(store.read()).toEqual(before)
    expect(store.revision()).toBe(1)
  })
  it('自定义持久化、名称唯一、未知标识拒绝及删除不删成员', async () => {
    const { library } = setup()
    const saved = await library.save(draft(), true, 0)
    const team = saved.teams[0]
    expect(team.id).toMatch(/^team-custom-/)
    await expect(library.save(draft(), false, 1)).rejects.toThrow('名称')
    await expect(
      library.save({ ...draft(), id: TEST_TEAMS[0].id }, false, 1),
    ).rejects.toThrow()
    const removed = await library.remove(team.id, 1)
    expect(removed.teams).toHaveLength(0)
    expect(removed.enabledExperts).toHaveLength(3)
  })
})
