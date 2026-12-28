import type { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { searchExpertDirectory } from './catalog-search.ts'

export type TeamMemberPickerStatus = '' | 'enabled' | 'disabled'

export interface TeamMemberFilters {
  source: 'all' | 'company' | 'custom'
  division: string
  status: TeamMemberPickerStatus
  enabled: readonly string[]
  taken: readonly { expertSlug: string }[]
  replacing: number
  query: string
}

/** 个人组团只选独立专家；停用专家在「全部」和「已停用」里仍可加入。 */
export function filterTeamMemberCandidates<T extends {
  slug: string
  name: string
  description: string
  custom: boolean
  division: string
  conflict?: boolean
  teamMember?: boolean
}>(
  experts: TextSearchIndex<T>,
  options: TeamMemberFilters,
): T[] {
  const enabled = new Set(options.enabled)
  return searchExpertDirectory(experts, options.query, options.division).filter((expert) => {
    if (expert.conflict || expert.teamMember) return false
    if (options.taken.some((member, index) => member.expertSlug === expert.slug && index !== options.replacing)) return false
    if (options.source !== 'all' && expert.custom !== (options.source === 'custom')) return false
    if (options.status === 'enabled' && !enabled.has(expert.slug)) return false
    if (options.status === 'disabled' && enabled.has(expert.slug)) return false
    return true
  })
}
