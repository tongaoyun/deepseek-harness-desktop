import { localizedExpertName } from '../names.ts'
import { useTeamLocale } from './team-locale.ts'
import { agencyText, type AgencyKey } from './locales.ts'
import type { TeamLocale } from './team-locale.ts'
import { LibraryConfirm } from './library-ui.tsx'
import React from 'react'
import { Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ExpertSummary } from '../expert-contract.ts'
import { findTeamMember, teamHasPinnedMembers, type ExpertTeam, type TeamInput, type TeamSnapshot } from '../team-contract.ts'
import type { ExpertClientState } from './client-state.ts'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { expertAvatarUrl } from './expert-avatar.ts'
import { ExpertError } from '../expert-error.ts'
import css from './Experts.module.css'
export function teamMemberName(experts: readonly ExpertSummary[], slug: string, locale: TeamLocale): string | undefined {
  const expert = experts.find(member => member.slug === slug)
  return expert && localizedExpertName(expert, locale)
}
export function Avatar({ expert, size = 40 }: {
  expert?: ExpertSummary
  size?: number
}) {
  return (<img className={css.avatar} src={expertAvatarUrl(expert)} width={size} height={size} alt=""/>)
}
export function TeamAvatars({ team, experts, large = false }: {
  team: TeamInput
  experts: readonly ExpertSummary[]
  large?: boolean
}) {
  return (<div className={css.stack} aria-hidden="true">
    {team.members.slice(0, 3).map(member => (
      <Avatar key={member.expertSlug} expert={experts.find(e => e.slug === member.expertSlug)} size={large ? 80 : 54}/>
    ))}
  </div>)
}
export function TeamConfirm({
  title, description, children, label, onCancel, onConfirm, busy = false, cancelLabel, error, danger = false,
}: {
  cancelLabel?: string
  title: string
  description?: string
  children?: React.ReactNode
  label: string
  onCancel: () => void
  onConfirm: () => void
  busy?: boolean
  error?: string
  danger?: boolean
}) {
  const { t } = useTeamLocale()
  return (<LibraryConfirm closeLabel={t('dialog.close')} title={title} description={description} busy={busy} error={error} danger={danger}
    cancelLabel={cancelLabel ?? t('custom.cancel')} confirmLabel={label} pendingLabel={t('discovery.working')} close={onCancel} confirm={onConfirm}>
    {children}
  </LibraryConfirm>)
}
export function MemberList({ team, experts }: {
  team: TeamInput
  experts: readonly ExpertSummary[]
}) {
  const { locale, t } = useTeamLocale()

  return (<ul className={css.memberList}>
    {team.members.map((member) => {
      const expert = experts.find(e => e.slug === member.expertSlug)
      return (<li key={member.expertSlug}>
        <Avatar expert={expert} size={40}/>
        <span>
          <strong>{expert ? localizedExpertName(expert, locale) : t('team.memberUnavailable')}</strong>
          {memberIsOutdated(team, experts, member) && <Tag>{t('team.memberNewer')}</Tag>}
          <small>{member.duty}</small>
        </span>
      </li>)
    })}
  </ul>)
}
/** Compare a personal team's pinned member with the current expert; marketplace teams are updated by publication. */
function memberIsOutdated(
  team: Pick<ExpertTeam, 'company' | 'members'>, experts: readonly ExpertSummary[], member: ExpertTeam['members'][number],
): boolean {
  const current = findTeamMember(team, experts, member.expertSlug)?.packageVersion
  return !team.company && current !== undefined && member.expertVersion !== undefined && current !== member.expertVersion
}

/** Report experts changed since the team was saved; the team keeps running its saved versions.
 * @param team Saved team.
 * @param experts Current expert directory.
 * @returns Whether saving the team again would pin newer member versions.
 */
export function teamHasNewerMembers(team: ExpertTeam, experts: readonly ExpertSummary[]): boolean {
  return teamHasPinnedMembers(team) && team.members.some(member => memberIsOutdated(team, experts, member))
}
export const teamIssue = (team: ExpertTeam, experts: readonly ExpertSummary[], enabled: readonly string[]): AgencyKey | undefined => {
  if (team.members.some(member => !findTeamMember(team, experts, member.expertSlug)))
    return 'team.memberUnavailable'
  if (!teamHasPinnedMembers(team))
    return 'team.membersOutdated'
  if (team.members.some(m => !enabled.includes(m.expertSlug)))
    return 'team.memberDisabled'
  return undefined
}

/** Verify that the confirmation still describes this team and its enabled members. */
export function teamReviewIsCurrent(team: ExpertTeam, reviewed: TeamSnapshot, current: TeamSnapshot): boolean {
  return reviewed.revision === current.revision
        && deepEqualJson(team, current.teams.find(value => value.id === team.id) ?? null)
        && reviewed.enabledTeams.includes(team.id) === current.enabledTeams.includes(team.id)
        && team.members.every(({ expertSlug: slug }) => reviewed.enabledExperts.includes(slug) === current.enabledExperts.includes(slug))
}

/** Resolve the enabled team against the live catalogs immediately before editing the draft. */
export function teamForDraft(cache: ExpertClientState, id: string, locale: TeamLocale): ExpertTeam {
  const current = cache.teams.getSnapshot()
  const selected = current?.teams.find(team => team.id === id)
  if (current && selected && current.enabledTeams.includes(id)
        && !teamIssue(selected, cache.catalog.getSnapshot().experts, current.enabledExperts)) return selected
  throw new ExpertError(agencyText(locale, 'team.unavailable'), 'EXPERT_DISABLED')
}
