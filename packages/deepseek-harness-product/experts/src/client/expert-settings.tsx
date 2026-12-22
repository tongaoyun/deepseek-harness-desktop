import clsx from 'clsx'
import React from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { errorMessage } from '@deepseek-ai/dsh-error'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import {
  Button, IconAgentPresetOutlineMedium, IconCopyOutlineMedium, IconEditOutlineMedium, IconPlusOutlineMedium, IconSendOutlineMedium,
  IconTrashOutlineMedium, IconUsersOutlineMedium, SegmentedTabs, StateDot, Tag, Toast, focusWithoutRing,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { type PropsLocale, type SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import { type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { DEFAULT_EXPERT_EMOJI, type CatalogSnapshot, type CustomExpertInput } from '../expert-contract.ts'
import { EXPERT_DIVISION_ORDER, localizedExpertDescription, localizedExpertName } from '../names.ts'
import { newExpertSlug } from '../package-manifest.ts'
import { type TeamSnapshot } from '../team-contract.ts'
import { commitBulk } from './bulk-operations.ts'
import { expertSearchKeys, searchExpertDirectory } from './catalog-search.ts'
import { type CatalogState, type ExpertView } from './catalog.ts'
import { type ExpertClientState } from './client-state.ts'
import { type SubmitContent } from './content-submission.ts'
import { customCopyName } from './copy-name.ts'
import { CustomDeleteDialog, CustomExpertEditor, type CustomEditorProps } from './custom-editor.tsx'
import { renamedManifest } from './package-files.ts'
import { expertAvatarIndexForDivision, expertAvatarUrl } from './expert-avatar.ts'
import { ExpertDetails } from './expert-details.tsx'
import { inputTriggerSourceName } from './expert-mentions.ts'
import { type AgencyAgentsRemoteApi, type ExpertMessage, expertMessage, writeEnabled } from './expert-mutations.ts'
import { expertDivisionFilterValues, sortExpertsByEnabled, sortExpertsByOrder } from './expert-order.ts'
import {
  LibraryCard, LibraryConfirm, LibraryEmpty, LibraryFilters, LibraryMoreMenu, LibraryReadFeedback, rangeWithFocusedItem, statusFilter,
  useLibraryActionFocus, useLibraryRemovalFocus, EXPERT_CARD_GAP, EXPERT_CARD_HEIGHT,
} from './library-ui.tsx'
import { type AgencyKey } from './locales.ts'
import { TeamLocaleContext } from './team-locale.ts'
import { TeamsPanel } from './team-ui.tsx'
import { isAborted } from './abort.ts'
import { useEventHandler } from './use-event-handler.ts'
import css from './Experts.module.css'

/** Detail read started by one card action. */
interface DetailRead { readonly kind: 'view' | 'edit'; readonly slug: string }

type SavingAction = { kind: 'toggle' | 'use' | 'delete'; slug: string } | { kind: 'bulk' }

/** One expert in the library list. */
function ExpertCard({ expert, enabled, saving, reading, locale, t, moreItems, onToggle, onUse, onView }: {
  readonly expert: ExpertView
  readonly enabled: ReadonlySet<string>
  readonly saving: SavingAction | null
  readonly reading: DetailRead | null
  readonly locale: 'zh' | 'en'
  readonly t: PropsLocale<'agency'>['t']
  readonly moreItems: (expert: ExpertView) => React.ComponentProps<typeof LibraryMoreMenu>['items']
  readonly onToggle: (expert: ExpertView) => void
  readonly onUse: (expert: ExpertView) => void
  readonly onView: (expert: ExpertView) => void
}) {
  const name = localizedExpertName(expert, locale)
  const isSaving = (kind: 'toggle' | 'use') => saving?.kind === kind && saving.slug === expert.slug
  return <LibraryCard item={expert} testId="expert-card" name={name}
    avatar={<img className={css.expertAvatar} src={expertAvatarUrl(expert)} width={44} height={44} loading="lazy" decoding="async" alt="" />}
    metadata={<>
      <Tag tone="neutral">{inputTriggerSourceName(expert.division, locale)}</Tag>
      {expert.conflict && <Tag tone="warning">{t('custom.nameConflict')}</Tag>}
    </>}
    description={localizedExpertDescription(expert, locale)}
    enabled={enabled.has(expert.slug)} disabled={expert.conflict === true} locked={saving !== null} pending={isSaving('toggle')}
    enabledLabel={t('settings.enabled')} disabledLabel={t('settings.disabled')} toggle={onToggle}
    useLabel={t('expert.use')} using={isSaving('use')} onUse={onUse} viewLabel={t('settings.viewPrompt')} onView={onView}
    viewing={reading?.kind === 'view' && reading.slug === expert.slug}
    moreLabel={`${t('settings.more')}: ${name}`} moreItems={moreItems(expert)} />
}

/** The page scrolls as one surface, with the focused expert retained across catalog updates. */
function ExpertCardWindow({ items, card }: {
  items: readonly ExpertView[]
  /** Card properties shared by every expert. */
  card: Omit<React.ComponentProps<typeof ExpertCard>, 'expert'>
}) {
  const grid = React.useRef<HTMLDivElement>(null)
  const page = () => grid.current?.closest<HTMLElement>('.product-capability-page') ?? null
  const [layout, setLayout] = React.useState({ columns: 2, margin: 0 })
  const [focused, setFocused] = React.useState<string | undefined>(undefined)
  React.useLayoutEffect(() => {
    const node = grid.current
    const scroller = page()
    if (!node || !scroller) return
    const measure = () => {
      const columns = Number(getComputedStyle(node).getPropertyValue('--expert-card-columns')) || 2
      const margin = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - scroller.clientTop
      setLayout(current => current.columns === columns && current.margin === margin ? current : { columns, margin })
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(node)
    if (scroller.firstElementChild) observer?.observe(scroller.firstElementChild)
    return () => observer?.disconnect()
  }, [])
  const itemKey = React.useCallback((index: number) => items[index].slug, [items])
  const pinned = React.useMemo(() => focused === undefined ? -1 : items.findIndex(item => item.slug === focused), [items, focused])
  const cards = useVirtualizer({
    count: items.length, lanes: layout.columns, gap: EXPERT_CARD_GAP, scrollMargin: layout.margin,
    getScrollElement: page, getItemKey: itemKey, estimateSize: () => EXPERT_CARD_HEIGHT,
    initialRect: { width: 0, height: window.innerHeight }, overscan: 4,
    rangeExtractor: range => rangeWithFocusedItem(range, pinned),
  })
  return <div ref={grid} className={css.cardWindow} role="list"
    style={{ height: cards.getTotalSize(), '--expert-card-gap': `${EXPERT_CARD_GAP}px` } as React.CSSProperties}
    onFocusCapture={(event) => { setFocused(event.target.closest<HTMLElement>('[data-expert-slug]')?.dataset.expertSlug) }}
    onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined) }}>
    {cards.getVirtualItems().map(row => <div key={items[row.index].slug} role="listitem" data-expert-slug={items[row.index].slug}
      aria-setsize={items.length} aria-posinset={row.index + 1}
      style={{ top: row.start - layout.margin, gridColumn: `${row.lane + 1} / span 1` }}>
      <ExpertCard expert={items[row.index]} {...card} />
    </div>)}
  </div>
}

function ExpertCardsSettings(props: PropsLocale<'agency'> & {
  fileActions: CustomEditorProps['fileActions']
  active?: boolean
  startCreation?: (kind: 'expert' | 'team') => void
  source: 'custom' | 'company'
  onSourceChange: (source: 'custom' | 'company') => void
  remote: AgencyAgentsRemoteApi
  submitContent?: SubmitContent | undefined
  prepareExpertUse: () => (expert: ExpertView) => void
  cache: ExpertClientState
  getActive: () => 'zh' | 'en'
}) {
  const searchField = React.useRef<HTMLInputElement>(null)
  const cached = props.cache.catalog.getSnapshot()
  const reloadEpoch = React.useRef(0)
  const [reloading, setReloading] = React.useState(false)
  const focusSearch = React.useCallback(() => searchField.current, [])
  const retry = useLibraryRemovalFocus(focusSearch)
  React.useEffect(() => {
    setReloading(false)
    return () => { reloadEpoch.current++ }
  }, [props.remote, props.cache])
  const [state, setState] = React.useState<CatalogState | null>(cached.revision < 0 ? null : cached)
  const [initialOrder, setInitialOrder] = React.useState<ReadonlyArray<string> | null>(
    cached.revision < 0 ? null : sortExpertsByEnabled(cached.experts, cached.enabled).map(expert => expert.slug),
  )
  const [error, setError] = React.useState<ExpertMessage | null>(null)
  const [query, setQuery] = React.useState('')
  const [division, setDivision] = React.useState('')
  const [status, setStatus] = React.useState('')
  const [details, setDetails] = React.useState<{ readonly expert: ExpertView; readonly prompt: string } | null>(null)
  const detailRequest = React.useRef<AbortController | null>(null)
  const [reading, setReading] = React.useState<DetailRead | null>(null)
  const cancelDetail = React.useCallback(() => { detailRequest.current?.abort(); detailRequest.current = null; setReading(null) }, [])
  React.useEffect(() => cancelDetail, [props.remote, props.cache, props.source, props.active, cancelDetail])
  const lifetime = React.useRef<AbortController | undefined>(undefined)
  React.useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => {
      controller.abort()
      if (lifetime.current === controller) lifetime.current = undefined
    }
  }, [props.remote, props.cache])
  const requestSignal = (): AbortSignal | undefined => {
    const signal = lifetime.current?.signal
    return signal && AbortSignal.any([signal, props.cache.catalog.signal])
  }
  const saving = React.useRef(false)
  const [savingAction, setSavingAction] = React.useState<SavingAction | null>(null)
  const isSaving = savingAction !== null
  const directoryArea = React.useRef<HTMLElement>(null)
  const preserveActionFocus = useLibraryActionFocus(isSaving, props.active === false ? '' : props.source,
    directoryArea, focusSearch)
  const { source, onSourceChange } = props
  const [editor, setEditor] = React.useState<
    { expert?: CustomExpertInput; enabled: boolean; revision: number; importOnly?: boolean } | null
  >(null)
  const [deleting, setDeleting] = React.useState<{ expert: ExpertView; revision: number } | null>(null)
  const [bulk, setBulk] = React.useState<{ targets: string[]; enabled: boolean } | null>(null)
  const [bulkError, setBulkError] = React.useState<ExpertMessage | null>(null)
  const [deleteError, setDeleteError] = React.useState<ExpertMessage | null>(null)
  const [notice, setNotice] = React.useState<{ readonly key: AgencyKey; readonly id: number } | null>(null)
  const announce = (key: AgencyKey): void => { setNotice(current => ({ key, id: (current?.id ?? 0) + 1 })) }

  const accept = async (catalog: CatalogSnapshot, started: CatalogState, signal?: AbortSignal): Promise<void> => {
    try {
      const current = await props.cache.catalog.acceptMutation(catalog, started)
      if (signal?.aborted) return
      setState(current)
      setError(null)
    } catch (cause: unknown) {
      if (!signal?.aborted) setError({ failure: cause })
    }
  }
  const fresh = (): CatalogState | null => {
    if (state === null) return null
    const latest = props.cache.catalog.getSnapshot()
    if (latest.revision < 0) return null
    if (latest.revision >= state.revision) return latest
    return state
  }
  const openEditor = (expert?: ExpertView): void => {
    const current = fresh()
    if (current === null || isSaving) return
    if (expert === undefined) { setEditor({ enabled: false, revision: current.revision, importOnly: true }); return }
    const revision = current.revision
    const enabled = current.enabled.has(expert.slug)
    const target = { kind: 'edit', slug: expert.slug } as const
    if (expert.custom) {
      readDetail(target, signal => props.remote.getCustomExpert(expert.slug, signal),
        (expert) => { setEditor({ expert, enabled, revision }) })
    } else {
      readDetail(target, signal => props.remote.importExpert(expert.slug, signal), (value) => {
        const original = localizedExpertName(expert, props.getActive())
        const suffix = ` ${props.getActive() === 'zh' ? '副本' : 'copy'}`
        const name = customCopyName(original, suffix, current.experts.flatMap(item => [item.name, item.nameEn]))
        const draft: CustomExpertInput = {
          ...value, slug: undefined, manifest: renamedManifest(value.manifest ?? '{}', newExpertSlug()), name,
          description: localizedExpertDescription(expert, props.getActive()).slice(0, 160), division: expert.division,
          emoji: expert.emoji || DEFAULT_EXPERT_EMOJI, avatar: expertAvatarIndexForDivision(expert.slug, expert.division),
        }
        setEditor({ expert: draft, enabled: false, revision })
      })
    }
  }
  const removeExpert = (reviewed: NonNullable<typeof deleting>): void => {
    const current = fresh()
    if (current === null || saving.current) return
    const slug = reviewed.expert.slug
    const latest = current.experts.find(expert => expert.slug === slug) ?? null
    if (current.revision !== reviewed.revision || !deepEqualJson(reviewed.expert, latest)) {
      setDeleting(null)
      setError({ key: 'error.conflict' })
      return
    }
    const started = props.cache.catalog.getSnapshot()
    const signal = requestSignal()
    if (!signal || signal.aborted) return
    saving.current = true
    setSavingAction({ kind: 'delete', slug })
    void props.remote.deleteCustomExpert(slug, reviewed.revision, signal)
      .then((result) => {
        signal.throwIfAborted()
        if (!result.ok) throw result.error
        preserveActionFocus()
        setDeleteError(null)
        setDeleting(null)
        announce('custom.deleted')
        void accept(result.value, started, signal)
      }).catch((cause: unknown) => {
        if (signal.aborted) return
        setDeleteError({ failure: cause })
      }).finally(() => { saving.current = false; setSavingAction(null) })
  }

  React.useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, props.cache.catalog.signal])
    const applySnapshot = (current: CatalogState): void => {
      setState(current)
      setInitialOrder(order => order ?? sortExpertsByEnabled(current.experts, current.enabled).map(expert => expert.slug))
    }
    const loadCatalog = async (): Promise<void> => {
      const listed = await props.cache.catalog.refresh()
      signal.throwIfAborted()
      applySnapshot(listed)
      const current = await props.cache.catalog.refresh(true)
      signal.throwIfAborted()
      applySnapshot(current)
      setError(null)
    }
    void loadCatalog().catch((cause: unknown) => { if (!signal.aborted) setError({ failure: cause }) })
    return () => { controller.abort() }
  }, [props.remote, props.cache])

  React.useEffect(() => props.cache.catalog.subscribe(() => {
    const current = props.cache.catalog.getSnapshot()
    if (current.revision < 0) {
      cancelDetail()
      setState(null)
      setInitialOrder(null)
      setDeleting(null)
      setBulk(null)
      setDetails(null)
      return
    }
    preserveActionFocus()
    setState(current)
    setInitialOrder(order => order ?? sortExpertsByEnabled(current.experts, current.enabled).map(expert => expert.slug))
  }), [props.remote, props.cache, cancelDetail, preserveActionFocus])

  const change = (expert: ExpertView, action: 'toggle' | 'use'): void => {
    const current = fresh()
    if (current === null || saving.current) return
    const next = new Set(current.enabled)
    if (action === 'use' || !next.delete(expert.slug)) next.add(expert.slug)
    const signal = requestSignal()
    if (!signal || signal.aborted) return
    const use = action === 'use' ? props.prepareExpertUse() : undefined
    preserveActionFocus()
    saving.current = true
    setSavingAction({ kind: action, slug: expert.slug })
    void (async () => {
      if (action === 'toggle' || !current.enabled.has(expert.slug)) {
        setState({ ...current, enabled: next })
        const saved = await writeEnabled(props.remote, props.cache, next, current.revision, signal)
        signal.throwIfAborted()
        setState(saved)
      }
      use?.(expert)
      setError(null)
      setDetails(null)
    })().catch(async (cause: unknown) => {
      if (signal.aborted) return
      const refreshed = await props.cache.catalog.refresh().catch(() => undefined)
      if (isAborted(signal)) return
      setState(refreshed ?? current)
      setError({ failure: cause, refreshed: refreshed !== undefined })
    }).finally(() => {
      saving.current = false
      setSavingAction(null)
    })
  }

  /** Show progress on the card that asked; asking for another card replaces the read. */
  const readDetail = <T,>(
    target: DetailRead, read: (signal: AbortSignal) => Promise<RemoteResult<T>>, accept: (value: T) => void,
  ): void => {
    if (props.active === false || deepEqualJson(reading, target)) return
    cancelDetail()
    const controller = new AbortController()
    detailRequest.current = controller
    setReading(target)
    void read(controller.signal).then((result) => {
      controller.signal.throwIfAborted()
      if (!result.ok) throw result.error
      accept(result.value)
      setError(null)
    }).catch((err: unknown) => {
      if (!controller.signal.aborted) setError({ failure: err })
    }).finally(() => { if (detailRequest.current === controller) { detailRequest.current = null; setReading(null) } })
  }

  const reload = useEventHandler((): void => {
    if (reloading) return
    const request = ++reloadEpoch.current
    const signal = props.cache.catalog.signal
    setReloading(true)
    void props.cache.catalog.refresh(true).then((current) => {
      if (request !== reloadEpoch.current || signal.aborted) return
      setState(current); setError(null)
    }).catch((cause: unknown) => {
      if (request === reloadEpoch.current && !signal.aborted) setError({ failure: cause })
    }).finally(() => {
      if (request === reloadEpoch.current) setReloading(false)
    })
  })
  const submitBulk = useEventHandler((): void => {
    const signal = requestSignal()
    if (bulk === null || saving.current || !signal || signal.aborted) return
    saving.current = true
    setSavingAction({ kind: 'bulk' })
    void commitBulk(props.remote, bulk.targets, bulk.enabled, signal).then((value) => {
      signal.throwIfAborted()
      setState(props.cache.catalog.acceptEnabled(value)); setBulkError(null); setBulk(null)
    }).catch((cause: unknown) => { if (!signal.aborted) setBulkError({ failure: cause }) })
      .finally(() => { saving.current = false; setSavingAction(null) })
  })
  const settingsIndex = React.useMemo(() => {
    const experts = state?.experts ?? []
    const ordered = initialOrder === null
      ? sortExpertsByEnabled(experts, state?.enabled ?? new Set<string>())
      : sortExpertsByOrder(experts, initialOrder)
    const listed = ordered.filter(expert => !expert.teamMember && (source === 'company' ? expert.company === true : expert.custom))
    return new TextSearchIndex(listed, expertSearchKeys)
  }, [state, initialOrder, source])

  const { t } = props
  const locale = props.getActive()
  const enabled = state?.enabled ?? new Set<string>()
  const filtered = searchExpertDirectory(settingsIndex, query, division)
    .filter(expert => status === '' || enabled.has(expert.slug) === (status === 'enabled'))
  const hasFilter = query.trim() !== '' || division !== '' || status !== ''
  const resetFilters = useEventHandler((): void => {
    setQuery(''); setDivision(''); setStatus('')
    if (searchField.current) focusWithoutRing(searchField.current)
  })
  const toggleExpert = useEventHandler((expert: ExpertView) => { change(expert, 'toggle') })
  const selectExpert = useEventHandler((expert: ExpertView) => { change(expert, 'use') })
  const viewExpert = useEventHandler((expert: ExpertView) => {
    readDetail({ kind: 'view', slug: expert.slug },
      signal => props.remote.getPrompt(expert.slug, expert.division, signal), ({ prompt }) => { setDetails({ expert, prompt }) })
  })
  const createExpert = useEventHandler(() => { props.startCreation?.('expert') })
  const clearNotice = useEventHandler(() => { setNotice(null) })
  const closeBulk = useEventHandler(() => { if (!saving.current) setBulk(null) })
  const closeDelete = useEventHandler(() => { if (!saving.current) setDeleting(null) })
  const confirmDelete = useEventHandler(() => { if (deleting) removeExpert(deleting) })
  const closeEditor = useEventHandler(() => { preserveActionFocus(); setEditor(null) })
  const prepareSave = useEventHandler(() => {
    const started = props.cache.catalog.getSnapshot()
    const signal = requestSignal()
    return (catalog: CatalogSnapshot) => {
      closeEditor()
      if (!editor?.expert?.slug) { onSourceChange('custom'); setQuery(''); setDivision(''); setStatus('') }
      announce('custom.saved')
      void accept(catalog, started, signal)
    }
  })
  const closeDetails = useEventHandler(() => {
    if (saving.current) return
    preserveActionFocus()
    setDetails(null)
  })
  const bulkItem = (next: boolean) => {
    const targets = filtered.filter(expert => !expert.conflict && enabled.has(expert.slug) !== next).map(expert => expert.slug)
    return {
      id: next ? 'enable' : 'disable', label: t(next ? 'bulk.enable' : 'bulk.disable'), disabled: state === null || !targets.length,
      onSelect: () => { setBulkError(null); setBulk({ targets, enabled: next }) },
    }
  }
  const cardItems = (expert: ExpertView) => {
    const { submitContent } = props
    const pending = reading?.kind === 'edit' && reading.slug === expert.slug
    if (!expert.custom) return [
      { id: 'copy', label: t('custom.copy'), icon: <IconCopyOutlineMedium size={16} />, pending, onSelect: () => { openEditor(expert) } },
    ]
    return [
      { id: 'edit', label: t('custom.edit'), icon: <IconEditOutlineMedium size={16} />, pending, onSelect: () => { openEditor(expert) } },
      ...(submitContent ? [{ id: 'submit-company', label: t('custom.submitCompany'), icon: <IconSendOutlineMedium size={16} />, onSelect: () => {
        submitContent({ name: localizedExpertName(expert, locale), prepare: async (signal) => {
          signal.throwIfAborted()
          const result = await props.remote.exportExpert(expert.slug, signal)
          signal.throwIfAborted()
          if (!result.ok) throw result.error
          return result.value
        } })
      } }] : []),
      { id: 'delete', label: t('custom.delete'), icon: <IconTrashOutlineMedium size={16} />, danger: true,
        pending: savingAction?.kind === 'delete' && savingAction.slug === expert.slug, onSelect: () => {
          if (state === null) return
          setDeleting({ expert, revision: state.revision }); setDeleteError(null)
        } },
    ]
  }
  const list = () => {
    if (state === null) return error === null && <div role="status" aria-label={t('settings.loading')} className="product-capability-pending">
      <StateDot state="ongoing" size={14} className="product-read-indicator" />
    </div>
    if (filtered.length > 0) return <ExpertCardWindow items={filtered} card={{
      enabled, saving: savingAction, reading, locale, t, moreItems: cardItems,
      onToggle: toggleExpert, onUse: selectExpert, onView: viewExpert,
    }} />
    if (hasFilter) return <LibraryEmpty title={t('settings.empty')} resetLabel={t('settings.empty.reset')} onReset={resetFilters} />
    return source === 'custom'
      ? <LibraryEmpty title={t('custom.emptyTitle')} hint={t('custom.emptyHint')} resetLabel={t('settings.empty.reset')} />
      : <LibraryEmpty title={t('settings.market.empty')} resetLabel={t('settings.empty.reset')} />
  }
  const current = details === null ? undefined : state?.experts.find(expert => expert.slug === details.expert.slug)
  const selectDetails = useEventHandler(() => { if (current) change(current, 'use') })
  return <section ref={directoryArea} className={css.section} id="aag-expert-source-panel">
    {state?.experts.some(expert => expert.conflict) && <div className={css.error} role="alert">{t('custom.nameConflictHint')}</div>}
    <LibraryFilters searchRef={searchField}
      filters={[
        { id: 'aag-filter-category', value: division, label: t('settings.filter.category'), onChange: setDivision,
          options: expertDivisionFilterValues().map(value => ({
            value, label: value === '' ? t('settings.filter.allCategories') : inputTriggerSourceName(value, locale),
          })) },
        statusFilter('aag-filter-status', status, setStatus, t),
      ]}
      search={{ id: 'aag-filter-search', value: query, placeholder: t('settings.search.placeholder'), 'aria-label': t('settings.search'),
        onChange: (event) => { setQuery(event.currentTarget.value) } }}>
      <LibraryMoreMenu label={t('settings.more')} variant="outline" locked={isSaving} items={[
        ...(source === 'custom' ? [{ id: 'import', label: t('custom.importPackage'), disabled: state === null, onSelect: () => { openEditor() } }] : []),
        bulkItem(true), bulkItem(false),
      ]} />
      {props.startCreation && <Button variant="primary" size="sm" icon={<IconPlusOutlineMedium size={16} />}
        onClick={createExpert}>{t('creation.expert')}</Button>}
    </LibraryFilters>
    <LibraryReadFeedback error={error === null || details !== null ? null : expertMessage(error, t)} busy={reloading} retryRef={retry}
      retryLabel={t('company.retry')} focusTarget={focusSearch} onRetry={reload} />
    {list()}
    {notice && <Toast key={notice.id} tone="success" text={t(notice.key)} onDone={clearNotice} />}
    {bulk && <LibraryConfirm closeLabel={t('dialog.close')} title={t('bulk.title')}
      description={t('bulk.description', { action: t(bulk.enabled ? 'bulk.enableVerb' : 'bulk.disableVerb'), count: bulk.targets.length })}
      confirmLabel={t('bulk.confirm')} cancelLabel={t('custom.cancel')} busy={isSaving} error={bulkError && expertMessage(bulkError, t)}
      close={closeBulk} confirm={submitBulk} />}
    {editor && <CustomExpertEditor {...editor} fileActions={props.fileActions} remote={props.remote} t={t} locale={locale}
      signal={props.cache.catalog.signal} divisions={EXPERT_DIVISION_ORDER}
      onClose={closeEditor} prepareSave={prepareSave} />}
    {deleting && <CustomDeleteDialog name={localizedExpertName(deleting.expert, locale)} busy={isSaving}
      error={deleteError && expertMessage(deleteError, t)} t={t} close={closeDelete} confirm={confirmDelete} />}
    {details && <ExpertDetails expert={current ?? details.expert} prompt={details.prompt} locale={locale} t={t} busy={isSaving}
      error={error && expertMessage(error, t)} onUse={current === undefined || current.conflict ? undefined : selectDetails}
      onClose={closeDetails} />}
  </section>
}

/** Expert library whose counters read confirmed directories through native Slot hooks.
 * @param props Mounted directory hooks, editor actions and localized text.
 * @returns Expert and team library for the selected source.
 */
export function AgencySettingsPanel(props: Omit<React.ComponentProps<typeof ExpertCardsSettings>, 'source' | 'onSourceChange' | 'active'> & {
  useExpertCatalog: SnapshotSelectorHook<CatalogState>
  useExpertTeams: SnapshotSelectorHook<TeamSnapshot | null>
  openSubmissions?: (() => void) | undefined
  prepareTeamSelection: NonNullable<React.ComponentProps<typeof TeamsPanel>['prepareSelect']>
}) {
  const { t } = props
  const [creationError, setCreationError] = React.useState<string | null>(null)
  const beginCreation = useEventHandler((kind: 'expert' | 'team'): void => {
    setCreationError(null)
    try { props.startCreation?.(kind) } catch (cause: unknown) { setCreationError(errorMessage(cause)) }
  })
  const createTeam = useEventHandler(() => { beginCreation('team') })
  const [source, setSource] = React.useState<'custom' | 'company'>('company')
  const [view, setView] = React.useState<'experts' | 'teams'>('experts')
  const showSavedExpert = useEventHandler((next: 'custom' | 'company') => { setSource(next); setView('experts') })
  const showSavedTeam = useEventHandler(() => { setSource('custom') })
  const catalog = props.useExpertCatalog(value => value)
  const snapshot = props.useExpertTeams(value => value)
  const listed = catalog.revision < 0 ? [] : catalog.experts
  const experts = listed.filter(expert => !expert.teamMember && (source === 'company' ? expert.company : expert.custom))
  const enabledExperts = experts.filter(expert => catalog.enabled.has(expert.slug))
  const teams = (snapshot?.teams ?? []).filter(team => Boolean(team.company) === (source === 'company'))
  const enabledTeams = teams.filter(team => snapshot?.enabledTeams.includes(team.id))
  const tabLabel = (icon: React.ReactElement, name: string, total: number, enabled: number) => <span className={css.tabLabel}>
    {icon}{name}
    {total > 0 && <span className={css.tabCount} data-testid="tab-count" aria-hidden>
      {enabled > 0 ? t('summary.countEnabled', { total, enabled }) : total}
    </span>}
  </span>
  // 两个名册都保持挂载，切换时不丢失筛选，也不重新等待第一次加载。
  return <section className={clsx(css.section, css.library)} data-testid="expert-library">
    <header className="product-capability-header"><div className="product-capability-heading">
      <h1 className="product-capability-title">{t('settings.title')}</h1>
      <p className="product-capability-description">{t('settings.market.hint')}</p>
    </div>
    {props.openSubmissions && <Button variant="outline" onClick={props.openSubmissions}>{t('settings.submissions')}</Button>}
    </header>
    {creationError && <p className={css.error} role="alert">{creationError}</p>}
    <div>
      <div className={css.navigation}>
        <SegmentedTabs className={css.tabs} size="sm" label={t('library.types')} value={view} onChange={setView} items={[
          { value: 'experts', id: 'aag-library-tab-experts', panelId: 'aag-library-panel-experts',
            label: tabLabel(<IconAgentPresetOutlineMedium size={14} />, t('expert.title'), experts.length, enabledExperts.length) },
          { value: 'teams', id: 'aag-library-tab-teams', panelId: 'aag-library-panel-teams',
            label: tabLabel(<IconUsersOutlineMedium size={14} />, t('team.title'), teams.length, enabledTeams.length) },
        ]} />
        <SegmentedTabs className={css.tabs} size="sm" label={t('settings.scope')} value={source} onChange={setSource} items={[
          { value: 'company', id: 'aag-tab-market', panelId: 'aag-catalog-panel', label: t('settings.source.company') },
          { value: 'custom', id: 'aag-tab-mine', panelId: 'aag-catalog-panel', label: t('custom.source') },
        ]} />
      </div>
      <div id="aag-catalog-panel" role="tabpanel" aria-labelledby={source === 'company' ? 'aag-tab-market' : 'aag-tab-mine'}>
        <div id="aag-library-panel-experts" role="tabpanel" aria-labelledby="aag-library-tab-experts" hidden={view !== 'experts'}>
          <ExpertCardsSettings {...props} startCreation={props.startCreation && beginCreation} source={source} active={view === 'experts'}
            onSourceChange={showSavedExpert} />
        </div>
        <div id="aag-library-panel-teams" role="tabpanel" aria-labelledby="aag-library-tab-teams" hidden={view !== 'teams'}>
          <TeamLocaleContext.Provider value={props.getActive()}>
            <TeamsPanel remote={props.remote} cache={props.cache} source={source} active={view === 'teams'} submitContent={props.submitContent}
              startCreation={props.startCreation && createTeam} onSaved={showSavedTeam} prepareSelect={props.prepareTeamSelection} />
          </TeamLocaleContext.Provider>
        </div>
      </div>
    </div>
  </section>
}

/** Full-page expert library in the product page frame.
 * @param props Same bindings as {@link AgencySettingsPanel}.
 * @returns The scrolling page.
 */
export function AgencySettingsPage(props: React.ComponentProps<typeof AgencySettingsPanel>) {
  return <div className="product-capability-page"><div className="product-capability-content"><AgencySettingsPanel {...props} /></div></div>
}
