import { TextSearchIndex, type SearchKeys } from '@deepseek-ai/dsh-util-text-search'
import { resolveContentCategory } from '@deepseek-harness/product/content-categories'
import type { ExpertSummary } from '../expert-contract.ts'
import type { ExpertTeam } from '../team-contract.ts'

type SearchableExpert = Pick<ExpertSummary, 'slug' | 'name' | 'nameEn' | 'division' | 'description'>
  & { divisionZh?: string; divisionEn?: string; descriptionEn?: string }

/** Localized catalog fields visible in expert lists. Personal storage slugs are hidden. */
export function expertSearchKeys(expert: SearchableExpert): SearchKeys {
  const category = resolveContentCategory(expert.division)
  return {
    fuzzy: [expert.name, expert.nameEn, expert.slug.startsWith('custom-') ? undefined : expert.slug,
      expert.division, expert.divisionZh, expert.divisionEn, category.zh, category.en],
    substring: [expert.description, expert.descriptionEn],
  }
}

/** Match a query in official rank order, optionally restricted to one product category. */
export function searchExpertDirectory<T extends SearchableExpert>(index: TextSearchIndex<T>, query = '', division = ''): readonly T[] {
  const results = index.search(query)
  if (!division) return results
  const category = resolveContentCategory(division).id
  return results.filter(expert => resolveContentCategory(expert.division).id === category)
}

/** Include member names when the team directory displays its roster. */
export function teamSearchIndex(teams: readonly ExpertTeam[], experts: readonly Pick<ExpertSummary, 'slug' | 'name' | 'nameEn'>[] = []) {
  const members = new Map(experts.map(expert => [expert.slug, expert]))
  return new TextSearchIndex(teams, team => ({
    fuzzy: [team.name, ...team.members.flatMap(member => {
      const expert = members.get(member.expertSlug)
      return expert ? [expert.name, expert.nameEn] : []
    })],
    substring: [team.id, team.description],
  }))
}
