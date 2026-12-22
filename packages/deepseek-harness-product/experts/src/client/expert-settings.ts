/* oxlint-disable -- Imported community source keeps its upstream style. */
import React from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'
import { errorMessage } from '@deepseek-ai/dsh-error'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { expertSearchKeys, searchExpertDirectory } from './catalog-search.ts'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { type ExpertClientState } from './client-state.ts'
import { commitBulk } from './bulk-operations.ts'
import { customCopyName } from './copy-name.ts'
import { newExpertSlug } from '../package-manifest.ts'
import { rangeWithFocusedItem, LibraryConfirm, LibraryReadFeedback, useLibraryRemovalFocus, useLibraryActionFocus, LibraryCard, LibraryMoreMenu } from './library-ui.tsx'
import { Button, Input, SegmentedTabs, StateDot, focusWithoutRing, IconAgentPresetOutlineMedium, IconCopyOutlineMedium, IconEditOutlineMedium, IconEyeOutlineMedium, IconSearchOutlineMedium, IconTrashOutlineMedium, IconUsersOutlineMedium, IconPlusOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TeamsPanel } from './team-ui.tsx'
import { TeamLocaleContext } from './team-locale.ts'
import { teamText } from '../team-i18n.ts'
import { type ExpertTeam, type TeamSnapshot } from '../team-contract.ts'
import { type CatalogState, type ExpertView } from './catalog.ts'
import { PromptDialog } from './prompt-dialog.ts'
import { CategorySelect } from './category-select.ts'
import { type PropsLocale, type SnapshotSelectorHook } from '@deepseek-ai/dsh-client-ui-slots/client'
import { type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { EXPERT_DIVISION_ORDER, localizedExpertName, localizedExpertDescription } from '../names.ts'
import { expertAvatarIndexForDivision, expertAvatarUrl } from './expert-avatar.ts'
import { type AgencyKey } from './locales.ts'
import { DEFAULT_EXPERT_EMOJI, type CustomExpertInput, type CatalogSnapshot } from '../expert-contract.ts'
import { type CustomEditorProps, CustomExpertEditor, CustomDeleteDialog } from './custom-editor.ts'
import { expertDivisionFilterValues, sortExpertsByEnabled, sortExpertsByOrder } from './expert-order.ts'
import { inputTriggerSourceName } from './expert-mentions.ts'
import { EXPERT_CARD_GAP, EXPERT_CARD_HEIGHT } from './expert-styles.ts'
import { type AgencyAgentsRemoteApi, type ExpertMessage, expertMessage, writeEnabled } from './expert-mutations.ts'

interface OpenPrompt {
  readonly name: string
  readonly prompt: string
}

/** The page scrolls as one surface, with the focused expert retained across catalog updates. */
function ExpertCardWindow({ items, render }: {
  items: readonly ExpertView[]
  render: (item: ExpertView) => React.ReactNode
}): React.ReactElement {
  const grid = React.useRef<HTMLDivElement>(null)
  const page = () => grid.current?.closest<HTMLElement>('.product-capability-page') ?? null
  const [layout, setLayout] = React.useState({ columns: 2, margin: 0 })
  const [focused, setFocused] = React.useState<string | undefined>(undefined)
  React.useLayoutEffect(() => {
    const node = grid.current
    const scroller = page()
    if (!node || !scroller) return
    const measure = () => {
      const columns = Number(getComputedStyle(node).getPropertyValue('--aag-card-columns')) || 2
      const margin = node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop - scroller.clientTop
      setLayout(current => current.columns === columns && current.margin === margin ? current : { columns, margin })
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(node)
    if (scroller.firstElementChild) observer?.observe(scroller.firstElementChild)
    return () => observer?.disconnect()
  }, [])
  const itemKey = React.useCallback((index: number) => items[index]!.slug, [items])
  const pinned = React.useMemo(() => focused === undefined ? -1 : items.findIndex(item => item.slug === focused), [items, focused])
  const cards = useVirtualizer({
    count: items.length, lanes: layout.columns, gap: EXPERT_CARD_GAP, scrollMargin: layout.margin,
    getScrollElement: page, getItemKey: itemKey, estimateSize: () => EXPERT_CARD_HEIGHT,
    initialRect: { width: 0, height: window.innerHeight }, overscan: 4,
    rangeExtractor: range => rangeWithFocusedItem(range, pinned),
  })
  return React.createElement('div', {
    ref: grid, className: 'aag-expert-window', role: 'list', style: { height: cards.getTotalSize() },
    onFocusCapture: (event: React.FocusEvent<HTMLDivElement>) => setFocused(event.target.closest<HTMLElement>('[data-expert-slug]')?.dataset.expertSlug),
    onBlurCapture: (event: React.FocusEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocused(undefined)
    },
  }, cards.getVirtualItems().map(card => React.createElement('div', {
    key: items[card.index]!.slug, role: 'listitem', 'data-expert-slug': items[card.index]!.slug,
    'aria-setsize': items.length, 'aria-posinset': card.index + 1,
    style: { top: card.start - layout.margin, gridColumn: `${card.lane + 1} / span 1` },
  }, render(items[card.index]!))))
}

function ExpertCardsSettings(props: PropsLocale<'agency'> & {
  fileActions: CustomEditorProps['fileActions']
  active?: boolean
  startCreation?: (kind: 'expert' | 'team') => void
  source: 'custom' | 'company'
  onSourceChange: (source: 'custom' | 'company') => void
  remote: AgencyAgentsRemoteApi
  cache: ExpertClientState
  getActive: () => 'zh' | 'en'
}): React.ReactElement {
  const searchField = React.useRef<HTMLDivElement>(null)
  const cached = props.cache.catalog.getSnapshot()
  const reloadEpoch = React.useRef(0)
  const [reloading, setReloading] = React.useState(false)
  const retry = useLibraryRemovalFocus(() => searchField.current?.querySelector('input'))
  React.useEffect(() => {
    setReloading(false)
    return () => { reloadEpoch.current++ }
  }, [props.remote, props.cache])
  const [state, setState] = React.useState<CatalogState | null>(cached.revision < 0 ? null : cached)
  const [initialOrder, setInitialOrder] = React.useState<ReadonlyArray<string> | null>(cached.revision < 0 ? null : sortExpertsByEnabled(cached.experts, cached.enabled).map(expert => expert.slug))
  const [error, setError] = React.useState<ExpertMessage | null>(null)
  const [query, setQuery] = React.useState('')
  const [division, setDivision] = React.useState('')
  const [status, setStatus] = React.useState('')
  const [openPrompt, setOpenPrompt] = React.useState<OpenPrompt | null>(null)
  const detailRequest = React.useRef<AbortController | null>(null)
  const cancelDetail = React.useCallback(() => { detailRequest.current?.abort(); detailRequest.current = null }, [])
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
  const [savingAction, setSavingAction] = React.useState<{ kind: 'toggle' | 'delete'; slug: string } | { kind: 'bulk' } | null>(null)
  const isSaving = savingAction !== null
  const directoryArea = React.useRef<HTMLElement>(null)
  const preserveActionFocus = useLibraryActionFocus(isSaving, props.active === false ? '' : props.source,
    directoryArea, () => searchField.current?.querySelector('input'))
  const { source, onSourceChange } = props
  const [editor, setEditor] = React.useState<{ expert?: CustomExpertInput; enabled: boolean; revision: number; importOnly?: boolean } | null>(null)
  const [deleting, setDeleting] = React.useState<{ expert: ExpertView; revision: number } | null>(null)
  const [bulk, setBulk] = React.useState<{ targets: string[]; enabled: boolean } | null>(null)
  const [bulkError, setBulkError] = React.useState<ExpertMessage | null>(null)
  const [deleteError, setDeleteError] = React.useState<ExpertMessage | null>(null)
  const [notice, setNotice] = React.useState<AgencyKey | null>(null)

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
    if (current === null || isSaving || detailRequest.current) return
    if (expert === undefined) { setEditor({ enabled: false, revision: current.revision, importOnly: true }); return }
    const revision = current.revision
    const enabled = current.enabled.has(expert.slug)
    if (expert.custom) {
      readDetail(signal => props.remote.getCustomExpert(expert.slug, signal), (expert) => { setEditor({ expert, enabled, revision }) })
    } else {
      readDetail(signal => props.remote.importExpert(expert.slug, signal), value => {
        const original = localizedExpertName(expert, props.getActive())
        const name = customCopyName(original, ` ${props.getActive() === 'zh' ? '副本' : 'copy'}`, current.experts.flatMap(item => [item.name, item.nameEn]))
        const manifest = value.manifest ? JSON.parse(value.manifest) as Record<string, unknown> : {}
        manifest.worker = { ...(typeof manifest.worker === 'object' && manifest.worker !== null ? manifest.worker : {}), suggested_name: newExpertSlug() }
        setEditor({ expert: { ...value, slug: undefined, manifest: JSON.stringify(manifest), name, description: localizedExpertDescription(expert, props.getActive()).slice(0, 160), division: expert.division,
          emoji: expert.emoji || DEFAULT_EXPERT_EMOJI, avatar: expertAvatarIndexForDivision(expert.slug, expert.division) }, enabled: false, revision })
      })
    }
  }
  const removeExpert = (reviewed: NonNullable<typeof deleting>): void => {
    const current = fresh()
    if (current === null || saving.current) return
    const slug = reviewed.expert.slug
    if (current.revision !== reviewed.revision || !deepEqualJson(reviewed.expert, current.experts.find(expert => expert.slug === slug) ?? null)) {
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
      .then(result => {
        signal?.throwIfAborted()
        if (!result.ok) throw result.error
        preserveActionFocus()
        setDeleteError(null)
        setDeleting(null)
        setNotice('custom.deleted')
        void accept(result.value, started, signal)
      }).catch((cause: unknown) => {
        if (signal?.aborted) return
        setDeleteError({ failure: cause })
      }).finally(() => { saving.current = false; setSavingAction(null) })
  }

  React.useEffect(() => {
    let alive = true
    const signal = props.cache.catalog.signal
    const applySnapshot = (current: CatalogState): void => {
      setState(current)
      setInitialOrder((order) => order ?? sortExpertsByEnabled(current.experts, current.enabled).map((expert) => expert.slug))
    }
    const loadCatalog = (): Promise<void> => props.cache.catalog.refresh().then((current) => { if (alive && !signal.aborted) applySnapshot(current) })
    const pending = loadCatalog().then(async () => {
      if (!alive || signal.aborted) return
      const current = await props.cache.catalog.refresh(true)
      if (!alive || signal.aborted) return
      applySnapshot(current)
      setError(null)
    })
    void pending.catch((err: unknown) => {
      if (alive && !signal.aborted) setError({ failure: err })
    })
    return () => { alive = false }
  }, [props.remote, props.cache])

  React.useEffect(() => props.cache.catalog.subscribe(() => {
    const current = props.cache.catalog.getSnapshot()
    if (current.revision < 0) { cancelDetail(); setState(null); setInitialOrder(null); setDeleting(null); setBulk(null); setOpenPrompt(null); return }
    preserveActionFocus()
    setState(current)
    setInitialOrder((order) => order ?? sortExpertsByEnabled(current.experts, current.enabled).map((expert) => expert.slug))
  }), [props.remote, props.cache, cancelDetail, preserveActionFocus])

  const toggle = (slug: string): void => {
    const current = fresh()
    if (current === null || saving.current) return
    const previous = current
    const next = new Set(current.enabled)
    if (next.has(slug)) next.delete(slug)
    else next.add(slug)
    const signal = requestSignal()
    if (!signal || signal.aborted) return
    preserveActionFocus()
    saving.current = true
    setSavingAction({ kind: 'toggle', slug })
    setState({ ...current, enabled: next })
    void writeEnabled(props.remote, props.cache, next, current.revision, signal)
      .then((current) => {
        signal?.throwIfAborted()
        setState(current)
        setError(null)
      })
      .catch(async (err: unknown) => {
        if (signal?.aborted) return
        try {
          const refreshed = await props.cache.catalog.refresh()
          if (signal?.aborted) return
          setState(refreshed)
          setError({ failure: err, refreshed: true })
        } catch {
          if (signal?.aborted) return
          setState(previous)
          setError({ failure: err, refreshed: false })
        }
      })
      .finally(() => {
        saving.current = false
        setSavingAction(null)
      })
  }

  const readDetail = <T>(read: (signal: AbortSignal) => Promise<RemoteResult<T>>, accept: (value: T) => void): void => {
    if (detailRequest.current || props.active === false) return
    const controller = new AbortController()
    detailRequest.current = controller
    void read(controller.signal).then((result) => {
      controller.signal.throwIfAborted()
      if (!result.ok) throw result.error
      accept(result.value)
      setError(null)
    }).catch((err: unknown) => {
      if (!controller.signal.aborted) setError({ failure: err })
    }).finally(() => { if (detailRequest.current === controller) detailRequest.current = null })
  }

  const withPrompt = (expert: ExpertView, action: (prompt: string) => void): void => {
    readDetail(signal => props.remote.getPrompt(expert.slug, expert.division, signal), value => action(value.prompt))
  }

  const viewPrompt = (expert: ExpertView): void => {
    withPrompt(expert, (prompt) => { setOpenPrompt({ name: localizedExpertName(expert, props.getActive()), prompt }) })
  }

  const nodes: React.ReactNode[] = []
  const readFeedback = React.createElement(LibraryReadFeedback, {
    key: 'error', error: error === null ? null : expertMessage(error, props.t), busy: reloading, retryRef: retry,
    retryLabel: props.t('company.retry'), focusTarget: () => searchField.current?.querySelector('input'), onRetry: () => {
      if (reloading) return
      const request = ++reloadEpoch.current
      const signal = props.cache.catalog.signal
      setReloading(true)
      void props.cache.catalog.refresh(true).then(current => {
        if (request !== reloadEpoch.current || signal.aborted) return
        setState(current); setError(null)
      }).catch((cause: unknown) => {
        if (request === reloadEpoch.current && !signal.aborted) setError({ failure: cause })
      }).finally(() => {
        if (request === reloadEpoch.current) setReloading(false)
      })
    },
  })
  const settingsIndex = React.useMemo(() => {
    const experts = state?.experts ?? []
    const ordered = initialOrder === null ? sortExpertsByEnabled(experts, state?.enabled ?? new Set<string>()) : sortExpertsByOrder(experts, initialOrder)
    return new TextSearchIndex(ordered.filter(expert => !expert.teamMember && (source === 'company' ? expert.company === true : expert.custom)), expertSearchKeys)
  }, [state, initialOrder, source])
  {
    const experts = state?.experts ?? []
    const enabled = state?.enabled ?? new Set<string>()
    const filtered = searchExpertDirectory(settingsIndex, query, division).filter(expert => status === '' || enabled.has(expert.slug) === (status === 'enabled'))
    if (experts.some(expert => expert.conflict)) nodes.push(React.createElement('div', { key: 'conflicts', className: 'aag-error', role: 'alert' }, props.t('custom.nameConflictHint')))
    const hasFilter = query.trim() !== '' || division !== '' || status !== ''
    const resetFilters = (): void => {
      setQuery(''); setDivision(''); setStatus('')
      const search = searchField.current?.querySelector('input')
      if (search) focusWithoutRing(search)
    }
    const bulkItem = (next: boolean) => {
      const targets = filtered.filter(expert => !expert.conflict && enabled.has(expert.slug) !== next).map(expert => expert.slug)
      return { id: next ? 'enable' : 'disable', label: props.t(next ? 'bulk.enable' : 'bulk.disable'), disabled: state === null || !targets.length,
        onSelect: () => { setBulkError(null); setBulk({ targets, enabled: next }) } }
    }
    const moreItems = [
      ...(source === 'custom' ? [{ id: 'import', label: props.t('custom.importPackage'), disabled: state === null, onSelect: () => openEditor() }] : []),
      bulkItem(true), bulkItem(false),
    ]
    const filterActions = React.createElement('div', { className: 'aag-filter-actions' },
      React.createElement(LibraryMoreMenu, { label: props.t('settings.more'), variant: 'outline', locked: isSaving, items: moreItems }),
      props.startCreation ? React.createElement(Button, { variant: 'primary', size: 'sm',
        icon: React.createElement(IconPlusOutlineMedium, { size: 16 }),
        onClick: () => props.startCreation?.('expert'),
      }, props.t('creation.expert')) : null)
    if (notice !== null) nodes.push(React.createElement('div', { key: 'notice', className: 'aag-custom-notice', role: 'status' }, props.t(notice)))
    nodes.push(React.createElement('div', { key: 'filters', className: 'aag-filters aag-card-filters' },
      React.createElement('div', { className: 'aag-field aag-field-category' },
        React.createElement(CategorySelect, {
          id: 'aag-filter-category', value: division, label: props.t('settings.filter.category'), onChange: setDivision,
          options: expertDivisionFilterValues().map(value => ({
            value, label: value === '' ? props.t('settings.filter.allCategories') : inputTriggerSourceName(value, props.getActive()),
          })),
        })),
      React.createElement('div', { className: 'aag-field aag-field-status' },
        React.createElement(CategorySelect, {
          id: 'aag-filter-status', value: status, label: props.t('settings.filter.status'), onChange: setStatus,
          options: [
            { value: '', label: props.t('settings.filter.allStatuses') },
            { value: 'enabled', label: props.t('settings.enabled') },
            { value: 'disabled', label: props.t('settings.disabled') },
          ],
        })),
      React.createElement('div', { className: 'aag-field aag-field-search' },
        React.createElement('div', { ref: searchField, className: 'aag-search-wrap' },
          React.createElement(Input, {
            id: 'aag-filter-search', className: 'aag-search',
            value: query, icon: React.createElement(IconSearchOutlineMedium, { size: 16 }),
            autoComplete: 'off', spellCheck: false, placeholder: props.t('settings.search.placeholder'),
            'aria-label': props.t('settings.search'),
            onChange: (event: React.ChangeEvent<HTMLInputElement>) => setQuery(event.currentTarget.value),
          }))),
      filterActions))
    nodes.push(readFeedback)
    if (state === null && error === null) {
      nodes.push(React.createElement('div', { key: 'loading', role: 'status', 'aria-label': props.t('settings.loading'), className: 'product-capability-pending' }, React.createElement(StateDot, { state: 'ongoing', size: 14, className: 'product-read-indicator' })))
    } else if (state !== null && filtered.length === 0) {
      const emptyTitle = props.t(source === 'custom' ? 'custom.emptyTitle' : 'settings.market.empty')
      nodes.push(React.createElement('div', { key: 'empty', className: 'product-capability-empty' },
        React.createElement('div', null, hasFilter ? props.t('settings.empty', { all: props.t('settings.filter.allCategories') }) : emptyTitle),
        source === 'custom' && !hasFilter ? React.createElement('p', { className: 'aag-note' }, props.t('custom.emptyHint')) : null,
        hasFilter ? React.createElement(Button, { variant: 'outline', onClick: resetFilters }, props.t('settings.empty.reset')) : null))
    } else if (state !== null) {
      nodes.push(React.createElement(ExpertCardWindow, {
        key: 'cards', items: filtered, render: (expert: ExpertView) => {
        const isEnabled = enabled.has(expert.slug)
        const avatar = expertAvatarUrl(expert)
        return React.createElement(LibraryCard, {
          key: expert.slug,
          name: localizedExpertName(expert, props.getActive()),
          avatar: React.createElement('img', { className: 'aag-expert-avatar', src: avatar, width: 44, height: 44, loading: 'lazy', decoding: 'async', alt: '' }),
          metadata: React.createElement(React.Fragment, null,
            React.createElement('span', { className: 'aag-division-pill' }, inputTriggerSourceName(expert.division, props.getActive())),
            expert.conflict ? React.createElement('span', { className: 'aag-custom-badge', title: props.t('custom.nameConflictHint') }, props.t('custom.nameConflict')) : null,
            (expert.company || expert.custom) && React.createElement('span', { className: 'aag-custom-badge' },
              props.t(expert.company ? 'settings.source.company' : 'custom.source')),
          ),
          description: localizedExpertDescription(expert, props.getActive()),
          enabled: isEnabled, disabled: expert.conflict === true, locked: isSaving,
          pending: savingAction?.kind === 'toggle' && savingAction.slug === expert.slug,
          enabledLabel: props.t('settings.enabled'), disabledLabel: props.t('settings.disabled'),
          toggle: () => toggle(expert.slug),
          moreLabel: `${props.t('settings.more')}: ${localizedExpertName(expert, props.getActive())}`,
          moreItems: [
            { id: 'edit', label: props.t(expert.custom ? 'custom.edit' : 'custom.copy'), shortLabel: props.t(expert.custom ? 'card.edit' : 'card.copy'), icon: React.createElement(expert.custom ? IconEditOutlineMedium : IconCopyOutlineMedium, { size: 16 }), disabled: state === null, onSelect: () => openEditor(expert) },
            ...(expert.custom && 'deepseekHarnessProduct' in globalThis ? [{ id: 'submit-company', label: props.t('custom.submitCompany'), shortLabel: props.t('card.submit'), disabled: state === null, onSelect: () => {
              document.dispatchEvent(new CustomEvent('dsh:company-content-submit', { cancelable: true, detail: {
                kind: 'expert', name: localizedExpertName(expert, props.getActive()), prepare: async (signal: AbortSignal) => {
                  signal.throwIfAborted()
                  const result = await props.remote.exportExpert(expert.slug, signal)
                  signal.throwIfAborted()
                  if (!result.ok) throw result.error
                  return result.value
                },
              } }))
            } }] : []),
            ...(expert.custom ? [{ id: 'delete', label: props.t('custom.delete'), shortLabel: props.t('card.delete'), icon: React.createElement(IconTrashOutlineMedium, { size: 16 }), danger: true, disabled: state === null, pending: savingAction?.kind === 'delete' && savingAction.slug === expert.slug, onSelect: () => {
              if (state === null) return
              setDeleting({ expert, revision: state.revision }); setDeleteError(null)
            } }] : []),
          ],
          actions: React.createElement('button', { type: 'button', className: 'aag-card-action', title: props.t('settings.viewPromptTitle'), 'aria-label': props.t('settings.viewPromptTitle'), 'aria-haspopup': 'dialog', onClick: () => viewPrompt(expert) },
            React.createElement(IconEyeOutlineMedium, { size: 18 }), React.createElement('span', { className: 'aag-card-action-text' }, props.t('settings.viewPrompt'))),
        })
      } }))
    }
  }
  return React.createElement('section', { ref: directoryArea, className: 'aag-section', id: 'aag-expert-source-panel' }, nodes,
    bulk !== null && React.createElement(LibraryConfirm, { closeLabel: props.t('dialog.close'), title: props.t('bulk.title'), description: props.t('bulk.description', { action: props.t(bulk.enabled ? 'bulk.enableVerb' : 'bulk.disableVerb'), count: bulk.targets.length }), confirmLabel: props.t('bulk.confirm'), cancelLabel: props.t('bulk.cancel'), busy: isSaving, error: bulkError === null ? null : expertMessage(bulkError, props.t), close: () => { if (!saving.current) setBulk(null) }, confirm: () => {
      if (saving.current) return
      const signal = requestSignal()
      if (!signal || signal.aborted) return
      saving.current = true; setSavingAction({ kind: 'bulk' })
      void commitBulk(props.remote, bulk.targets, bulk.enabled, signal).then(value => {
        signal?.throwIfAborted()
        const current = props.cache.catalog.acceptEnabled(value); setState(current); setBulkError(null); setBulk(null)
      })
        .catch((cause: unknown) => { if (!signal?.aborted) setBulkError({ failure: cause }) })
        .finally(() => { saving.current = false; setSavingAction(null) })
    } }),
    editor === null ? null : React.createElement(CustomExpertEditor, {
      ...editor, fileActions: props.fileActions, remote: props.remote, t: props.t, locale: props.getActive(),
      signal: props.cache.catalog.signal,
      divisions: EXPERT_DIVISION_ORDER,
      onClose: () => { preserveActionFocus(); setEditor(null) }, prepareSave: () => {
        const started = props.cache.catalog.getSnapshot()
        const signal = requestSignal()
        return (catalog: CatalogSnapshot) => {
          preserveActionFocus(); setEditor(null)
          if (!editor.expert?.slug) { onSourceChange('custom'); setQuery(''); setDivision(''); setStatus('') }
          setNotice('custom.saved')
          void accept(catalog, started, signal)
        }
      },
    }),
    deleting !== null && React.createElement(CustomDeleteDialog, {
      name: localizedExpertName(deleting.expert, props.getActive()), busy: isSaving, error: deleteError === null ? null : expertMessage(deleteError, props.t), t: props.t, close: () => { if (!saving.current) setDeleting(null) }, confirm: () => removeExpert(deleting),
    }),
    openPrompt === null ? null : React.createElement(PromptDialog, {
      value: openPrompt, dialogCloseLabel: props.t('dialog.close'), title: props.t('settings.promptTitle', { name: openPrompt.name }), closeLabel: props.t('settings.promptClose'), onClose: () => { preserveActionFocus(); setOpenPrompt(null) },
    }))
}

/** Expert library whose counters read confirmed directories through native Slot hooks.
 * @param props Mounted directory hooks, editor actions and localized text.
 * @returns Expert and team library for the selected source.
 */
export function AgencySettingsPanel(props: Omit<React.ComponentProps<typeof ExpertCardsSettings>, 'source' | 'onSourceChange' | 'active'> & {
  useExpertCatalog: SnapshotSelectorHook<CatalogState>
  useExpertTeams: SnapshotSelectorHook<TeamSnapshot | null>
  prepareTeamSelection(): (team: ExpertTeam, example?: string) => boolean | Promise<boolean>
}) {
  const [creationError, setCreationError] = React.useState<string | null>(null)
  const beginCreation = props.startCreation === undefined ? undefined : (kind: 'expert' | 'team'): void => {
    setCreationError(null)
    try { props.startCreation?.(kind) } catch (cause: unknown) { setCreationError(errorMessage(cause)) }
  }
  const tx = (key: string) => teamText(props.getActive(), key)
  const [source, setSource] = React.useState<'custom' | 'company'>('company')
  const [view, setView] = React.useState<'experts' | 'teams'>('experts')
  const catalog = props.useExpertCatalog(value => value)
  const snapshot = props.useExpertTeams(value => value)
  const experts = catalog.revision < 0 ? undefined : catalog.experts.filter(expert => !expert.teamMember && (source === 'company' ? expert.company : expert.custom))
  const teams = snapshot?.teams.filter(team => Boolean(team.company) === (source === 'company'))
  const tabLabel = (icon: React.ReactElement, name: string, total: number | undefined, enabled: number | undefined) => React.createElement(React.Fragment, null,
    React.createElement('span', { className: 'aag-tab-identity' }, icon, React.createElement('span', { className: 'aag-tab-name' }, name),
      React.createElement('span', { className: 'aag-tab-count', 'aria-hidden': true }, React.createElement('strong', null, total ?? '—'))),
    React.createElement('span', { className: 'aag-tab-count', 'aria-hidden': true }, props.t('summary.enabledPrefix'), React.createElement('strong', null, enabled ?? '—')),
  )
  const navigation = React.createElement(SegmentedTabs, {
    className: 'aag-library-tabs', size: 'sm', label: tx('专家库类型'), value: view,
    onChange: (value) => { if (value === 'experts' || value === 'teams') setView(value) },
    items: [
      { value: 'experts' as const, id: 'aag-library-tab-experts', panelId: 'aag-library-panel-experts', label: tabLabel(React.createElement(IconAgentPresetOutlineMedium, { size: 14 }), tx('专家'), experts?.length, experts?.filter(expert => catalog.enabled.has(expert.slug)).length) },
      { value: 'teams' as const, id: 'aag-library-tab-teams', panelId: 'aag-library-panel-teams', label: tabLabel(React.createElement(IconUsersOutlineMedium, { size: 14 }), tx('专家团'), teams?.length, teams?.filter(team => snapshot?.enabledTeams.includes(team.id)).length) },
    ],
  })
  // 两个名册都保持挂载，切换时不丢失筛选，也不重新等待第一次加载。
  return React.createElement('section', { className: 'aag-section aag-library-shell' },
    React.createElement('header', { className: 'product-capability-header' }, React.createElement('div', { className: 'product-capability-heading' },
      React.createElement('h1', { className: 'product-capability-title' }, props.t('settings.title')),
      React.createElement('p', { className: 'product-capability-description' }, props.t('settings.market.hint'))),
    React.createElement(SegmentedTabs, { className: 'aag-market-tabs', size: 'sm', label: props.t('settings.scope'), value: source, onChange: (value) => { if (value === 'company' || value === 'custom') setSource(value) }, items: [
      { value: 'company', id: 'aag-tab-market', panelId: 'aag-catalog-panel', label: props.t('settings.source.company') },
      { value: 'custom', id: 'aag-tab-mine', panelId: 'aag-catalog-panel', label: props.t('custom.source') },
    ] })),
    creationError ? React.createElement('p', { className: 'aag-error', role: 'alert' }, creationError) : null,
    React.createElement('div', { id: 'aag-catalog-panel', role: 'tabpanel', 'aria-labelledby': source === 'company' ? 'aag-tab-market' : 'aag-tab-mine' },
      React.createElement('div', { className: 'aag-library-navigation' }, navigation),
      React.createElement('div', { id: 'aag-library-panel-experts', role: 'tabpanel', 'aria-labelledby': 'aag-library-tab-experts', hidden: view !== 'experts' }, React.createElement(ExpertCardsSettings, { ...props, startCreation: beginCreation, source, active: view === 'experts', onSourceChange: (next) => { setSource(next); setView('experts') } })),
      React.createElement('div', { id: 'aag-library-panel-teams', role: 'tabpanel', 'aria-labelledby': 'aag-library-tab-teams', hidden: view !== 'teams' }, React.createElement(TeamLocaleContext.Provider, { value: props.getActive() }, React.createElement(TeamsPanel, {
        remote: props.remote, cache: props.cache, startCreation: beginCreation ? () => beginCreation('team') : undefined, source, active: view === 'teams', onSaved: () => setSource('custom'), prepareSelect: props.prepareTeamSelection,
      })))))
}

export function AgencySettingsPage(props: React.ComponentProps<typeof AgencySettingsPanel>): React.ReactElement {
  return React.createElement('div', { className: 'product-capability-page' },
    React.createElement('div', { className: 'product-capability-content' }, React.createElement(AgencySettingsPanel, props)))
}
