/* oxlint-disable -- Imported community source keeps its upstream style. */
import React from 'react'
import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { canMention, expertSearchKeys } from './catalog-search.ts'
import { type ExpertClientState } from './client-state.ts'
import { Button, MenuSurface, SegmentedControl, focusWithoutRing, useModalLayer, IconAgentPresetOutlineMedium } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TeamMenu } from './team-composer.tsx'
import { TeamLocaleContext } from './team-locale.ts'
import { teamText } from '../team-i18n.ts'
import { type ExpertTeam } from '../team-contract.ts'
import { type CatalogState } from './catalog.ts'
import { ExpertDiscovery } from './expert-discovery.ts'
import { type ReferenceInsert } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { type PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { expertAvatarUrl } from './expert-avatar.ts'
import { createPortal } from 'react-dom'
import { groupByDivision } from './expert-order.ts'
import { insertSelectedExpert } from './expert-mentions.ts'
import { type AgencyAgentsRemoteApi, ExpertUnavailableError, type ExpertMessage, expertMessage, writeEnabled } from './expert-mutations.ts'

/** 工具栏菜单不能接管焦点，否则 Lexical 无法按检测坐标插入原子引用。 */
export function keepComposerFocus(event: { preventDefault(): void }): void {
  event.preventDefault()
}

type ButtonProps = PropsLocale<'agency'> & {
  readonly remote: AgencyAgentsRemoteApi
  readonly cache: ExpertClientState
  /** 异步启用前锁定目标编辑器，避免切换会话后把标签插入其他草稿。 */
  readonly prepareInsertion?: () => (reference: ReferenceInsert) => boolean
  /** 当前 locale 读取器（locale 切换后框架以新 t 重渲染，名称随之刷新）。 */
  readonly prepareTeamSelection?: () => (team: ExpertTeam, example?: string) => boolean | Promise<boolean>
  readonly getActive: () => 'zh' | 'en'
}

export function AgentsButton(props: ButtonProps): React.ReactElement {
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
  const close = (): void => {
    epoch.current++
    setOpen(false)
  }
  const menuReady = open
  useModalLayer(menuRef, menuReady, close)
  React.useLayoutEffect(() => {
    if (menuReady) menuRef.current?.querySelector<HTMLElement>('[data-modal-autofocus]')?.focus()
  }, [menuReady, mode])
  React.useEffect(() => () => { epoch.current++ }, [])

  React.useEffect(() => {
    if (!open) return
    const onPointerDown = (ev: PointerEvent): void => {
      const target = ev.target
      if (target instanceof Node && rootRef.current?.contains(target)) return
      if (target instanceof Element && target.closest('[role="dialog"], .dsh-primitives-menu, [role="menu"]')) return
      close()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const load = (): void => {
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
  }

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
      if (request !== epoch.current || signal.aborted) return
      // 使用当前快照的修订号写入；冲突后刷新并交还用户重试，不静默覆盖。
      let current: CatalogState = props.cache.catalog.getSnapshot()
      const expert = current.experts.find(item => item.slug === slug)
      if (!expert || !canMention(expert)) throw new ExpertUnavailableError()
      if (!current.enabled.has(slug)) {
        writeStarted = true
        current = await writeEnabled(props.remote, props.cache, new Set([...current.enabled, slug]), current.revision, signal)
        newlyEnabled = current.enabled.has(slug)
      }
      if (request !== epoch.current || signal.aborted) return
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
      if (request !== epoch.current || signal.aborted) return
      let refreshed = false
      if (writeStarted) {
        refreshed = await props.cache.catalog.refresh().then(() => true, () => false)
      }
      if (request === epoch.current && !signal.aborted) setInsertError({ failure: error, refreshed })
    } finally {
      working.current = false
      if (request === epoch.current) setBusy(false)
    }
  }

  const searching = query.trim() !== ''
  const index = React.useMemo(() => new TextSearchIndex(catalog.experts.filter(expert => !expert.teamMember), expertSearchKeys), [catalog.experts])
  const matches = index.search(query).filter(expert => searching || catalog.enabled.has(expert.slug))
  const results = searching ? matches.slice(0, 8) : groupByDivision(matches, props.getActive()).flatMap(group => group.experts)
  const renderMenu = () => React.createElement(MenuSurface, {
      className: 'aag-menu aag-discovery', ref: menuRef, id: menuId, role: 'dialog', 'aria-modal': 'true', 'aria-label': props.t('settings.nav'),
      style: anchorStyle,
    },
      React.createElement(SegmentedControl, {
        id: 'aag-composer-mode', label: teamText(props.getActive(), '专家'), value: mode,
        options: [
          { value: 'experts' as const, label: teamText(props.getActive(), '专家') },
          { value: 'teams' as const, label: teamText(props.getActive(), '专家团') },
        ],
        onChange: (value) => setMode(value === 'teams' ? 'teams' : 'experts'),
      }),
      mode === 'teams' ? React.createElement(TeamLocaleContext.Provider, { value: props.getActive() }, React.createElement(TeamMenu, { remote: props.remote, cache: props.cache,
        prepareSelect: props.prepareTeamSelection, onSelected: () => close() })) :
      React.createElement(ExpertDiscovery, { experts: results, enabled: catalog.enabled, locale: props.getActive(), t: props.t, avatarSrc: expertAvatarUrl,
        query, onQuery: setQuery, busy, ready: catalog.revision >= 0,
        hasMore: searching && matches.length > results.length, onPick: slug => { void pick(slug) } }),
      mode !== 'teams' && React.createElement('div', { className: 'aag-discovery-feedback', ref: feedbackRef },
        React.createElement('div', { className: 'aag-editor-feedback' }, insertError === null ? null :
          React.createElement('div', { className: 'aag-error', role: 'alert', tabIndex: 0 }, expertMessage(insertError, props.t))),
        insertError !== null && React.createElement(Button, { variant: 'outline', size: 'sm', disabled: busy,
          'aria-disabled': busy || reading, 'aria-busy': reading, className: busy || reading ? 'product-control-pending' : undefined,
          onClick: () => load() }, props.t('btn.refresh'))))
  const menu = open ? renderMenu() : null

  return React.createElement('div', { className: 'aag-btn-wrap', ref: rootRef, style: anchorStyle },
    React.createElement('button', { type: 'button', className: 'aag-btn', title: props.t('button.title'), 'aria-expanded': open, 'aria-haspopup': 'dialog', 'aria-controls': open ? menuId : undefined, onMouseDown: keepComposerFocus, onClick }, React.createElement(IconAgentPresetOutlineMedium, { size: 14 }), props.t('settings.nav')),
    menu === null ? null : createPortal(menu, document.body))
}
