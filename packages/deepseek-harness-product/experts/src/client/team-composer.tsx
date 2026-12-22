import { teamSearchIndex } from './catalog-search.ts'
import { acceptTeamMutation, type ExpertClientState } from './client-state.ts'
import { teamForDraft, teamReviewIsCurrent, teamMemberName } from './team-shared.tsx'
import React from 'react'
import clsx from 'clsx'
import css from './Experts.module.css'
import { teamHasPinnedMembers, type ExpertTeam, type TeamSnapshot } from '../team-contract.ts'
import type { TeamInsertion } from './team-reference.ts'
import { TeamDetails, unwrap, type TeamRemote } from './team-ui.tsx'
import { TeamAvatars, TeamConfirm, teamIssue } from './team-shared.tsx'
import { useTeamDirectoryView, useTeamOperation } from './team-directory.ts'
import { Button, Input, focusWithoutRing, IconEyeOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LibraryItemButton, useLibraryRemovalFocus } from './library-ui.tsx'
import { isAborted } from './abort.ts'
import { useEventHandler } from './use-event-handler.ts'
import { ExpertError } from '../expert-error.ts'
/** 对话中的专家团选择；后台移除聚焦条目时返回搜索，不抢占其他控件。 */
export function TeamMenu(props: {
  cache: ExpertClientState
  remote: TeamRemote
  prepareSelect?: () => (team: ExpertTeam, example?: string) => TeamInsertion | Promise<TeamInsertion>
  onSelected: () => void
  /** Reports an open details or confirmation dialog, which sits outside the picker. */
  onDialogChange?: (open: boolean) => void
}) {
  const feedbackRef = React.useRef<HTMLDivElement>(null)
  const searchRef = React.useRef<HTMLInputElement>(null)
  const [focused, setFocused] = React.useState<{ id: string; action: 'choice' | 'details' } | null>(null)
  const choiceFocus = useLibraryRemovalFocus(() => searchRef.current)
  const { locale, t, error, setError, directory, reload, snapshot, experts } = useTeamDirectoryView({
    cache: props.cache, remote: props.remote,
    onRefreshSuccess: () => {
      const feedback = feedbackRef.current
      const search = searchRef.current
      if (feedback?.contains(feedback.ownerDocument.activeElement) && search) {
        focusWithoutRing(search, { preventScroll: true })
      }
    },
  })
  const [query, setQuery] = React.useState('')
  const { pending, isRunning, start, settle, clear } = useTeamOperation<{ signal: AbortSignal; teamId: string; example?: string }>()
  const busy = pending !== null
  const [detailId, setDetailId] = React.useState<string | null>(null)
  const detail = snapshot?.teams.find(team => team.id === detailId) ?? null
  const [confirm, setConfirm] = React.useState<{
    team: ExpertTeam
    example?: string
    snapshot: TeamSnapshot
  } | null>(null)
  React.useEffect(() => {
    clear()
    setDetailId(null)
    setConfirm(null)
    // The shared directory hook owns subscriptions and request cancellation.
  }, [props.remote, props.cache, clear])
  React.useEffect(() => {
    if (detailId !== null && !detail) setDetailId(null)
    if (!snapshot) {
      setConfirm(null)
    }
  }, [snapshot, detailId, detail])
  const { onDialogChange } = props
  // Inserting may ask for a draft confirmation, which the shell overlay renders outside the picker.
  const dialogOpen = detail !== null || confirm !== null || busy
  React.useEffect(() => {
    onDialogChange?.(dialogOpen)
    return () => { onDialogChange?.(false) }
  }, [dialogOpen, onDialogChange])
  const pick = async (team: ExpertTeam, example?: string, reviewed?: TeamSnapshot) => {
    const signal = directory.getSignal()
    if (isRunning() || !snapshot || !signal || signal.aborted)
      return
    if (reviewed && !teamReviewIsCurrent(team, reviewed, snapshot)) {
      setError({ key: 'error.conflict' })
      return
    }
    if (!teamHasPinnedMembers(team)) {
      setError({ key: 'team.membersOutdated' })
      return
    }
    if (!reviewed &&
            (!snapshot.enabledTeams.includes(team.id) ||
                teamIssue(team, experts, snapshot.enabledExperts))) {
      setConfirm({ team, example, snapshot })
      setError(null)
      return
    }
    const started = props.cache.teams.getSnapshot()
    start({ signal, teamId: team.id, example })
    try {
      const insert = props.prepareSelect?.()
      if (reviewed) {
        const next = await unwrap(props.remote.setTeamEnabled(team.id, true, reviewed.revision, signal))
        if (isAborted(signal)) return
        setConfirm(null)
        await acceptTeamMutation(props.cache, next, started, signal)
      }
      if (isAborted(signal)) return
      const selected = teamForDraft(props.cache, team.id, locale)
      const inserted = await insert?.(selected, example)
      if (isAborted(signal)) return
      if (!inserted) throw new ExpertError(t('team.insertFailed'), 'EXPERT_UNAVAILABLE')
      setError(null)
      if (inserted === 'cancelled') return
      props.onSelected()
    }
    catch (cause) {
      if (!isAborted(signal)) setError({ failure: cause })
    }
    finally {
      settle(signal)
    }
  }
  const clearFocused = useEventHandler(() => { setFocused(null) })
  const changeQuery = useEventHandler((event: React.ChangeEvent<HTMLInputElement>) => { setQuery(event.target.value) })
  const focusDetails = useEventHandler((id: string) => { setFocused({ id, action: 'details' }) })
  const closeDetails = useEventHandler(() => { if (!isRunning()) setDetailId(null) })
  const pickDetail = useEventHandler((example?: string) => { if (detail) void pick(detail, example) })
  const cancelConfirm = useEventHandler(() => { if (!isRunning()) setConfirm(null) })
  const acceptConfirm = useEventHandler(() => { if (confirm) void pick(confirm.team, confirm.example, confirm.snapshot) })
  const index = React.useMemo(() => teamSearchIndex(snapshot?.teams ?? []), [snapshot?.teams])
  const found = index.search(query)
  const enabledTeams = found.filter(team => snapshot?.enabledTeams.includes(team.id))
  const teams = query.trim() !== '' || enabledTeams.length === 0 ? found : enabledTeams
  return (<>
    <Input ref={searchRef} className={css.pickerSearch} data-modal-autofocus aria-label={t('team.search')}
      placeholder={t('team.menuSearchPlaceholder')} value={query} onFocus={clearFocused} onChange={changeQuery}/>
    <div className={css.pickerList} data-testid="picker-list">
      {teams.map(team => (<div className={css.pickerRow} key={team.id}>
        <button ref={focused?.id === team.id && focused.action === 'choice' ? choiceFocus : undefined}
          onFocus={() => { setFocused({ id: team.id, action: 'choice' }) }}
          type="button" aria-disabled={busy} className={clsx(css.pickerChoice, busy && 'product-control-pending')}
          aria-busy={busy && pending.teamId === team.id} onClick={() => void pick(team)}>
          <TeamAvatars team={team} experts={experts}/>
          <span className={css.pickerName}>{team.name}</span>
          <small className={css.pickerHint}>
            {t('team.memberCount', { count: team.members.length })}{snapshot?.enabledTeams.includes(team.id)
              ? ''
              : ` · ${t('discovery.enableSelect')}`}
          </small>
        </button>
        <LibraryItemButton item={team.id} size="sm" className={css.iconButton} aria-label={t('team.viewNamedDetails', { name: team.name })}
          ref={focused?.id === team.id && focused.action === 'details' ? choiceFocus : undefined}
          onItemFocus={focusDetails} onActivate={setDetailId}>
          <IconEyeOutlineMedium size={16}/>
        </LibraryItemButton>
      </div>))}
      {!teams.length && (<p className={css.pickerEmpty} aria-hidden={snapshot === null && Boolean(error) || undefined}>
        {snapshot && t(query.trim() ? 'team.noMatch' : 'team.menuEmpty')}
        {!snapshot && !error && t('team.menuLoading')}
      </p>)}
    </div>
    <div className={css.pickerFeedback} ref={feedbackRef}>
      <div className={css.feedback}>
        {error && !detail && !confirm && <div className={css.error} role="alert" tabIndex={0}>{error}</div>}
      </div>
      {error && !detail && !confirm && <Button variant="outline" size="sm" aria-disabled={directory.refreshing} aria-busy={directory.refreshing}
        className={directory.refreshing ? 'product-control-pending' : undefined} onClick={reload}>{t('btn.refresh')}</Button>}
    </div>
    {detail && (<TeamDetails team={detail} experts={experts} busy={busy} error={confirm ? undefined : error}
      refreshing={directory.refreshing} refreshLabel={t('btn.refresh')} onRefresh={reload}
      selecting={busy && pending.teamId === detail.id ? { example: pending.example } : undefined}
      close={closeDetails} onSelect={pickDetail}/>)}
    {confirm && (<TeamConfirm title={t('team.enable')} label={t('team.enableWithMembers')} busy={busy} error={error}
      description={t('team.enableDescription', { name: confirm.team.name, members: confirm.team.members
        .map(m => teamMemberName(experts, m.expertSlug, locale) ?? t('team.memberMissing'))
        .join(locale === 'en' ? ', ' : '、') })}
      onCancel={cancelConfirm} onConfirm={acceptConfirm} />)}
  </>)
}
