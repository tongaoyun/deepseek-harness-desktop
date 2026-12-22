import { localizedExpertName, localizedExpertDescription } from '../names.ts'
import { useVirtualizer } from '@tanstack/react-virtual'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { expertSearchKeys } from './catalog-search.ts'
import { useTeamLocale } from './team-locale.ts'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import {
  adjacentItem, LibraryEditorFooter, LibraryFilters, LibraryItemButton, rangeWithFocusedItem, statusFilter, useLibraryRemovalFocus,
} from './library-ui.tsx'
import { useEventHandler } from './use-event-handler.ts'
import { useKeyedRef } from './use-keyed-ref.ts'
import React from 'react'
import clsx from 'clsx'
import type { AgencyKey } from './locales.ts'
import { expertMessage, type ExpertMessage } from './expert-mutations.ts'
import { effectiveCoordinator, teamInputSchema, type TeamInput, type TeamSnapshot } from '../team-contract.ts'
import { isExpertConflict, type ExpertSummary } from '../expert-contract.ts'
import { TextArea } from './text-area.tsx'
import css from './Experts.module.css'
import {
  Button, Input, Modal, SegmentedControl, focusWithoutRing, IconPlusOutlineMedium, IconRefreshOutlineMedium, IconTrashOutlineMedium,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ConflictReview, DiscardConfirm, useDraftGuard } from './editor-draft.tsx'
import { CONTENT_CATEGORIES, resolveContentCategory } from '@deepseek-harness/product/content-categories'
import { TeamConfirm, Avatar, teamMemberName } from './team-shared.tsx'
import { TeamDetails } from './team-ui.tsx'
import { filterTeamMemberCandidates, type TeamMemberPickerStatus } from './team-member-picker.ts'

/** Dictionary key naming each validated field. */
const FIELD_LABELS: Readonly<Record<string, AgencyKey>> = {
  name: 'team.name',
  description: 'custom.description',
  goal: 'team.goal',
  constraints: 'team.constraints',
  deliveryRequirements: 'team.deliverables',
  members: 'team.members',
  examples: 'team.examples',
  coordinatorPrompt: 'team.coordinator',
}
const PICKER_ROW = 72

type MemberInput = TeamInput['members'][number]
type TextFieldName = 'name' | 'description' | 'goal' | 'constraints' | 'deliveryRequirements'
type FieldEvent = React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>

/** Labelled team text; several rows use a textarea. */
function TeamTextField({ label, name, value, max, rows = 1, requiredLabel, onChange }: {
  readonly label: string
  readonly name: TextFieldName
  readonly value: string
  readonly max: number
  readonly rows?: number
  /** Shown beside the label; omitted for an optional field. */
  readonly requiredLabel?: string
  readonly onChange: (name: TextFieldName, value: string) => void
}) {
  const change = useEventHandler((event: FieldEvent) => { onChange(name, event.target.value) })
  const field = { name, value, maxLength: max, required: requiredLabel !== undefined, onChange: change, 'aria-label': label }
  return <label className={css.field}>
    <span>{label}{requiredLabel !== undefined && <small>{requiredLabel}</small>}</span>
    {rows > 1 ? <TextArea {...field} rows={rows} /> : <Input {...field} />}
  </label>
}

/** Duty, instructions and position of one team member. */
function TeamMemberFields(props: {
  readonly member: MemberInput
  readonly expert: ExpertSummary | undefined
  readonly name: string
  readonly first: boolean
  readonly last: boolean
  readonly t: ReturnType<typeof useTeamLocale>['t']
  readonly removeButtons: React.RefObject<Map<string, HTMLButtonElement>>
  readonly dutyFields: React.RefObject<Map<string, HTMLInputElement>>
  readonly onChange: (slug: string, next: Partial<MemberInput>) => void
  readonly onReplace: (slug: string) => void
  readonly onRemove: (slug: string) => void
  readonly onMove: (slug: string, direction: -1 | 1, trigger: HTMLButtonElement) => void
}) {
  const { member, name, t } = props
  const slug = member.expertSlug
  const removeButton = useKeyedRef(props.removeButtons, slug)
  const dutyField = useKeyedRef(props.dutyFields, slug)
  const changeDuty = useEventHandler((event: FieldEvent) => { props.onChange(slug, { duty: event.target.value }) })
  const changeInstructions = useEventHandler((event: FieldEvent) => { props.onChange(slug, { instructions: event.target.value }) })
  const moveUp = useEventHandler((event: React.MouseEvent<HTMLButtonElement>) => { props.onMove(slug, -1, event.currentTarget) })
  const moveDown = useEventHandler((event: React.MouseEvent<HTMLButtonElement>) => { props.onMove(slug, 1, event.currentTarget) })
  return <div className={css.memberCard} data-testid="team-member">
    <div className={css.row}>
      <Avatar expert={props.expert}/>
      <strong>{name}</strong>
      <LibraryItemButton item={slug} variant="outline" size="sm" className={css.iconButton} title={t('team.replace')}
        aria-label={t('team.replaceMember', { name })} onActivate={props.onReplace}>
        <IconRefreshOutlineMedium />
      </LibraryItemButton>
      <LibraryItemButton item={slug} variant="outline" size="sm" ref={removeButton} className={clsx(css.iconButton, css.danger)}
        title={t('team.removeMember', { name })} aria-label={t('team.removeMember', { name })} onActivate={props.onRemove}>
        <IconTrashOutlineMedium />
      </LibraryItemButton>
    </div>
    <label className={css.field}>
      <span>{t('team.duty')}</span>
      <Input ref={dutyField} aria-label={t('team.duty')} value={member.duty} maxLength={100} onChange={changeDuty}/>
    </label>
    <details>
      <summary>{t('team.expandInstructions')}</summary>
      <label className={css.field}>
        <span>{t('team.instructions')}</span>
        <TextArea aria-label={t('team.instructions')} value={member.instructions} maxLength={2000} rows={3} onChange={changeInstructions}/>
      </label>
      <div className={css.row}>
        <Button variant="outline" className={css.memberMove} aria-disabled={props.first} onClick={moveUp}>{t('team.moveUp')}</Button>
        <Button variant="outline" className={css.memberMove} aria-disabled={props.last} onClick={moveDown}>{t('team.moveDown')}</Button>
      </div>
    </details>
  </div>
}

/** One task example; the key follows the example when others are removed. */
function TeamExampleField(props: {
  readonly id: string
  readonly label: string
  readonly value: string
  readonly removeLabel: string
  readonly removable: boolean
  readonly fields: React.RefObject<Map<string, HTMLTextAreaElement>>
  readonly onChange: (id: string, value: string) => void
  readonly onRemove: (id: string) => void
}) {
  const field = useKeyedRef(props.fields, props.id)
  const change = useEventHandler((event: FieldEvent) => { props.onChange(props.id, event.target.value) })
  return <label className={css.field}>
    <span>{props.label}</span>
    <TextArea ref={field} aria-label={props.label} value={props.value} maxLength={1000} rows={2} onChange={change}/>
    <LibraryItemButton item={props.id} variant="outline" disabled={!props.removable} onActivate={props.onRemove}>{props.removeLabel}</LibraryItemButton>
  </label>
}

/** 只挂载可见行与当前焦点项，按专家标识保留候选按钮；当前候选移除时将焦点交还搜索。 */
function MemberPicker(props: {
  experts: readonly ExpertSummary[]
  locale: 'zh' | 'en'
  query: string
  source: 'all' | 'company' | 'custom'
  division: string
  status: TeamMemberPickerStatus
  enabled: readonly string[]
  taken: readonly { expertSlug: string }[]
  replacing: number
  t: (key: AgencyKey) => string
  onQuery: (value: string) => void
  onSource: (value: 'all' | 'company' | 'custom') => void
  onDivision: (value: string) => void
  onStatus: (value: TeamMemberPickerStatus) => void
  onPick: (expert: ExpertSummary) => void
  close: () => void
}) {
  const options = [
    { value: '', label: props.t('settings.filter.allCategories') },
    ...CONTENT_CATEGORIES.map(category => ({ value: category.id, label: category[props.locale] })),
  ]
  const index = React.useMemo(() => new TextSearchIndex(props.experts, expertSearchKeys), [props.experts])
  const matches = filterTeamMemberCandidates(index, {
    source: props.source,
    division: props.division,
    status: props.status,
    enabled: props.enabled,
    taken: props.taken,
    replacing: props.replacing,
    query: props.query,
  })
  const scroller = React.useRef<HTMLDivElement>(null)
  const [focused, setFocused] = React.useState<string | null>(null)
  const search = React.useRef<HTMLInputElement>(null)
  const candidateFocus = useLibraryRemovalFocus(() => search.current)
  const focusedIndex = focused === null ? -1 : matches.findIndex(expert => expert.slug === focused)
  const rows = useVirtualizer({
    count: matches.length,
    getScrollElement: () => scroller.current,
    getItemKey: index => matches[index].slug,
    estimateSize: () => PICKER_ROW,
    overscan: 4,
    rangeExtractor: range => rangeWithFocusedItem(range, focusedIndex),
  })
  React.useEffect(() => {
    scroller.current?.scrollTo({ top: 0 })
  }, [props.query, props.source, props.division, props.status])
  return (<Modal open title={props.t('team.chooseMembers')} closeLabel={props.t('settings.promptClose')} onClose={props.close}
    className={css.wideModal}>
    <div className={css.details}>
      <LibraryFilters searchRef={search} filters={[
        { id: 'agt-picker-source', value: props.source, label: props.t('filter.source'),
          onChange: (value) => { props.onSource(value === 'company' || value === 'custom' ? value : 'all') }, options: [
            { value: 'all', label: props.t('filter.allSources') },
            { value: 'company', label: props.t('settings.source.company') },
            { value: 'custom', label: props.t('custom.source') },
          ] },
        { id: 'agt-picker-category', value: props.division, label: props.t('settings.filter.category'), onChange: props.onDivision, options },
        statusFilter('agt-picker-status', props.status, (value) => { props.onStatus(value === 'enabled' || value === 'disabled' ? value : '') }, props.t),
      ]} search={{
        'aria-label': props.t('team.searchMembers'), placeholder: props.t('settings.search.placeholder'), value: props.query,
        ...{ 'data-modal-autofocus': true },
        onFocus: () => { setFocused(null) }, onChange: (event) => { props.onQuery(event.currentTarget.value) },
      }} />
      <p className={css.note} role="note">{props.t('team.disabledMembersHint')}</p>
      <div className={css.candidates} data-testid="member-candidates" ref={scroller}
        onFocusCapture={(event) => {
          const row = event.target.closest<HTMLElement>('[data-expert-slug]')
          setFocused(row?.dataset.expertSlug ?? null)
        }} onBlurCapture={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFocused(null)
        }}>
        {matches.length === 0 ? <p className={css.note}>{props.t('team.noMatchingExperts')}</p>
          : <div style={{ height: rows.getTotalSize(), position: 'relative' }}>{rows.getVirtualItems().map((row) => {
            const expert = matches[row.index]
            return <button ref={expert.slug === focused ? candidateFocus : undefined} type="button" className={css.candidate} key={expert.slug}
              data-expert-slug={expert.slug} style={{ top: row.start, height: row.size }} onClick={() => { props.onPick(expert) }}>
              <Avatar expert={expert} size={40}/>
              <span>
                <strong>{localizedExpertName(expert, props.locale)}</strong>
                <small>{resolveContentCategory(expert.division)[props.locale]} · {localizedExpertDescription(expert, props.locale)}</small>
              </span>
            </button>
          })}</div>}
      </div>
    </div>
  </Modal>)
}

const fresh = (t: (key: AgencyKey) => string): TeamInput => ({
  name: '',
  description: '',
  tags: [],
  goal: '',
  constraints: '',
  deliveryRequirements: t('team.defaultDeliverables'),
  members: [],
  examples: [t('team.defaultExample')],
  coordinatorMode: 'template',
  coordinatorTemplateId: 'general',
  coordinatorTemplateVersion: 1,
  coordinatorPrompt: '',
})
export function TeamEditor(props: {
  initial?: TeamInput
  experts: readonly ExpertSummary[]
  enabled: boolean
  enabledExperts: readonly string[]
  /** Cancellation for the mounted directory and its current Host. */
  signal?: AbortSignal
  save: (value: TeamInput, enabled: boolean, revision?: number) => Promise<void>
  close: () => void
  refresh: () => Promise<TeamSnapshot>
}) {
  const { locale, t } = useTeamLocale()

  const [draft, setDraft] = React.useState<TeamInput>(() => structuredClone(props.initial ?? fresh(t)))
  const [exampleKeys, setExampleKeys] = React.useState<readonly string[]>(() => draft.examples.map(() => randomUUID()))
  const memberButtons = React.useRef(new Map<string, HTMLButtonElement>())
  const memberFields = React.useRef(new Map<string, HTMLInputElement>())
  const selectedMember = React.useRef<string | null>(null)
  const movedMember = React.useRef<HTMLButtonElement | null>(null)
  React.useLayoutEffect(() => {
    const slug = selectedMember.current
    selectedMember.current = null
    const field = slug === null ? undefined : memberFields.current.get(slug)
    if (field) focusWithoutRing(field)
    const moved = movedMember.current
    movedMember.current = null
    if (moved && moved.ownerDocument.activeElement === moved.ownerDocument.body) focusWithoutRing(moved)
  }, [draft.members])
  const addMember = React.useRef<HTMLButtonElement>(null)
  const exampleFields = React.useRef(new Map<string, HTMLTextAreaElement>())
  const addedExample = React.useRef<string | null>(null)
  React.useLayoutEffect(() => {
    const key = addedExample.current
    addedExample.current = null
    const field = key === null ? undefined : exampleFields.current.get(key)
    if (field) focusWithoutRing(field)
  }, [exampleKeys])
  const [tagsInput, setTagsInput] = React.useState(() => draft.tags.join('，'))
  const tags = tagsInput.split(/[,，]/u).map(value => value.trim()).filter(Boolean)
  const original = React.useRef(draft)
  const form = React.useRef<HTMLFormElement>(null)
  const reviewArea = React.useRef<HTMLElement>(null)
  const reviewTrigger = React.useRef<HTMLButtonElement>(null)
  const operation = React.useRef(false)
  const [activity, setActivity] = React.useState<'save' | 'primary' | 'review' | null>(null)
  const busy = activity !== null
  const dirty = !deepEqualJson({ ...draft, tags }, original.current)
  const { discarding, requestClose: close, keepEditing } = useDraftGuard(dirty, busy, () => operation.current, props.close)
  const [failure, setError] = React.useState<ExpertMessage | null>(null)
  const error = failure === null ? '' : expertMessage(failure, t)
  const [needsReview, setNeedsReview] = React.useState(false)
  const [review, setReview] = React.useState<TeamSnapshot | null>(null)
  const [reviewedRevision, setReviewedRevision] = React.useState<number>()
  const [currentEnabled, setCurrentEnabled] = React.useState(props.enabled)
  const latestTeam = review?.teams.find(team => team.id === draft.id)
  const [picker, setPicker] = React.useState<number | null>(null)
  const [query, setQuery] = React.useState('')
  const [pickerSource, setPickerSource] = React.useState<'all' | 'company' | 'custom'>('all')
  const [pickerDivision, setPickerDivision] = React.useState('')
  const [pickerStatus, setPickerStatus] = React.useState<TeamMemberPickerStatus>('enabled')
  const [confirm, setConfirm] = React.useState<'restore' | 'enable' | null>(null)
  const [preview, setPreview] = React.useState(false)
  const patch = (next: Partial<TeamInput>) => { setDraft(value => ({ ...value, ...next })) }
  const changeText = useEventHandler((name: TextFieldName, value: string) => { patch({ [name]: value }) })
  const moveMember = useEventHandler((slug: string, direction: -1 | 1, trigger: HTMLButtonElement): void => {
    const index = draft.members.findIndex(member => member.expertSlug === slug)
    const next = index + direction
    if (operation.current || next < 0 || next >= draft.members.length) return
    movedMember.current = trigger.ownerDocument.activeElement === trigger ? trigger : null
    const members = [...draft.members];
    [members[index], members[next]] = [members[next], members[index]]
    patch({ members })
  })
  const changeMember = useEventHandler((slug: string, next: Partial<MemberInput>) => {
    patch({ members: draft.members.map(member => member.expertSlug === slug ? { ...member, ...next } : member) })
  })
  const removeMember = useEventHandler((slug: string) => {
    const adjacent = adjacentItem(draft.members, draft.members.findIndex(member => member.expertSlug === slug))
    const target = adjacent ? memberButtons.current.get(adjacent.expertSlug) : addMember.current
    if (target) focusWithoutRing(target, { preventScroll: true })
    patch({ members: draft.members.filter(member => member.expertSlug !== slug) })
  })
  const openPicker = (index: number) => {
    setQuery('')
    setPickerSource('all')
    setPickerDivision('')
    setPickerStatus('enabled')
    setPicker(index)
  }
  const pickNewMember = useEventHandler(() => { openPicker(-1) })
  const replaceMember = useEventHandler((slug: string) => { openPicker(draft.members.findIndex(member => member.expertSlug === slug)) })
  const closePicker = useEventHandler(() => { setPicker(null) })
  const pickExpert = useEventHandler((expert: ExpertSummary) => {
    selectedMember.current = expert.slug
    const description = localizedExpertDescription(expert, locale)
    const member = {
      expertSlug: expert.slug,
      duty: description.slice(0, 100) || t('team.defaultDuty'),
      instructions: description || t('team.defaultInstructions'),
    }
    patch({
      members: picker === -1
        ? [...draft.members, member]
        : draft.members.map((value, index) => index === picker ? { ...value, expertSlug: expert.slug } : value),
    })
    setPicker(null)
  })
  const changeExample = useEventHandler((id: string, value: string) => {
    patch({ examples: draft.examples.map((example, index) => exampleKeys[index] === id ? value : example) })
  })
  const removeExample = useEventHandler((id: string) => {
    const index = exampleKeys.indexOf(id)
    const adjacent = adjacentItem(exampleKeys, index)
    const field = adjacent === undefined ? undefined : exampleFields.current.get(adjacent)
    if (field) focusWithoutRing(field, { preventScroll: true })
    setExampleKeys(keys => keys.filter(key => key !== id))
    patch({ examples: draft.examples.filter((_, position) => position !== index) })
  })
  const addExample = useEventHandler(() => {
    const key: string = randomUUID()
    addedExample.current = key
    setExampleKeys(keys => [...keys, key])
    patch({ examples: [...draft.examples, ''] })
  })
  const changeTags = useEventHandler((event: FieldEvent) => { setTagsInput(event.target.value) })
  const openPreview = useEventHandler(() => { setPreview(true) })
  const closePreview = useEventHandler(() => { setPreview(false) })
  const changeCoordinatorMode = useEventHandler((mode: 'template' | 'custom') => {
    if (mode === 'template') patch({ coordinatorMode: 'template' })
    else patch({ coordinatorMode: 'custom', coordinatorPrompt: draft.coordinatorPrompt || effectiveCoordinator(draft, locale) })
  })
  const changeCoordinator = useEventHandler((event: FieldEvent) => { patch({ coordinatorPrompt: event.target.value }) })
  const missing = props.experts.filter(e => draft.members.some(m => m.expertSlug === e.slug) &&
        !props.enabledExperts.includes(e.slug))
  const submit = async (enabled: boolean, confirmed = false) => {
    const signal = props.signal
    if (operation.current || signal?.aborted || needsReview)
      return
    if (form.current?.reportValidity() === false)
      return
    if (tags.length > 3 || tags.some(tag => Array.from(tag).length > 16)) {
      setError({ key: 'team.tagsHint' })
      form.current?.querySelector<HTMLElement>('[name="tags"]')?.focus()
      return
    }
    if (draft.coordinatorMode === 'custom' && (!draft.coordinatorPrompt.trim() || Array.from(draft.coordinatorPrompt).length > 12000)) {
      setError({ key: 'team.coordinatorInvalid' })
      form.current?.querySelector<HTMLElement>('[name="coordinatorPrompt"]')?.focus()
      return
    }
    const parsed = teamInputSchema.safeParse({ ...draft, tags })
    if (!parsed.success) {
      const key = String(parsed.error.issues[0]?.path[0] ?? 'members')
      setError({ key: 'team.fieldInvalid', params: { field: FIELD_LABELS[key] ?? 'team.members' } })
      form.current?.querySelector<HTMLElement>(`[name="${key}"]`)?.focus()
      return
    }
    if (enabled && missing.length && !confirmed) {
      setConfirm('enable')
      return
    }
    operation.current = true
    setActivity(draft.id || enabled ? 'primary' : 'save')
    try {
      await props.save(parsed.data, enabled, reviewedRevision)
      if (!signal?.aborted) setError(null)
    }
    catch (cause) {
      if (signal?.aborted) return
      const conflict = isExpertConflict(cause)
      setError(conflict ? { key: 'custom.conflict' } : { failure: cause })
      if (conflict) {
        setNeedsReview(true)
        setReview(null)
        setConfirm(null)
      }
    }
    finally {
      operation.current = false
      setActivity(null)
    }
  }
  const saveDraft = useEventHandler(() => { void submit(false) })
  const savePrimary = useEventHandler(() => { void submit(draft.id ? currentEnabled : true) })
  const askRestore = useEventHandler(() => { setConfirm('restore') })
  const cancelConfirm = useEventHandler(() => { setConfirm(null) })
  const acceptConfirm = useEventHandler(() => {
    if (confirm === 'enable') { void submit(true, true); return }
    setConfirm(null)
    patch({ coordinatorMode: 'template', coordinatorPrompt: '' })
  })
  const readReview = useEventHandler(() => { void refreshReview() })
  const refreshReview = async () => {
    const signal = props.signal
    if (operation.current || signal?.aborted) return
    operation.current = true
    setActivity('review')
    try {
      const next = await props.refresh()
      signal?.throwIfAborted()
      setReview(next)
    }
    catch (cause) {
      const trigger = reviewTrigger.current
      if (trigger && reviewArea.current?.contains(trigger.ownerDocument.activeElement)) focusWithoutRing(trigger)
      setReview(null)
      if (!signal?.aborted) setError({ failure: cause })
    }
    finally { operation.current = false; setActivity(null) }
  }
  const continueReview = useEventHandler((useLatest: boolean) => {
    if (operation.current || !review)
      return
    const name = form.current?.querySelector<HTMLInputElement>('input[name="name"]')
    if (name && reviewArea.current?.contains(name.ownerDocument.activeElement)) focusWithoutRing(name)
    const latest = review.teams.find(team => team.id === draft.id)
    if (latest) original.current = latest
    if (useLatest && latest) {
      setDraft(structuredClone(latest))
      setExampleKeys(latest.examples.map(() => randomUUID()))
      setTagsInput(latest.tags.join('，'))
    }
    else if (draft.id && !latest) {
      const { id: _id, ...copy } = draft
      setDraft(copy)
    }
    setCurrentEnabled(latest ? review.enabledTeams.includes(latest.id) : false)
    setReviewedRevision(review.revision)
    setNeedsReview(false)
    setReview(null)
    setError(null)
  })
  const section = (title: string, children: React.ReactNode) => (<section className={css.formSection} aria-label={title}>
    <h4>{title}</h4>
    {children}
  </section>)
  const renderLatestTeam = (team: TeamSnapshot['teams'][number], enabledTeams: readonly string[]) => (<>
    <p>
      <strong>{team.name}</strong> ·{' '}
      {enabledTeams.includes(team.id)
        ? t('settings.enabled') : t('settings.disabled')}
    </p>
    <p>{team.description}</p>
    <p>{t('team.latestGoal')}{team.goal}</p>
    <p>{t('team.latestConstraints')}{team.constraints || t('team.notSet')}</p>
    <p>{t('team.latestDeliverables')}{team.deliveryRequirements}</p>
    {team.members.map(member => (<p key={member.expertSlug}>
      {teamMemberName(props.experts, member.expertSlug, locale) ?? t('team.memberUnavailable')}
      ：{member.duty}。{member.instructions}
    </p>))}
    <TextArea aria-label={t('team.latestCoordinator')} readOnly value={effectiveCoordinator(team, locale)} rows={8}/>
  </>)
  const reviewContent = () => {
    if (review === null) return undefined
    return latestTeam ? renderLatestTeam(latestTeam, review.enabledTeams) : <p>{t('team.reviewDeleted')}</p>
  }
  const confirmText = {
    restore: { title: t('team.restoreTitle'), description: t('team.restoreHint'), label: t('team.confirmRestore') },
    enable: {
      title: t('team.enableMembers'),
      description: t('team.enableMembersHint', { names: missing.map(e => localizedExpertName(e, locale)).join(locale === 'en' ? ', ' : '、') }),
      label: t('team.enableWithMembers'),
    },
  }
  const requiredLabel = t('custom.required')
  const coordinator = effectiveCoordinator(draft, locale)
  return (<Modal open closeLabel={t('settings.promptClose')} title={props.initial?.id ? t('team.edit') : t('creation.team')} onClose={close}
    className={css.wideModal} contentClassName={css.modalContent}
    footer={<LibraryEditorFooter editing={!!draft.id} busy={busy} saving={activity === 'save' || activity === 'primary' ? activity : false}
      blocked={needsReview} error={error} help={t('team.saveHint')} cancelLabel={t('custom.cancel')} saveLabel={t('custom.save')}
      primaryLabel={draft.id ? t('custom.saveChanges') : t('custom.saveEnable')} pendingLabel={t('custom.saving')}
      close={close} save={saveDraft} primary={savePrimary}/>}>
    <>
      <form ref={form} className={css.form} onSubmit={(event) => {
        event.preventDefault()
        void submit(currentEnabled)
      }}>
        <fieldset disabled={busy} aria-busy={busy}>
          {section(t('team.profile'), <>
            <TeamTextField label={t('team.name')} name="name" value={draft.name} max={40} requiredLabel={requiredLabel} onChange={changeText}/>
            <TeamTextField label={t('custom.description')} name="description" value={draft.description} max={160} rows={2}
              requiredLabel={requiredLabel} onChange={changeText}/>
            <label className={css.field}>
              <span>{t('team.tags')}</span>
              <Input aria-label={t('team.tags')} name="tags" value={tagsInput} placeholder={t('team.tagsPlaceholder')} onChange={changeTags}/>
              <small>{t('team.tagsHint')}</small>
            </label>
            <p className={css.note}>{t('team.avatarHint')}</p>
            <Button variant="outline" onClick={openPreview}>{t('team.preview')}</Button>
          </>)}
          {section(t('team.members'), <>
            <div className={css.row}>
              <span>{draft.members.length} / 8</span>
              <Button variant="outline" ref={addMember} disabled={draft.members.length >= 8} onClick={pickNewMember}>
                <IconPlusOutlineMedium />{t('team.addMember')}</Button>
            </div>
            {draft.members.map((member, index) => {
              const expert = props.experts.find(candidate => candidate.slug === member.expertSlug)
              return <TeamMemberFields key={member.expertSlug} member={member} expert={expert} t={t}
                name={expert ? localizedExpertName(expert, locale) : t('team.memberUnavailable')}
                first={index === 0} last={index === draft.members.length - 1} removeButtons={memberButtons} dutyFields={memberFields}
                onChange={changeMember} onReplace={replaceMember} onRemove={removeMember} onMove={moveMember}/>
            })}
          </>)}
          {section(t('team.collaboration'), <>
            <TeamTextField label={t('team.goal')} name="goal" value={draft.goal} max={2000} rows={3} requiredLabel={requiredLabel} onChange={changeText}/>
            <TeamTextField label={t('team.deliverables')} name="deliveryRequirements" value={draft.deliveryRequirements} max={2000} rows={3}
              requiredLabel={requiredLabel} onChange={changeText}/>
            <TeamTextField label={t('team.constraints')} name="constraints" value={draft.constraints} max={2000} rows={3} onChange={changeText}/>
          </>)}
          {section(t('team.coordinator'), <>
            <p className={css.note}>{t('team.coordinatorHint')}</p>
            <div className={css.row}>
              <SegmentedControl
                id="agt-coordinator-mode"
                label={t('team.coordinatorSource')}
                value={draft.coordinatorMode}
                options={[
                  { value: 'template', label: t('team.template') },
                  { value: 'custom', label: t('team.custom') },
                ]}
                onChange={changeCoordinatorMode}
              />
              <Button variant="outline" onClick={askRestore}>
                <IconRefreshOutlineMedium />{t('team.restoreTemplate')}</Button>
            </div>
            <TextArea name="coordinatorPrompt" className={css.coordinator} aria-label={t('team.coordinatorText')}
              readOnly={draft.coordinatorMode === 'template'} value={coordinator} onChange={changeCoordinator}/>
            <p className={css.note}>{t('team.coordinatorIncluded')} {Array.from(coordinator).length} / 12000
            </p>
          </>)}
          {section(t('team.examples'), <>
            {draft.examples.map((example, index) => <TeamExampleField key={exampleKeys[index]} id={exampleKeys[index]} value={example}
              label={`${t('team.examples')}${index + 1}`} removeLabel={t('team.removeExample')} removable={draft.examples.length > 1}
              fields={exampleFields} onChange={changeExample} onRemove={removeExample}/>)}
            <Button variant="outline" disabled={draft.examples.length >= 3} onClick={addExample}>
              <IconPlusOutlineMedium />{t('team.addExample')}</Button>
          </>)}
        </fieldset>
        {needsReview && <ConflictReview t={t} areaRef={reviewArea} triggerRef={reviewTrigger} busy={busy} reading={activity === 'review'}
          onRead={readReview} exists={latestTeam !== undefined} keepLabel={t('custom.keepDraft')} onContinue={continueReview}>
          {reviewContent()}
        </ConflictReview>}
      </form>
      {confirm && (<TeamConfirm busy={busy} error={error} {...confirmText[confirm]} danger={confirm !== 'enable'}
        onCancel={cancelConfirm} onConfirm={acceptConfirm} />)}
      {discarding && <DiscardConfirm t={t} keep={keepEditing} discard={props.close} />}
      {picker !== null && (<MemberPicker experts={props.experts} locale={locale} query={query} source={pickerSource}
        division={pickerDivision} status={pickerStatus} enabled={props.enabledExperts} taken={draft.members} replacing={picker} t={t}
        onQuery={setQuery}
        onSource={setPickerSource} onDivision={setPickerDivision} onStatus={setPickerStatus} close={closePicker} onPick={pickExpert}/>)}
      {preview && (<TeamDetails team={{ ...draft, tags, id: draft.id ?? 'team-preview' }} experts={props.experts} close={closePreview}/>)}
    </>
  </Modal>)
}
