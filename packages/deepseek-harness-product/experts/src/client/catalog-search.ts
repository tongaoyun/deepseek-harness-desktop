/* oxlint-disable -- Imported community source keeps its upstream style. */
import { TextSearchIndex, type SearchKeys } from '@deepseek-ai/dsh-util-text-search'
import { resolveContentCategory } from '@deepseek-harness/product/content-categories'
import type { ExpertSummary } from '../expert-contract.ts'
import type { ExpertTeam, TeamSnapshot } from '../team-contract.ts'
import type { CatalogState, ExpertView } from './catalog.ts'

/** Team-only members remain available through their team, never as standalone mentions. */
export function canMention(expert: ExpertView): boolean {
  return !expert.teamMember && !expert.conflict
}

/** Share division buckets and native search indexes across sources for one catalog snapshot. */
export function createMentionDirectory() {
  const catalogs = new WeakMap<CatalogState, Map<string, ExpertView[]>>()
  const indexes = new WeakMap<ExpertView[], TextSearchIndex<ExpertView>>()
  const teams = new WeakMap<TeamSnapshot, TextSearchIndex<ExpertTeam>>()
  function division(catalog: CatalogState, name: string) {
    let groups = catalogs.get(catalog)
    if (!groups) {
      groups = Map.groupBy(catalog.experts.filter(expert => canMention(expert) && catalog.enabled.has(expert.slug)), expert => expert.division)
      catalogs.set(catalog, groups)
    }
    const experts = groups.get(name) ?? []
    return { experts, search(query: string) {
      if (!experts.length) return []
      let index = indexes.get(experts)
      if (!index) {
        index = new TextSearchIndex(experts, expertSearchKeys)
        indexes.set(experts, index)
      }
      return index.search(query)
    } }
  }
  function teamIndex(snapshot: TeamSnapshot) {
    let index = teams.get(snapshot)
    if (!index) {
      const enabled = new Set(snapshot.enabledTeams)
      index = teamSearchIndex(snapshot.teams.filter(team => enabled.has(team.id)))
      teams.set(snapshot, index)
    }
    return index
  }
  return { division, teamIndex }
}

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
