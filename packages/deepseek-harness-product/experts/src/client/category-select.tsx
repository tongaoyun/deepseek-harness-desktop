import { useLayoutEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { Button, IconChevronDownOutlineRegular, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useEventHandler } from './use-event-handler.ts'
import css from './Experts.module.css'

/** 单选下拉的参数；pending 时保留外观和焦点并关闭菜单。 */
export interface CategorySelectProps {
  readonly id: string
  readonly value: string
  readonly pending?: boolean
  readonly label: string
  readonly options: readonly { readonly value: string; readonly label: string }[]
  readonly onChange: (value: string) => void
}

/** 列表筛选和专家编辑共用的单选下拉，沿用原生菜单。
 * @param props 选项、当前值和等待状态。
 * @returns 触发按钮及其菜单；等待结束后需重新打开菜单。
 */
export function CategorySelect({ id, value, pending = false, label, options, onChange }: CategorySelectProps) {
  const [requestedOpen, setOpen] = useState(false)
  const open = requestedOpen && !pending
  useLayoutEffect(() => { if (pending) setOpen(false) }, [pending])
  const items = useMemo(() => options.map(option => ({ id: option.value, label: option.label })), [options])
  const close = useEventHandler(() => { setOpen(false) })
  const toggle = useEventHandler(() => { if (!pending) setOpen(current => !current) })
  const select = useEventHandler((next: string) => {
    if (pending) return
    onChange(next)
    setOpen(false)
  })
  return <Menu open={open} onClose={close} selectedId={value} align="start" portal dense items={items}
    onSelect={select}
    anchor={<Button id={id} variant="outline" size="sm" aria-label={label} aria-expanded={open} aria-haspopup="menu"
      aria-disabled={pending} aria-busy={pending} className={clsx(css.selectTrigger, pending && 'product-control-pending')}
      onClick={toggle}>
      <span className={css.selectLabel}>{options.find(option => option.value === value)?.label ?? label}</span>
      <IconChevronDownOutlineRegular className={css.selectArrow} size={12} />
    </Button>} />
}
