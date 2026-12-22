import { z } from 'zod'
import { teamText } from './team-i18n.ts'
import { TEAM_PROMPTS_EN } from './team-prompts-en.ts'
import { TEAM_PROMPTS } from './team-prompts.ts'
export { TEAM_PROMPTS }
import { teamSchema, sharedTeamSchema } from '@deepseek-harness/product/company-team'
export { TEAM_CUSTOM_ID, teamMemberSchema, teamInputSchema, teamSchema } from '@deepseek-harness/product/company-team'
export type { TeamInput, ExpertTeam } from '@deepseek-harness/product/company-team'
import type { TeamInput, ExpertTeam } from '@deepseek-harness/product/company-team'
import { ExpertError } from './expert-error.ts'
export const executableTeamSchema = z.union([teamSchema, sharedTeamSchema]).transform((value): ExpertTeam => value)
export const teamSnapshotSchema = z.object({
  teams: z.array(executableTeamSchema),
  enabledTeams: z.array(z.string()),
  enabledExperts: z.array(z.string()),
  revision: z.number().int().min(0),
})
/** Validated team catalog and enabled membership at one revision. */
export type TeamSnapshot = z.infer<typeof teamSnapshotSchema>

/** Resolve an eligible member without substituting a different expert version. */
export function findTeamMember<T extends { slug: string; conflict?: boolean; teamMember?: boolean }>(
  team: Pick<ExpertTeam, 'company'>, experts: readonly T[], slug: string,
): T | undefined {
  return experts.find(expert => expert.slug === slug && !expert.conflict && (!expert.teamMember || team.company === true))
}

/** Check whether every member has a complete fixed version reference.
 * @param team Saved team, including any references awaiting explicit reselection.
 * @returns False for missing or invalidated references; valid older versions remain accepted.
 */
export function teamHasPinnedMembers(team: Pick<TeamInput, 'members'>): team is {
  members: Array<TeamInput['members'][number] & { expertVersion: string; expertSha256: string }>
} {
  return team.members.every(member => Boolean(member.expertVersion && member.expertSha256 && member.expertVersion !== 'reselect-required'))
}
export const effectiveCoordinator = (team: TeamInput, locale: 'zh' | 'en' = 'zh'): string =>
{
  if (team.coordinatorMode === 'custom') return team.coordinatorPrompt
  return (locale === 'en' ? TEAM_PROMPTS_EN : TEAM_PROMPTS)[team.coordinatorTemplateId]
}

/** Prefer exact IDs; a name shared by multiple enabled teams must never pick an arbitrary team. */
export function resolveEnabledTeam(snapshot: TeamSnapshot, query: string, locale: 'zh' | 'en'): ExpertTeam {
  const teams = snapshot.teams.filter(team => snapshot.enabledTeams.includes(team.id))
  const exact = teams.find(team => team.id === query)
  if (exact) return exact
  const matches = teams.filter(team => team.name === query)
  if (matches.length > 1) throw new ExpertError(teamText(locale, '存在同名专家团，请使用专家团标识重新选择。'), 'EXPERT_AMBIGUOUS')
  if (!matches[0]) throw new ExpertError(teamText(locale, '专家团未启用或不存在。'), 'EXPERT_NOT_FOUND')
  return matches[0]
}
