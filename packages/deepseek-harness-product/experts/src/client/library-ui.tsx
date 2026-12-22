/* oxlint-disable -- Imported community source keeps its upstream style. */
import { Button, IconEllipsisOutlineRegular, Menu, Modal, Switch as PrimitiveSwitch, focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives/client'
import React from 'react'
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

/** 控件移除后，将其仍持有的焦点交还当前内容，不滚动或抢占其他控件。
 * @param getTarget 结果提交后仍存在的焦点目标。
 * @returns 当前焦点控件使用的稳定 ref。
 */
export function useLibraryRemovalFocus<T extends HTMLElement = HTMLButtonElement>(
  getTarget: () => HTMLElement | null | undefined,
): React.RefCallback<T> {
  const control = React.useRef<T | null>(null)
  const removed = React.useRef<T | undefined>(undefined)
  const ref = React.useCallback((node: T | null) => {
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
  focusTarget(): HTMLElement | null | undefined
  onRetry: (() => void) | undefined
}) {
  const messageId = React.useId()
  const errorFocus = useLibraryRemovalFocus<HTMLDivElement>(props.focusTarget)
  return <div className="aag-directory-feedback">
    <div className="aag-editor-feedback">
      {props.error && <div ref={errorFocus} className="aag-error" role="region" aria-labelledby={messageId} tabIndex={0}>
        <p id={messageId} role="alert">{props.error}</p>
      </div>}
    </div>
    {props.error && props.onRetry && <Button variant="outline" ref={props.retryRef} aria-disabled={props.busy || (props.locked ?? false)} aria-busy={props.busy}
      className={props.busy || props.locked ? 'product-control-pending' : undefined}
      onClick={() => { if (!props.busy && !props.locked) props.onRetry?.() }}>{props.retryLabel}</Button>}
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
    const target = element !== element.ownerDocument.body && element.isConnected && !element.matches(':disabled') && !element.closest('[hidden]') ? element : getTarget()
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
  shortLabel?: string
  icon?: React.ReactNode
  disabled?: boolean
  pending?: boolean
  danger?: boolean
  onSelect(): void
}

/** 防止刷新窗口丢失编辑内容或中断尚未确认的保存。
 * @param unresolved 是否存在未保存内容或在途操作。
 */
export function useLibraryUnloadGuard(unresolved: boolean): void {
  React.useEffect(() => {
    if (!unresolved) return
    const preventUnload = (event: BeforeUnloadEvent): void => { event.preventDefault() }
    window.addEventListener('beforeunload', preventUnload)
    return () => { window.removeEventListener('beforeunload', preventUnload) }
  }, [unresolved])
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
  close(): void
  save(): void
  primary(): void
  inert?: boolean
}) {
  return (
    <footer
      className="aag-custom-footer"
      inert={props.inert}
    >
      <div className="aag-editor-feedback">
        <p className="aag-note" aria-hidden={!!props.error}>{props.help}</p>
        {props.error && <p className="aag-error" role="alert">{props.error}</p>}
      </div>
      <div className="aag-editor-actions">
        <Button variant="outline" aria-disabled={props.busy} className={props.busy ? 'product-control-pending' : undefined}
          onClick={() => { if (!props.busy) props.close() }}>{props.cancelLabel}</Button>
        {!props.editing && (
          <Button variant="outline" disabled={props.blocked} aria-disabled={props.busy || props.blocked} aria-busy={props.saving === 'save'}
            className={props.busy && !props.blocked ? 'product-control-pending' : undefined}
            onClick={() => { if (!props.busy && !props.blocked) props.save() }}>
            <span className="aag-editor-action-label">
              <span aria-hidden={props.saving === 'save'}>{props.saveLabel}</span>
              <span aria-hidden={props.saving !== 'save'}>{props.pendingLabel}</span>
            </span>
          </Button>
        )}
        <Button variant="primary" disabled={props.blocked} aria-disabled={props.busy || props.blocked} aria-busy={props.saving === 'primary'}
          className={props.busy && !props.blocked ? 'product-control-pending' : undefined}
          onClick={() => { if (!props.busy && !props.blocked) props.primary() }}>
          <span className="aag-editor-action-label">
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
  return <Menu portal align="end" open={requestedOpen && !locked} onClose={() => setOpen(false)}
    items={props.items.map(({ id, label, icon, disabled, danger }) => ({ id, label, icon, disabled, danger }))}
    onSelect={(id) => {
      setOpen(false)
      if (trigger.current) focusWithoutRing(trigger.current)
      if (!locked) props.items.find(item => item.id === id)?.onSelect()
    }}
    anchor={<Button ref={trigger} variant={props.variant ?? 'ghost'} size="sm" title={props.label} aria-label={props.label}
      aria-haspopup="menu" aria-expanded={requestedOpen && !locked} aria-disabled={locked || false} aria-busy={pending}
      className={locked ? 'aag-more product-control-pending' : 'aag-more'}
      onClick={() => { if (!locked) setOpen(open => !open) }}><IconEllipsisOutlineRegular size={16} /></Button>} />
}

/** 专家与专家团共享卡片结构，业务差异仅由内容和操作传入。首个附加操作直接显示，其余收进“更多”菜单。 */
export function LibraryCard(props: {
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
  toggle(): void
  actions: React.ReactNode
  moreItems: readonly LibraryMenuItem[]
  moreLabel: string
  testId?: string
}) {
  const [first, ...rest] = props.moreItems
  return (
    <article className="aag-expert-card" data-testid={props.testId}>
      <div className="aag-card-body">
        <div className="aag-card-header">
          {props.avatar}
          <div className="aag-card-identity">
            <div className="aag-card-name" title={props.name}>{props.name}</div>
            <div className="aag-card-description" title={props.description}>{props.description}</div>
          </div>
        </div>
        <div className="aag-card-division">{props.metadata}</div>
      </div>
      <div className="aag-card-actions">
        {props.actions}
        {first && (
          <button type="button"
            className={['aag-card-action', (props.locked || first.pending) && !first.disabled ? 'product-control-pending' : ''].filter(Boolean).join(' ')}
            disabled={first.disabled} aria-disabled={first.disabled || props.locked || first.pending || false} aria-busy={first.pending || false} title={first.label} aria-label={first.label}
            onClick={() => { if (!props.locked && !first.disabled && !first.pending) first.onSelect() }}>
            {first.icon}<span className="aag-card-action-text">{first.shortLabel ?? first.label}</span>
          </button>
        )}
        {rest.length > 0 && <LibraryMoreMenu label={props.moreLabel} items={rest} {...(props.locked ? { locked: true } : {})} />}
        <div className="aag-switch" aria-disabled={props.disabled || props.locked || props.pending || false} aria-busy={props.pending || false} onClick={(event) => {
          if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
        }}>
          <PrimitiveSwitch
            checked={props.enabled}
            disabled={props.disabled}
            label={`${props.name}：${props.enabled ? props.enabledLabel : props.disabledLabel}`}
            title={props.enabled ? props.enabledLabel : props.disabledLabel}
            onChange={() => { if (!props.disabled && !props.locked && !props.pending) props.toggle() }}
          />
          <span className="aag-switch-state aag-editor-action-label">
            <span aria-hidden={!props.enabled}>{props.enabledLabel}</span>
            <span aria-hidden={props.enabled}>{props.disabledLabel}</span>
          </span>
        </div>
      </div>
    </article>
  )
}

/** 删除、放弃修改及启用依赖使用同一种确认弹窗。说明放宿主描述槽，避免正文边距把句子压到按钮上。破坏性操作传 danger，确认键用宿主警示模式的红色描边。 */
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
  confirm(): void
  close(): void
}) {
  const extra = props.error ? <p className="aag-error" role="alert">{props.error}</p> : null
  const body = props.children || extra ? <>{props.children}{extra}</> : undefined
  return (
    <Modal
      open
      closeLabel={props.closeLabel}
      className="aag-theme aag-host-modal aag-confirm-modal"
      contentClassName="aag-confirm-content"
      title={props.title}
      description={props.description}
      onClose={() => { if (!props.busy) props.close() }}
      footer={[
        <Button key="cancel" variant="outline" aria-disabled={props.busy} className={props.busy ? 'product-control-pending' : undefined}
          onClick={() => { if (!props.busy) props.close() }}>{props.cancelLabel}</Button>,
        <Button key="confirm" variant={props.danger ? 'outline' : 'primary'} aria-disabled={props.busy}
          aria-busy={props.busy} className={[props.danger && 'is-danger', props.busy && 'product-control-pending'].filter(Boolean).join(' ')}
          onClick={() => { if (!props.busy) props.confirm() }}>{props.pendingLabel ? <span className="aag-editor-action-label">
            <span aria-hidden={props.busy === true}>{props.confirmLabel}</span>
            <span aria-hidden={props.busy !== true}>{props.pendingLabel}</span>
          </span> : props.confirmLabel}</Button>,
      ]}
    >
      {body}
    </Modal>
  )
}
