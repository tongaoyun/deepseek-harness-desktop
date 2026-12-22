import { teamSearchIndex } from './catalog-search.ts'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { acceptTeamMutation, type ExpertClientState } from './client-state.ts'
import { customCopyName } from './copy-name.ts'
import { teamForDraft, teamReviewIsCurrent } from './team-shared.tsx'
import {
  Button, Modal, StateDot, Tag, Toast, focusWithoutRing, IconCopyOutlineMedium, IconEditOutlineMedium, IconFlatListOutlineMedium,
  IconPlusOutlineMedium, IconSendOutlineMedium, IconSparkleMedium, IconTrashOutlineMedium, IconUsersOutlineMedium,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useTeamLocale } from './team-locale.ts'
import { useTeamDirectoryView, useTeamOperation } from './team-directory.ts'
import {
  LibraryCard, LibraryEmpty, LibraryFilters, LibraryItemButton, LibraryReadFeedback, statusFilter, useLibraryRemovalFocus,
  useLibraryActionFocus,
} from './library-ui.tsx'
import { isAborted } from './abort.ts'
import { useEventHandler } from './use-event-handler.ts'
import { TextArea } from './text-area.tsx'
import css from './Experts.module.css'
import React from 'react'
import clsx from 'clsx'
import type { AgencyKey } from './locales.ts'
import type { SubmitContent } from './content-submission.ts'
import { effectiveCoordinator, teamHasPinnedMembers, type ExpertTeam, type TeamInput, type TeamSnapshot } from '../team-contract.ts'
import type { ExpertSummary } from '../expert-contract.ts'
import type { AgencyCatalogRemote, AgencyTeamsRemote } from './remote.ts'
import type { TeamInsertion } from './team-reference.ts'
import { TeamEditor } from './team-editor.tsx'
import { TeamConfirm, TeamAvatars, MemberList, teamMemberName, teamIssue, teamHasNewerMembers } from './team-shared.tsx'
export type TeamRemote = AgencyCatalogRemote & AgencyTeamsRemote
/** Read a native Remote result without discarding its structured failure.
 * @param promise Native expert or team call.
 * @returns Successful value; otherwise throws the original native failure.
 */
export async function unwrap<T>(promise: Promise<RemoteResult<T>>): Promise<T> {
  const result = await promise
  if (!result.ok)
    throw result.error
  return result.value
}
/** 团队详情原位更新；聚焦示例消失后返回标题，不滚动或抢占其他控件。 */
export function TeamDetails(props: {
  team: ExpertTeam
  experts: readonly ExpertSummary[]
  busy?: boolean
  selecting?: { example?: string }
  error?: string
  refreshing?: boolean
  refreshLabel?: string
  onRefresh?: () => void
  close: () => void
  onSelect?: (example?: string) => void
  onCopy?: (() => void) | undefined
  onEdit?: (() => void) | undefined
  onDelete?: (() => void) | undefined
  /** 父目录在详情移除前捕获其持有的焦点，提交后按当前页面恢复。 */
  captureCloseFocus?: () => void
}) {
  const { locale, t } = useTeamLocale()

  const [prompt, setPrompt] = React.useState(false)
  const title = React.useRef<HTMLHeadingElement>(null)
  const captureCloseFocus = React.useRef(props.captureCloseFocus)
  React.useLayoutEffect(() => { captureCloseFocus.current = props.captureCloseFocus })
  React.useLayoutEffect(() => () => {
    const dialog = title.current?.closest('[role="dialog"]')
    if (dialog?.contains(dialog.ownerDocument.activeElement)) captureCloseFocus.current?.()
  }, [])
  const focusTitle = React.useCallback(() => title.current, [])
  const retry = useLibraryRemovalFocus(focusTitle)
  const [focusedExample, setFocusedExample] = React.useState<string | null>(null)
  const exampleFocus = useLibraryRemovalFocus(focusTitle)
  const pendingClass = props.busy ? 'product-control-pending' : undefined
  const use = useEventHandler(() => { if (!props.busy) props.onSelect?.() })
  const tryExample = useEventHandler((example: string) => { if (!props.busy) props.onSelect?.(example) })
  const copy = useEventHandler(() => { if (!props.busy) props.onCopy?.() })
  const edit = useEventHandler(() => { if (!props.busy) props.onEdit?.() })
  const remove = useEventHandler(() => { if (!props.busy) props.onDelete?.() })
  const togglePrompt = useEventHandler(() => { setPrompt(shown => !shown) })
  return (<Modal open title={t('team.detailTitle', { name: props.team.name })} closeLabel={t('settings.promptClose')} onClose={props.close}
    className={css.wideModal} contentClassName={css.modalContent}
    footer={props.onRefresh || props.error ? <LibraryReadFeedback error={props.error} busy={props.refreshing ?? false}
      locked={props.busy ?? false} retryLabel={props.refreshLabel ?? t('team.reload')} retryRef={retry}
      focusTarget={focusTitle} onRetry={props.onRefresh} /> : undefined}>
    <div className={css.details} data-testid="team-details">
      <header className={css.detailsHead}>
        <TeamAvatars team={props.team} experts={props.experts} large/>
        <div>
          <div className={css.detailsName}>
            <h2 ref={title} tabIndex={-1}>{props.team.name}</h2>
            {props.team.tags.map(tag => <Tag key={tag}>{tag}</Tag>)}
          </div>
          <p className={css.detailsMeta}>
            {t(props.team.company ? 'team.fromMarket' : 'team.fromMine')} · {t('team.memberCount', { count: props.team.members.length })}</p>
          <div className={css.row}>
            {props.onSelect && (<Button variant="primary" aria-disabled={props.busy} className={pendingClass}
              aria-busy={props.selecting !== undefined && props.selecting.example === undefined} onClick={use}>
              <IconSendOutlineMedium size={16}/>{t('team.use')}</Button>)}
            {props.onCopy && (<Button variant="outline" aria-disabled={props.busy} className={pendingClass} onClick={copy}>
              <IconCopyOutlineMedium size={16}/>{t('team.copy')}</Button>)}
            {props.onEdit && (<Button variant="outline" aria-disabled={props.busy} className={pendingClass}
              onClick={edit}>{t('team.edit')}</Button>)}
          </div>
        </div>
      </header>
      <p>{props.team.description}</p>
      <section>
        <h3>
          <IconSparkleMedium />{t('team.examplesHeading')}</h3>
        <div className={css.examples}>
          {[...new Set(props.team.examples)].map(example => (<LibraryItemButton item={example} variant="outline" key={example}
            ref={example === focusedExample ? exampleFocus : undefined}
            disabled={!props.onSelect} aria-disabled={props.busy || !props.onSelect}
            className={props.onSelect && pendingClass} aria-busy={props.selecting?.example === example}
            onItemFocus={setFocusedExample} onActivate={tryExample}>
            <span>“{example}”</span>
            <IconSendOutlineMedium size={16}/>
          </LibraryItemButton>))}
        </div>
        <p className={css.note}>{t('team.examplesHint')}</p>
      </section>
      <section>
        <h3>
          <IconUsersOutlineMedium />{t('team.members')}</h3>
        <MemberList team={props.team} experts={props.experts}/>
        <p className={css.note}>{t('team.membersHint')}</p>
        {teamHasNewerMembers(props.team, props.experts) && <p className={css.note}>{t('team.membersNewerHint')}</p>}
        <details>
          <summary>{t('team.assignments')}</summary>
          {props.team.members.map(member => (<p key={member.expertSlug}>
            <strong>
              {teamMemberName(props.experts, member.expertSlug, locale) ?? t('team.memberUnavailable')}
              ：
            </strong>
            {member.instructions}
          </p>))}
        </details>
      </section>
      <section>
        <h3>
          <IconFlatListOutlineMedium />{t('team.deliverablesHeading')}</h3>
        <p>{props.team.deliveryRequirements}</p>
        <Button variant="outline" onClick={togglePrompt} aria-expanded={prompt}>{t('team.viewCoordinator')}</Button>
        {prompt && (<TextArea rows={12} readOnly aria-label={t('team.coordinatorText')} value={effectiveCoordinator(props.team, locale)}/>)}
      </section>
      {props.onDelete && (<Button variant="outline" aria-disabled={props.busy} className={clsx(css.danger, props.busy && 'product-control-pending')}
        onClick={remove}>{t('team.delete')}</Button>)}
    </div>
  </Modal>)
}
export function TeamsPanel(props: {
  cache: ExpertClientState
  remote: TeamRemote
  startCreation?: (() => void) | undefined
  source?: 'company' | 'custom'
  active?: boolean
  onSaved?: () => void
  submitContent?: SubmitContent | undefined
  prepareSelect?: () => (team: ExpertTeam, example?: string) => TeamInsertion | Promise<TeamInsertion>
  onSelect?: (team: ExpertTeam, example?: string) => TeamInsertion | Promise<TeamInsertion>
}) {
  const { locale, t, error, setError, captureFeedback, directory, reload, snapshot, experts } = useTeamDirectoryView({
    cache: props.cache, remote: props.remote,
  })
  const [query, setQuery] = React.useState('')
  const searchField = React.useRef<HTMLInputElement>(null)
  const focusSearch = React.useCallback(() => searchField.current, [])
  const retry = useLibraryRemovalFocus(focusSearch)
  const [status, setStatus] = React.useState('')
  const [notice, setNotice] = React.useState<{ readonly key: AgencyKey; readonly id: number } | null>(null)
  const announce = (key: AgencyKey): void => { setNotice(current => ({ key, id: (current?.id ?? 0) + 1 })) }
  const { pending, isRunning, start, settle, clear } = useTeamOperation<{
    signal: AbortSignal
    teamId: string
    action: 'enable' | 'delete' | 'select'
    example?: string
  }>()
  const busy = pending !== null
  const directoryArea = React.useRef<HTMLElement>(null)
  const focusScope = props.active === false ? '' : props.source ?? ''
  const preserveActionFocus = useLibraryActionFocus(busy, focusScope, directoryArea, focusSearch)
  const preserveCloseFocus = useLibraryActionFocus(false, focusScope, directoryArea, focusSearch)
  const [detailsId, setDetailsId] = React.useState<string | null>(null)
  const details = snapshot?.teams.find(team => team.id === detailsId) ?? null
  const [editor, setEditor] = React.useState<{
    value?: TeamInput
    enabled: boolean
    revision: number
  } | null>(null)
  const closeEditor = useEventHandler(() => { preserveCloseFocus(); setEditor(null) })
  const [confirm, setConfirm] = React.useState<{
    team: ExpertTeam
    action: 'enable' | 'delete' | 'select'
    example?: string
    snapshot: TeamSnapshot
    returnFocus: HTMLElement | null
  } | null>(null)
  React.useEffect(() => {
    clear()
    setNotice(null)
    setDetailsId(null)
    setConfirm(null)
    setEditor(null)
    // The shared directory hook owns subscriptions and request cancellation.
  }, [props.remote, props.cache, clear])
  React.useEffect(() => {
    if (detailsId !== null && !details) setDetailsId(null)
    if (!snapshot) {
      setConfirm(null)
    }
  }, [snapshot, detailsId, details])
  const { refresh: refreshDirectory, getSignal } = directory
  React.useEffect(() => {
    if (!props.active) return
    let live = true
    const signal = getSignal()
    if (!signal || signal.aborted) return
    const feedback = captureFeedback()
    void props.cache.catalog.refresh(props.source === 'company').then(() => {
      if (live && !signal.aborted) return refreshDirectory(feedback)
    }).catch((cause: unknown) => { if (live && !signal.aborted) feedback.onError?.(cause) })
    return () => { live = false }
  }, [props.active, props.source, props.remote, props.cache, refreshDirectory, getSignal, captureFeedback])
  const change = async (
    team: ExpertTeam, action: 'enable' | 'delete' | 'select', example?: string, reviewed?: TeamSnapshot, returnFocus?: HTMLElement | null,
  ) => {
    const signal = getSignal()
    if (isRunning() || !snapshot || !signal || signal.aborted)
      return
    if (reviewed && !teamReviewIsCurrent(team, reviewed, snapshot)) {
      setConfirm(null)
      setError({ key: 'error.conflict' })
      return
    }
    const revision = (reviewed ?? snapshot).revision
    const enabling = action !== 'delete' &&
            (action === 'select' || !snapshot.enabledTeams.includes(team.id))
    if (enabling && !teamHasPinnedMembers(team)) {
      setError({ key: 'team.membersOutdated' })
      return
    }
    const missing = team.members.filter(m => !snapshot.enabledExperts.includes(m.expertSlug))
    if (!reviewed && (action === 'delete' || (enabling && missing.length))) {
      const origin = directoryArea.current?.ownerDocument.activeElement
      setConfirm({ team, action, example, snapshot, returnFocus: origin instanceof HTMLElement ? origin : null })
      setError(null)
      return
    }
    const isListedEnabled = (slug: string) => snapshot.enabledExperts.includes(slug)
      && experts.some(expert => expert.slug === slug && !expert.teamMember)
    const started = props.cache.teams.getSnapshot()
    if (action === 'enable') preserveActionFocus(returnFocus)
    start({ signal, teamId: team.id, action, example })
    try {
      const insert = action === 'select' ? props.prepareSelect?.() ?? props.onSelect : undefined
      if (action === 'delete') {
        const next = await unwrap(props.remote.deleteTeam(team.id, revision, signal))
        if (isAborted(signal)) return
        preserveActionFocus()
        setConfirm(null)
        setDetailsId(null)
        announce('team.deleted')
        await acceptTeamMutation(props.cache, next, started, signal)
      }
      else {
        if (action === 'enable' ||
                    !snapshot.enabledTeams.includes(team.id) ||
                    missing.length) {
          const next = await unwrap(props.remote.setTeamEnabled(team.id, enabling, revision, signal))
          if (isAborted(signal)) return
          setConfirm(null)
          await acceptTeamMutation(props.cache, next, started, signal)
        }
        if (isAborted(signal)) return
        if (action === 'select') {
          const selected = teamForDraft(props.cache, team.id, locale)
          const inserted = await insert?.(selected, example)
          if (isAborted(signal)) return
          if (!inserted) {
            setError({ key: 'team.insertAfterEnableFailed' })
            return
          }
          if (inserted !== 'cancelled') setDetailsId(null)
        }
        if (!enabling && team.members.some(member => isListedEnabled(member.expertSlug))) announce('team.disabledMembersKept')
      }
      setError(null)
      setConfirm(null)
    }
    catch (cause) {
      if (!isAborted(signal)) setError({ failure: cause })
    }
    finally {
      settle(signal)
    }
  }
  const copy = (team: ExpertTeam) => {
    if (!snapshot) return
    setDetailsId(null)
    const { id: _id, company: _company, ...value } = team
    setEditor({
      value: {
        ...structuredClone(value),
        members: value.members.map(member => ({ ...member,
          expertSlug: experts.find(expert => expert.slug === member.expertSlug)?.packageSlug ?? member.expertSlug,
        })),
        name: customCopyName(team.name, t('team.copyName', { name: '' }), snapshot.teams.map(team => team.name)),
      },
      enabled: false,
      revision: snapshot.revision,
    })
  }
  const index = React.useMemo(() => teamSearchIndex(snapshot?.teams ?? [], directory.experts), [snapshot?.teams, directory.experts])
  const filtered = index.search(query).filter(team => Boolean('company' in team && team.company) === (props.source === 'company')
        && (!status || (snapshot?.enabledTeams.includes(team.id) ?? false) === (status === 'enabled')))
  const edit = (team: ExpertTeam) => {
    if (snapshot) setEditor({ value: team, enabled: snapshot.enabledTeams.includes(team.id), revision: snapshot.revision })
  }
  const confirmDescription = ({ action, team }: NonNullable<typeof confirm>) => {
    if (action === 'delete') return t('team.deleteHint', { name: team.name })
    const missing = team.members.filter(m => !snapshot?.enabledExperts.includes(m.expertSlug))
      .map(m => teamMemberName(experts, m.expertSlug, locale) ?? t('team.memberMissing'))
    return t('team.enableMembersHint', { names: missing.join(locale === 'en' ? ', ' : '、') })
  }
  const resetFilters = useEventHandler(() => {
    setQuery('')
    setStatus('')
    if (searchField.current) focusWithoutRing(searchField.current)
  })
  const clearNotice = useEventHandler(() => { setNotice(null) })
  const toggleTeam = useEventHandler((team: ExpertTeam) => { void change(team, 'enable') })
  const selectTeam = useEventHandler((team: ExpertTeam) => { void change(team, 'select') })
  const viewTeam = useEventHandler((team: ExpertTeam) => { setDetailsId(team.id) })
  const closeDetails = useEventHandler(() => { if (!isRunning()) setDetailsId(null) })
  const copyDetails = useEventHandler(() => { if (details) copy(details) })
  const selectDetails = useEventHandler((example?: string) => { if (details) void change(details, 'select', example) })
  const editDetails = useEventHandler(() => { if (details) { edit(details); setDetailsId(null) } })
  const deleteDetails = useEventHandler(() => { if (details) void change(details, 'delete') })
  const cancelConfirm = useEventHandler(() => { if (!isRunning()) setConfirm(null) })
  const acceptConfirm = useEventHandler(() => {
    if (confirm) void change(confirm.team, confirm.action, confirm.example, confirm.snapshot, confirm.returnFocus)
  })
  const readLatest = useEventHandler(async () => {
    const signal = getSignal()
    if (!signal) throw new DOMException('Expert panel is unavailable', 'AbortError')
    signal.throwIfAborted()
    await props.cache.teams.refresh()
    signal.throwIfAborted()
    await props.cache.catalog.refresh()
    signal.throwIfAborted()
    const latest = props.cache.teams.getSnapshot()
    if (!latest) throw new DOMException('Expert teams disconnected', 'AbortError')
    return latest
  })
  const save = useEventHandler(async (value: TeamInput, enabled: boolean, revision?: number) => {
    const signal = getSignal()
    if (!signal || !editor) return
    signal.throwIfAborted()
    const started = props.cache.teams.getSnapshot()
    const next = await unwrap(props.remote.saveTeam(value, enabled, revision ?? editor.revision, signal))
    signal.throwIfAborted()
    try {
      await acceptTeamMutation(props.cache, next, started, signal)
    } catch (cause) {
      if (!signal.aborted) setError({ failure: cause })
    }
    if (signal.aborted) return
    closeEditor()
    announce('team.saved')
    props.onSaved?.()
  })
  const cardItems = (team: ExpertTeam, revision: number) => {
    const { submitContent } = props
    const copyItem = { id: 'copy', label: t('team.copy'), icon: <IconCopyOutlineMedium size={16} />, onSelect: () => { copy(team) } }
    if (team.company) return [copyItem]
    return [
      { id: 'edit', label: t('team.edit'), icon: <IconEditOutlineMedium size={16} />, onSelect: () => { edit(team) } },
      copyItem,
      ...(submitContent ? [{ id: 'submit', label: t('custom.submitCompany'), icon: <IconSendOutlineMedium size={16} />, onSelect: () => {
        submitContent({ name: team.name, prepare: async (signal) => {
          signal.throwIfAborted()
          const value = await unwrap(props.remote.exportTeam(team.id, revision, signal))
          signal.throwIfAborted()
          return value
        } })
      } }] : []),
      { id: 'delete', label: t('team.delete'), icon: <IconTrashOutlineMedium size={16} />, danger: true,
        pending: busy && pending.teamId === team.id && pending.action === 'delete', onSelect: () => void change(team, 'delete') },
    ]
  }
  const list = () => {
    if (!snapshot) return !error && <div role="status" aria-label={t('team.loading')} className="product-capability-pending">
      <StateDot state="ongoing" size={14} className="product-read-indicator" />
    </div>
    if (filtered.length > 0) return <div className={css.cardGrid} data-testid="team-grid">
      {filtered.map((team) => {
        const enabled = snapshot.enabledTeams.includes(team.id)
        const issue = enabled || !teamHasPinnedMembers(team) ? teamIssue(team, experts, snapshot.enabledExperts) : undefined
        const active = busy && pending.teamId === team.id ? pending.action : undefined
        return <LibraryCard key={team.id} item={team} testId="team-card" name={team.name} description={team.description}
          avatar={<div className={css.cardStack}><TeamAvatars team={team} experts={experts} /></div>}
          metadata={<>
            <Tag tone="neutral">{t('team.memberCount', { count: team.members.length })}</Tag>
            {issue && <Tag tone="warning">{t(issue)}</Tag>}
            {!issue && teamHasNewerMembers(team, experts) && <Tag>{t('team.membersNewer')}</Tag>}
          </>}
          enabled={enabled} locked={busy} pending={active === 'enable'} enabledLabel={t('settings.enabled')} disabledLabel={t('settings.disabled')}
          toggle={toggleTeam} useLabel={t('expert.use')} using={active === 'select'} onUse={selectTeam}
          viewLabel={t('settings.viewPrompt')} onView={viewTeam}
          moreItems={cardItems(team, snapshot.revision)} moreLabel={`${t('settings.more')}: ${team.name}`} />
      })}
    </div>
    if (query.trim() || status) return <LibraryEmpty title={t('team.noMatch')} resetLabel={t('settings.empty.reset')} onReset={resetFilters} />
    return <LibraryEmpty title={t(props.source === 'company' ? 'team.marketEmpty' : 'team.mineEmpty')}
      hint={t(props.source === 'company' ? 'team.marketEmptyHint' : 'team.mineEmptyHint')} resetLabel={t('settings.empty.reset')} />
  }
  return (<section ref={directoryArea} className={css.section} id="aag-team-source-panel">
    <LibraryFilters filters={[statusFilter('aag-team-status', status, setStatus, t)]} searchRef={searchField}
      search={{ id: 'aag-team-search', 'aria-label': t('team.search'), placeholder: t('team.searchPlaceholder'), value: query,
        onChange: (event) => { setQuery(event.currentTarget.value) } }}>
      {props.startCreation && <Button variant="primary" size="sm" icon={<IconPlusOutlineMedium size={16} />}
        onClick={props.startCreation}>{t('creation.team')}</Button>}
    </LibraryFilters>
    <LibraryReadFeedback error={!details && !confirm ? error : undefined} busy={directory.refreshing}
      retryRef={retry} retryLabel={t('team.reload')} focusTarget={focusSearch} onRetry={reload} />
    {notice && <Toast key={notice.id} tone="success" text={t(notice.key)} onDone={clearNotice} />}
    {list()}
    {details && (<TeamDetails team={details} experts={experts} busy={busy} error={confirm ? undefined : error}
      captureCloseFocus={preserveCloseFocus} refreshing={directory.refreshing} onRefresh={reload}
      selecting={busy && pending.teamId === details.id && pending.action === 'select' ? { example: pending.example } : undefined}
      close={closeDetails} onCopy={copyDetails} onSelect={selectDetails}
      onEdit={details.company ? undefined : editDetails} onDelete={details.company ? undefined : deleteDetails}/>)}
    {editor && (<TeamEditor initial={editor.value} experts={directory.experts} enabled={editor.enabled}
      enabledExperts={snapshot?.enabledExperts ?? []} signal={getSignal()} close={closeEditor} refresh={readLatest} save={save}/>)}
    {confirm && (<TeamConfirm title={confirm.action === 'delete' ? t('team.deleteTitle') : t('team.enableMembers')}
      description={confirmDescription(confirm)} label={confirm.action === 'delete' ? t('team.confirmDelete') : t('team.enableWithMembers')}
      danger={confirm.action === 'delete'} busy={busy} error={error} onCancel={cancelConfirm} onConfirm={acceptConfirm} />)}
  </section>)
}
