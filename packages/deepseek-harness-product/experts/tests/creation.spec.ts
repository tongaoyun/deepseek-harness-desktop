import { expect, it } from 'vitest'
import { matchMember } from '../src/creation-contract.ts'
import type { ExpertSummary } from '../src/expert-contract.ts'
const member = (slug: string, name: string): ExpertSummary => ({ slug, name, description: '', division: 'engineering', divisionZh: '工程', custom: false })

it('matches names, full and shortened slugs without choosing ambiguous members', () => {
  const experts = [member('engineering-reviewer', '代码审查员'), member('testing-reviewer', '测试审查员')]
  expect(matchMember(experts, '代码审查员')).toEqual({ kind: 'match', slug: 'engineering-reviewer' })
  expect(matchMember(experts, 'engineering-reviewer')).toEqual({ kind: 'match', slug: 'engineering-reviewer' })
  expect(matchMember(experts, 'reviewer')).toEqual({ kind: 'ambiguous', candidates: experts })
  expect(matchMember(experts, 'unknown')).toEqual({ kind: 'missing', candidates: [] })
  expect(matchMember([{ ...experts[0], conflict: true }], '代码审查员').kind).toBe('missing')
})
