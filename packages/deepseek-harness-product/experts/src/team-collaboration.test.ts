import { TEST_TEAMS } from './fixtures/teams.ts'
import { describe, expect, it, vi } from 'vitest'
import { dispatchTeamMembers } from './team-runtime.ts'
import { teamCollaboration } from './team-collaboration.ts'
import type { ExpertSummary } from './expert-contract.ts'

const team = TEST_TEAMS[0]
const experts: ExpertSummary[] = team.members.map((member) => ({
  slug: member.expertSlug,
  name: member.expertSlug,
  nameEn: member.expertSlug,
  description: '',
  descriptionEn: '',
  division: 'engineering',
  divisionZh: '工程',
  emoji: '',
  custom: false, packageVersion: '0.0.0-' + 'a'.repeat(56), packageSha256: 'a'.repeat(64),
}))
const args = () => ({
  team,
  experts,
  enabled: experts.map((e) => e.slug),
  task: '评估首版范围',
  revision: 1,
  selectPreset: async () => '专家身份',
})

describe('专家团协作交接', () => {
  it('每个成员收到共同交付要求、队友边界和可追溯的回传规范', async () => {
    const dispatch = vi.fn(async (member: { prompt: string }) => {
      expect(member.prompt).toContain(team.deliveryRequirements)
      for (const peer of team.members)
        expect(member.prompt).toContain(peer.duty)
      expect(member.prompt).toContain('证据与定位')
      expect(member.prompt).toContain('交接给主理人')
      expect(member.prompt).toContain('不得假设已经收到其他成员的结果')
    })
    const result = await dispatchTeamMembers({ ...args(), dispatch })
    expect(dispatch).toHaveBeenCalledTimes(3)
    expect(result.members.every(member => member.status === 'started')).toBe(true)
    expect(result.collaboration.reviewChecklist.length).toBeGreaterThan(0)
  })
  it('身份读取失败仅影响对应成员，保留其他结果并给出职责缺口', async () => {
    const dispatch = vi.fn(async () => {})
    const result = await dispatchTeamMembers({
      ...args(),
      selectPreset: async (expert) => {
        if (expert.slug === experts[1].slug) throw new Error('身份文件不可用')
        return '身份'
      },
      dispatch,
    })
    expect(dispatch).toHaveBeenCalledTimes(2)
    expect(result.members.filter(member => member.status === 'started')).toHaveLength(2)
    expect(result.members[1]).toMatchObject({
      status: 'failed',
      error: '身份文件不可用',
    })
  })
  it('五团有不同的准备与验收重点，自定义规则不混入旧团队专属方法', () => {
    expect(TEST_TEAMS).toHaveLength(5)
    expect(
      new Set(
        TEST_TEAMS.map((t) =>
          JSON.stringify(teamCollaboration(t).reviewChecklist),
        ),
      ).size,
    ).toBe(5)
    const custom = teamCollaboration({
      ...team,
      coordinatorMode: 'custom',
      coordinatorPrompt: '仅按我的要求给出决策依据',
    })
    expect(custom.reviewChecklist.join('')).not.toContain(
      '必须做、建议做、暂缓',
    )
    expect(custom.reviewChecklist.join('')).toContain('自定义主理人规则')
  })
})
