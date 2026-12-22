import type { TeamInsertion } from './team-reference.ts'
import React from 'react'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { canMention, expertSearchKeys } from './catalog-search.ts'
import { type ExpertClientState } from './client-state.ts'
import {
  Button, MenuSurface, SegmentedControl, focusWithoutRing, useDismissOnOutsidePointer, useModalLayer, IconAgentPresetOutlineMedium,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TeamMenu } from './team-composer.tsx'
import { TeamLocaleContext } from './team-locale.ts'
import { isAborted } from './abort.ts'
import { useEventHandler } from './use-event-handler.ts'
import css from './Experts.module.css'
import { type ExpertTeam } from '../team-contract.ts'
import { type CatalogState } from './catalog.ts'
import { ExpertDiscovery } from './expert-discovery.tsx'
import { type ReferenceInsert } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { type PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createPortal } from 'react-dom'
import { groupByDivision } from './expert-order.ts'
import { insertSelectedExpert } from './expert-mentions.ts'
import { type AgencyAgentsRemoteApi, ExpertUnavailableError, type ExpertMessage, expertMessage, writeEnabled } from './expert-mutations.ts'

/** 工具栏菜单不能接管焦点，否则 Lexical 无法按检测坐标插入原子引用。 */
export function keepComposerFocus(event: { preventDefault(): void }): void {
  event.preventDefault()
}

/** Most relevant experts shown for one search. */
const SEARCH_LIMIT = 8
/** Experts offered before the user enables any. */
const BROWSE_LIMIT = 20

type ButtonProps = PropsLocale<'agency'> & {
  readonly remote: AgencyAgentsRemoteApi
  readonly cache: ExpertClientState
  /** 异步启用前锁定目标编辑器，避免切换会话后把标签插入其他草稿。 */
  readonly prepareInsertion?: () => (reference: ReferenceInsert) => boolean
  /** 当前 locale 读取器（locale 切换后框架以新 t 重渲染，名称随之刷新）。 */
  readonly prepareTeamSelection?: () => (team: ExpertTeam, example?: string) => TeamInsertion | Promise<TeamInsertion>
  readonly getActive: () => 'zh' | 'en'
}

export function AgentsButton(props: ButtonProps) {
  const [mode, setMode] = React.useState<'experts' | 'teams'>('experts')
  const [open, setOpen] = React.useState(false)
  const [insertError, setInsertError] = React.useState<ExpertMessage | null>(null)
  const [query, setQuery] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [reading, setReading] = React.useState(false)
  const working = React.useRef(false)
  // 失败的读取保留到显式重试，不能以旧目录继续启用或插入。
  const catalogRead = React.useRef<{ promise: Promise<CatalogState>; epoch: number; pending: boolean } | undefined>(undefined)
  const epoch = React.useRef(0)
  const menuId = React.useId()
  const rootRef = React.useRef<HTMLDivElement | null>(null)
  const menuRef = React.useRef<HTMLDivElement | null>(null)
  const feedbackRef = React.useRef<HTMLDivElement | null>(null)
  const anchorStyle: React.CSSProperties & { '--dsh-expert-anchor': string } = {
    '--dsh-expert-anchor': `--dsh-expert-${menuId.replaceAll(':', '')}`,
  }
  const catalog = React.useSyncExternalStore(
    listener => props.cache.catalog.subscribe(listener),
    () => props.cache.catalog.getSnapshot(),
  )
  const close = useEventHandler((): void => {
    epoch.current++
    setOpen(false)
  })
  const [dialogOpen, setDialogOpen] = React.useState(false)
  useModalLayer(menuRef, open, close)
  React.useLayoutEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>('[data-modal-autofocus]')?.focus()
  }, [open, mode])
  React.useEffect(() => () => { epoch.current++ }, [])

  // Dialogs opened from the picker render outside it; only the picker itself dismisses on an outside press.
  useDismissOnOutsidePointer(rootRef, open && !dialogOpen, close, menuRef)

  const load = useEventHandler((): void => {
    if (working.current || catalogRead.current?.pending && catalogRead.current.epoch === epoch.current) return
    const signal = props.cache.catalog.signal
    const request = epoch.current
    // 名册已在缓存里时后台刷新，避免搜索框下闪「正在处理…」。
    setBusy(catalog.revision < 0 && insertError === null)
    setReading(true)
    const pending = props.cache.catalog.refresh()
    const read = { promise: pending, epoch: request, pending: true }
    catalogRead.current = read
    void pending.then(() => {
      if (request !== epoch.current || signal.aborted) return
      const feedback = feedbackRef.current
      const search = menuRef.current?.querySelector<HTMLElement>('[data-modal-autofocus]')
      if (feedback?.contains(feedback.ownerDocument.activeElement) && search) {
        focusWithoutRing(search, { preventScroll: true })
      }
      setInsertError(null)
    }).catch((error: unknown) => {
      if (request === epoch.current && !signal.aborted) setInsertError({ failure: error })
    }).finally(() => {
      read.pending = false
      if (request === epoch.current && !signal.aborted) {
        setReading(false)
        if (!working.current) setBusy(false)
      }
    })
  })

  const onClick = (): void => {
    if (open) { close(); return }
    if (working.current) return
    epoch.current++
    setQuery('')
    setOpen(true)
    load()
  }

  const pick = async (slug: string): Promise<void> => {
    if (working.current) return
    const signal = props.cache.catalog.signal
    if (signal.aborted) return
    working.current = true
    setBusy(true)
    const request = ++epoch.current
    let newlyEnabled = false
    let writeStarted = false
    try {
      const insert = props.prepareInsertion?.()
      await catalogRead.current?.promise
      if (request !== epoch.current || isAborted(signal)) return
      // 使用当前快照的修订号写入；冲突后刷新并交还用户重试，不静默覆盖。
      let current: CatalogState = props.cache.catalog.getSnapshot()
      const expert = current.experts.find(item => item.slug === slug)
      if (!expert || !canMention(expert)) throw new ExpertUnavailableError()
      if (!current.enabled.has(slug)) {
        writeStarted = true
        current = await writeEnabled(props.remote, props.cache, new Set([...current.enabled, slug]), current.revision, signal)
        newlyEnabled = current.enabled.has(slug)
      }
      if (request !== epoch.current || isAborted(signal)) return
      const selected = current.experts.find(item => item.slug === slug)
      if (!selected || !canMention(selected)) throw new ExpertUnavailableError()
      if (!current.enabled.has(slug) || !insertSelectedExpert(slug, props.getActive(), insert, current.experts)) {
        setInsertError({ key: newlyEnabled ? 'discovery.enabledInsertFailed' : 'error.insertFailed' })
        return
      }
      // 宿主插入操作负责把光标交还编辑器；不要再抢回工具栏按钮焦点。
      setInsertError(null)
      close()
    } catch (error) {
      if (request !== epoch.current || isAborted(signal)) return
      let refreshed = false
      if (writeStarted) {
        refreshed = await props.cache.catalog.refresh().then(() => true, () => false)
      }
      if (request === epoch.current && !isAborted(signal)) setInsertError({ failure: error, refreshed })
    } finally {
      working.current = false
      if (request === epoch.current) setBusy(false)
    }
  }

  const pickSlug = useEventHandler((slug: string) => { void pick(slug) })

  const { t } = props
  const locale = props.getActive()
  const searching = query.trim() !== ''
  const index = React.useMemo(
    () => new TextSearchIndex(catalog.experts.filter(expert => !expert.teamMember), expertSearchKeys), [catalog.experts],
  )
  const matches = index.search(query)
  const enabledMatches = matches.filter(expert => catalog.enabled.has(expert.slug))
  // Without an enabled expert, browsing starts from the whole directory instead of an empty list.
  const browsing = !searching && enabledMatches.length === 0
  const listed = searching || browsing ? matches : enabledMatches
  const grouped = searching ? listed : groupByDivision(listed, locale).flatMap(group => group.experts)
  const browseLimit = browsing ? BROWSE_LIMIT : undefined
  const results = grouped.slice(0, searching ? SEARCH_LIMIT : browseLimit)
  const hint = (): string | undefined => {
    if (searching && listed.length > results.length) return t('discovery.refine')
    return browsing && results.length > 0 ? t('discovery.browse') : undefined
  }
  const pending = busy || reading
  const pendingClass = pending ? 'product-control-pending' : undefined
  return <div className={css.pickerAnchor} ref={rootRef} style={anchorStyle}>
    <button type="button" className={css.pickerTrigger} title={t('button.title')} aria-expanded={open} aria-haspopup="dialog"
      aria-controls={open ? menuId : undefined}
      onMouseDown={keepComposerFocus} onClick={onClick}><IconAgentPresetOutlineMedium size={14} />{t('settings.nav')}</button>
    {open && createPortal(<MenuSurface className={css.picker} ref={menuRef} id={menuId} role="dialog" aria-modal="true"
      aria-label={t('settings.nav')} style={anchorStyle}>
      <SegmentedControl id="aag-composer-mode" label={t('library.types')} value={mode} onChange={setMode}
        options={[{ value: 'experts', label: t('expert.title') }, { value: 'teams', label: t('team.title') }]} />
      {mode === 'teams'
        ? <TeamLocaleContext.Provider value={locale}>
          <TeamMenu remote={props.remote} cache={props.cache} prepareSelect={props.prepareTeamSelection}
            onSelected={close} onDialogChange={setDialogOpen} />
        </TeamLocaleContext.Provider>
        : <>
          <ExpertDiscovery experts={results} enabled={catalog.enabled} locale={locale} t={t} query={query} onQuery={setQuery} busy={busy}
            ready={catalog.revision >= 0} hint={hint()} onPick={pickSlug} />
          <div className={css.pickerFeedback} ref={feedbackRef}>
            <div className={css.feedback}>
              {insertError && <div className={css.error} role="alert" tabIndex={0}>{expertMessage(insertError, t)}</div>}
            </div>
            {insertError && <Button variant="outline" size="sm" disabled={busy} aria-disabled={pending} aria-busy={reading}
              className={pendingClass} onClick={load}>{t('btn.refresh')}</Button>}
          </div>
        </>}
    </MenuSurface>, document.body)}
  </div>
}
