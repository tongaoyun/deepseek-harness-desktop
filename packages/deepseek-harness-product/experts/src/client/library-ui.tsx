/** 专家与专家团共用的列表、卡片、确认框和表单操作区。 */
import {
  Button, IconEllipsisOutlineRegular, IconEyeOutlineMedium, IconSearchOutlineMedium, Input, Menu, Modal,
  Switch as PrimitiveSwitch, focusWithoutRing,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import React from 'react'
import clsx from 'clsx'
import { CategorySelect, type CategorySelectProps } from './category-select.tsx'
import type { AgencyKey } from './locales.ts'
import { useEventHandler } from './use-event-handler.ts'
import css from './Experts.module.css'
import { defaultRangeExtractor, type Range } from '@tanstack/react-virtual'

/** Keep the focused item mounted outside the visible range, in keyboard navigation order.
 * @param range Visible range and overscan supplied by the host virtualizer.
 * @param index Focused item index, or -1 when the list does not own focus.
 * @returns Indices to render in list order.
 */
export function rangeWithFocusedItem(range: Range, index: number): number[] {
  const visible = defaultRangeExtractor(range)
  if (index < 0 || visible.includes(index)) return visible
  return [...visible, index].sort((left, right) => left - right)
}

/** 删除列表项后接替焦点的相邻项，优先后一项。
 * @param items 删除前的列表。
 * @param index 将删除的位置。
 * @returns 相邻项；没有其他项时为 undefined。
 */
export function adjacentItem<T>(items: readonly T[], index: number): T | undefined {
  return items.find((_, position) => position === index + 1) ?? items.find((_, position) => position === index - 1)
}

/** 把列表项绑定到原生按钮的操作和焦点事件，其他属性原样传入。
 * @param props 列表项、操作和按钮属性。
 * @returns 官方按钮。
 */
export function LibraryItemButton<T>({ item, onActivate, onItemFocus, ...button }: Omit<React.ComponentProps<typeof Button>, 'onClick' | 'onFocus'> & {
  readonly item: T
  readonly onActivate: (item: T) => void
  readonly onItemFocus?: (item: T) => void
}) {
  const activate = useEventHandler(() => { onActivate(item) })
  const focus = useEventHandler(() => { onItemFocus?.(item) })
  return <Button {...button} onClick={activate} onFocus={focus} />
}

/** 控件移除后，将其仍持有的焦点交还当前内容，不滚动或抢占其他控件。
 * @param getTarget 结果提交后仍存在的焦点目标。
 * @returns 当前焦点控件使用的稳定 ref。
 */
export function useLibraryRemovalFocus(
  getTarget: () => HTMLElement | null | undefined,
): React.RefCallback<HTMLElement> {
  const control = React.useRef<HTMLElement | null>(null)
  const removed = React.useRef<HTMLElement | undefined>(undefined)
  const ref = React.useCallback((node: HTMLElement | null) => {
    const previous = control.current
    if (!node && previous && previous.ownerDocument.activeElement === previous) removed.current = previous
    control.current = node
  }, [])
  React.useLayoutEffect(() => {
    const previous = removed.current
    removed.current = undefined
    if (!previous || previous.ownerDocument.activeElement !== previous.ownerDocument.body) return
    const target = getTarget()
    if (target) focusWithoutRing(target, { preventScroll: true })
  })
  return ref
}

/** 目录错误与重试复用固定反馈区；长提示支持键盘滚动，清除提示后恢复丢失的焦点。 */
export function LibraryReadFeedback(props: {
  error?: string | null
  busy: boolean
  locked?: boolean
  retryLabel: string
  retryRef: React.Ref<HTMLButtonElement>
  focusTarget: () => HTMLElement | null | undefined
  onRetry: (() => void) | undefined
}) {
  const messageId = React.useId()
  const errorFocus = useLibraryRemovalFocus(props.focusTarget)
  const retry = useEventHandler(() => { if (!props.busy && !props.locked) props.onRetry?.() })
  return <div className={css.directoryFeedback}>
    <div className={css.feedback}>
      {props.error && <div ref={errorFocus} className={css.error} role="region" aria-labelledby={messageId} tabIndex={0}>
        <p id={messageId} role="alert">{props.error}</p>
      </div>}
    </div>
    {props.error && props.onRetry && <Button variant="outline" ref={props.retryRef}
      aria-disabled={props.busy || (props.locked ?? false)} aria-busy={props.busy}
      className={props.busy || props.locked ? 'product-control-pending' : undefined}
      onClick={retry}>{props.retryLabel}</Button>}
  </div>
}

/** 写入结束或弹窗移除后恢复当前目录丢失的焦点，控件移除时进入搜索，不抢占其他控件。
 * @param pending 写入及结果确认是否仍在等待。
 * @param scope 当前可见目录；切换目录后不恢复旧焦点。
 * @param area 动作所属目录，用于确定当前文档。
 * @param getTarget 条目移除后的搜索入口。
 * @returns 写入前或弹窗移除前捕获焦点的函数；可传入确认弹窗打开前的入口。
 */
export function useLibraryActionFocus(
  pending: boolean, scope: string, area: React.RefObject<HTMLElement | null>, getTarget: () => HTMLElement | null | undefined,
): (origin?: HTMLElement | null) => void {
  const captured = React.useRef<{ element: HTMLElement; scope: string } | undefined>(undefined)
  React.useLayoutEffect(() => {
    const previous = captured.current
    if (pending || !previous) return
    const { element } = previous
    if (previous.scope === scope && element !== element.ownerDocument.body && element.ownerDocument.activeElement === element) return
    captured.current = undefined
    if (previous.scope !== scope || element.ownerDocument.activeElement !== element.ownerDocument.body) return
    const usable = element !== element.ownerDocument.body && element.isConnected && !element.matches(':disabled') && !element.closest('[hidden]')
    const target = usable ? element : getTarget()
    if (target && !target.closest('[hidden]')) focusWithoutRing(target, { preventScroll: true })
  })
  return React.useCallback((origin?: HTMLElement | null) => {
    const element = origin ?? area.current?.ownerDocument.activeElement
    if (element instanceof HTMLElement) {
      captured.current = { element, scope }
    }
  }, [area, scope])
}

interface LibraryMenuItem {
  id: string
  label: string
  icon?: React.ReactNode
  disabled?: boolean
  pending?: boolean
  danger?: boolean
  onSelect: () => void
}

/** 保存期间保留按钮和键盘焦点；仅提交按钮显示进度，错误显示在固定操作区。 */
export function LibraryEditorFooter(props: {
  editing: boolean
  busy: boolean
  saving: 'save' | 'primary' | false
  blocked?: boolean
  error?: string
  help: string
  cancelLabel: string
  saveLabel: string
  primaryLabel: string
  pendingLabel: string
  close: () => void
  save: () => void
  primary: () => void
  inert?: boolean
}) {
  const close = useEventHandler(() => { if (!props.busy) props.close() })
  const save = useEventHandler(() => { if (!props.busy && !props.blocked) props.save() })
  const primary = useEventHandler(() => { if (!props.busy && !props.blocked) props.primary() })
  return (
    <footer
      className={css.footer}
      inert={props.inert}
    >
      <div className={css.feedback}>
        <p className={css.note} aria-hidden={!!props.error}>{props.help}</p>
        {props.error && <p className={css.error} role="alert">{props.error}</p>}
      </div>
      <div className={css.footerActions}>
        <Button variant="outline" aria-disabled={props.busy} className={props.busy ? 'product-control-pending' : undefined}
          onClick={close}>{props.cancelLabel}</Button>
        {!props.editing && (
          <Button variant="outline" disabled={props.blocked} aria-disabled={props.busy || props.blocked} aria-busy={props.saving === 'save'}
            className={props.busy && !props.blocked ? 'product-control-pending' : undefined}
            onClick={save}>
            <span className={css.reservedLabel}>
              <span aria-hidden={props.saving === 'save'}>{props.saveLabel}</span>
              <span aria-hidden={props.saving !== 'save'}>{props.pendingLabel}</span>
            </span>
          </Button>
        )}
        <Button variant="primary" disabled={props.blocked} aria-disabled={props.busy || props.blocked} aria-busy={props.saving === 'primary'}
          className={props.busy && !props.blocked ? 'product-control-pending' : undefined}
          onClick={primary}>
          <span className={css.reservedLabel}>
            <span aria-hidden={props.saving === 'primary'}>{props.primaryLabel}</span>
            <span aria-hidden={props.saving !== 'primary'}>{props.pendingLabel}</span>
          </span>
        </Button>
      </div>
    </footer>
  )
}

/** 收起次要操作；选中后先把焦点放回触发按钮，确认框关闭时可以回到这里。 */
export function LibraryMoreMenu(props: {
  label: string
  variant?: 'outline' | 'ghost'
  locked?: boolean
  items: readonly LibraryMenuItem[]
}) {
  const [requestedOpen, setOpen] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  const pending = props.items.some(item => item.pending)
  const locked = props.locked || pending
  const close = useEventHandler(() => { setOpen(false) })
  const toggle = useEventHandler(() => { if (!locked) setOpen(open => !open) })
  const select = useEventHandler((id: string) => {
    setOpen(false)
    if (trigger.current) focusWithoutRing(trigger.current)
    if (!locked) props.items.find(item => item.id === id)?.onSelect()
  })
  return <Menu portal align="end" open={requestedOpen && !locked} onClose={close}
    items={props.items.map(({ id, label, icon, disabled, danger }) => ({ id, label, icon, disabled, danger }))}
    onSelect={select}
    anchor={<Button ref={trigger} variant={props.variant ?? 'ghost'} size="sm" title={props.label} aria-label={props.label}
      aria-haspopup="menu" aria-expanded={requestedOpen && !locked} aria-disabled={locked || false} aria-busy={pending}
      className={clsx(css.iconButton, locked && 'product-control-pending')}
      onClick={toggle}><IconEllipsisOutlineRegular size={16} /></Button>} />
}

/** 专家卡片的高度和间距；虚拟列表按它们排布，样式通过自定义属性读取。 */
export const EXPERT_CARD_HEIGHT = 172
/** 虚拟列表的卡片间距。 */
export const EXPERT_CARD_GAP = 16

/** 启用状态筛选。
 * @param id 控件标识。
 * @param value 当前值，空值表示全部。
 * @param onChange 选中后的处理。
 * @param t 当前语言的词条读取。
 * @returns 可直接传给筛选行的下拉条件。
 */
export function statusFilter(
  id: string, value: string, onChange: (value: string) => void, t: (key: AgencyKey) => string,
): CategorySelectProps {
  return { id, value, onChange, label: t('settings.filter.status'), options: [
    { value: '', label: t('settings.filter.allStatuses') },
    { value: 'enabled', label: t('settings.enabled') },
    { value: 'disabled', label: t('settings.disabled') },
  ] }
}

/** 列表筛选行：下拉条件、搜索框和右侧操作，专家、专家团和成员选择共用。
 * @param props 筛选条件、搜索输入和右侧操作。
 * @returns 可换行的筛选行。
 */
export function LibraryFilters(props: {
  readonly filters: readonly CategorySelectProps[]
  readonly search: React.ComponentProps<typeof Input>
  readonly searchRef: React.Ref<HTMLInputElement>
  readonly children?: React.ReactNode
}) {
  return <div className={css.filters}>
    {props.filters.map(filter => <CategorySelect key={filter.id} {...filter} />)}
    <div className={css.filterSearch}>
      <Input autoComplete="off" spellCheck={false} icon={<IconSearchOutlineMedium size={16} />} {...props.search} ref={props.searchRef} />
    </div>
    {props.children && <div className={css.filterActions}>{props.children}</div>}
  </div>
}

/** 空列表提示；有筛选条件时说明没有匹配并提供清除入口。
 * @param props 标题、说明和清除操作。
 * @returns 产品统一的空状态。
 */
export function LibraryEmpty(props: {
  readonly title: string
  readonly hint?: string
  readonly resetLabel: string
  readonly onReset?: (() => void) | undefined
}) {
  return <div className="product-capability-empty">
    <div>{props.title}</div>
    {props.hint && <p className={css.note}>{props.hint}</p>}
    {props.onReset && <Button variant="outline" onClick={props.onReset}>{props.resetLabel}</Button>}
  </div>
}

/** 专家与专家团共享的卡片：使用、查看、更多菜单和启用开关；操作收到卡片对应的条目。 */
export function LibraryCard<T>(props: {
  item: T
  name: string
  avatar: React.ReactNode
  metadata: React.ReactNode
  description: string
  enabled: boolean
  disabled?: boolean
  locked?: boolean
  pending?: boolean
  enabledLabel: string
  disabledLabel: string
  toggle: (item: T) => void
  useLabel: string
  using: boolean
  onUse: (item: T) => void
  viewLabel: string
  /** The details are being read after the view button was used. */
  viewing?: boolean
  onView: (item: T) => void
  moreItems: readonly LibraryMenuItem[]
  moreLabel: string
  testId: string
}) {
  const locked = props.locked === true
  const use = useEventHandler(() => { if (!locked && !props.disabled) props.onUse(props.item) })
  const view = useEventHandler(() => { props.onView(props.item) })
  const toggle = useEventHandler(() => { if (!props.disabled && !locked && !props.pending) props.toggle(props.item) })
  return (
    <article className={css.card} style={{ '--expert-card-height': `${EXPERT_CARD_HEIGHT}px` } as React.CSSProperties}
      data-testid={props.testId} aria-label={props.name}>
      <div className={css.cardBody}>
        <div className={css.cardHeader}>
          {props.avatar}
          <div className={css.cardIdentity}>
            <div className={css.cardName} title={props.name}>{props.name}</div>
            <div className={css.cardDescription} title={props.description}>{props.description}</div>
          </div>
        </div>
        <div className={css.cardMeta}>{props.metadata}</div>
      </div>
      <div className={css.cardActions}>
        <Button variant="outline" size="sm" disabled={props.disabled} aria-disabled={props.disabled || locked} aria-busy={props.using}
          className={clsx(locked && !props.disabled && 'product-control-pending')}
          onClick={use}>{props.useLabel}</Button>
        <Button size="sm" icon={<IconEyeOutlineMedium size={16} />} aria-haspopup="dialog" aria-busy={props.viewing ?? false} onClick={view}>{props.viewLabel}</Button>
        <LibraryMoreMenu label={props.moreLabel} items={props.moreItems} locked={locked} />
        <div className={css.cardSwitch} aria-disabled={props.disabled || locked || props.pending || false}
          aria-busy={props.pending || false}>
          <PrimitiveSwitch
            checked={props.enabled}
            disabled={props.disabled}
            label={`${props.name}：${props.enabled ? props.enabledLabel : props.disabledLabel}`}
            title={props.enabled ? props.enabledLabel : props.disabledLabel}
            onChange={toggle}
          />
          <span className={clsx(css.reservedLabel, css.cardSwitchLabel)}>
            <span aria-hidden={!props.enabled}>{props.enabledLabel}</span>
            <span aria-hidden={props.enabled}>{props.disabledLabel}</span>
          </span>
        </div>
      </div>
    </article>
  )
}

/** 删除、放弃修改及启用依赖使用同一种确认弹窗。
 * 说明放宿主描述槽，避免正文边距把句子压到按钮上。
 * 破坏性操作传 danger，确认键用宿主警示模式的红色描边。
 */
export function LibraryConfirm(props: {
  title: string
  closeLabel: string
  description?: string
  children?: React.ReactNode
  confirmLabel: string
  pendingLabel?: string
  cancelLabel: string
  busy?: boolean
  error?: string | null
  danger?: boolean
  confirm: () => void
  close: () => void
}) {
  const close = useEventHandler(() => { if (!props.busy) props.close() })
  const confirm = useEventHandler(() => { if (!props.busy) props.confirm() })
  return (
    <Modal
      open
      closeLabel={props.closeLabel}
      className={css.confirmModal}
      contentClassName={css.modalContent}
      title={props.title}
      description={props.description}
      onClose={close}
      footer={<div className={css.confirmFooter}>
        {props.error && <div className={css.error} role="alert" tabIndex={0}>{props.error}</div>}
        <div className={css.confirmActions}>
          <Button variant="outline" aria-disabled={props.busy} className={props.busy ? 'product-control-pending' : undefined}
            onClick={close}>{props.cancelLabel}</Button>
          <Button variant={props.danger ? 'outline' : 'primary'} aria-disabled={props.busy}
            aria-busy={props.busy} className={clsx(props.danger && css.danger, props.busy && 'product-control-pending')}
            onClick={confirm}>{props.pendingLabel ? <span className={css.reservedLabel}>
              <span aria-hidden={props.busy === true}>{props.confirmLabel}</span>
              <span aria-hidden={props.busy !== true}>{props.pendingLabel}</span>
            </span> : props.confirmLabel}</Button>
        </div>
      </div>}
    >
      {props.children}
    </Modal>
  )
}
