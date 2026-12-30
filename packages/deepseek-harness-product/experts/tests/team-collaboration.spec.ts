/* oxlint-disable -- Imported community source keeps its upstream style. */
import { TEST_TEAMS } from './fixtures/teams.ts'
import { describe, expect, it } from 'vitest'
import { teamCollaboration } from '../src/team-collaboration.ts'

const team = TEST_TEAMS[0]

describe('专家团协作交接', () => {
  it('默认模板包含共同交付要求、准备材料、回传规范与验收清单', () => {
    const result = teamCollaboration(team)
    expect(result.deliveryRequirements).toBe(team.deliveryRequirements)
    expect(result.memberOutput.join('')).toContain('证据与定位')
    expect(result.memberOutput.join('')).toContain('交接给主理人')
    expect(result.reviewChecklist.length).toBeGreaterThan(0)
  })
  it('自定义主理人规则独立于模板方法', () => {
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
