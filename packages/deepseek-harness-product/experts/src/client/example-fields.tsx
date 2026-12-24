/** Ready-made tasks edited one field each, shared by the expert and team editors. */
import React from 'react'
import { Button, IconPlusOutlineMedium, IconSendOutlineMedium, focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { adjacentItem, LibraryItemButton, useLibraryRemovalFocus } from './library-ui.tsx'
import type { AgencyTranslate } from './team-locale.ts'
import { TextArea } from './text-area.tsx'
import { useEventHandler } from './use-event-handler.ts'
import { useKeyedRef } from './use-keyed-ref.ts'
import css from './Experts.module.css'

const MAX_EXAMPLES = 3

/** One example; its key follows it when others are removed. */
function ExampleField(props: {
  readonly id: string
  readonly label: string
  readonly value: string
  readonly removeLabel: string
  readonly removable: boolean
  readonly disabled: boolean
  readonly fields: React.RefObject<Map<string, HTMLTextAreaElement>>
  readonly onChange: (id: string, value: string) => void
  readonly onRemove: (id: string) => void
}) {
  const field = useKeyedRef(props.fields, props.id)
  const change = useEventHandler((event: React.ChangeEvent<HTMLTextAreaElement>) => { props.onChange(props.id, event.target.value) })
  return <label className={css.field}>
    <span>{props.label}</span>
    <TextArea ref={field} aria-label={props.label} value={props.value} maxLength={1000} rows={2} disabled={props.disabled}
      onChange={change} />
    <LibraryItemButton item={props.id} variant="outline" disabled={!props.removable || props.disabled}
      onActivate={props.onRemove}>{props.removeLabel}</LibraryItemButton>
  </label>
}

/** Edit up to three examples; adding focuses the new field and removing keeps focus on a neighbour.
 * @param props Current examples, the fewest that must remain, and the change consumer.
 * @returns The fields and the button that adds one.
 */
export function ExampleFields({ examples, minimum = 0, disabled = false, t, onChange }: {
  readonly examples: readonly string[]
  readonly minimum?: number
  readonly disabled?: boolean
  readonly t: AgencyTranslate
  readonly onChange: (examples: string[]) => void
}) {
  const [keys, setKeys] = React.useState<readonly string[]>(() => examples.map(() => randomUUID()))
  // An import or a reloaded version replaces the whole list.
  if (keys.length !== examples.length) setKeys(examples.map(() => randomUUID()))
  const fields = React.useRef(new Map<string, HTMLTextAreaElement>())
  const addButton = React.useRef<HTMLButtonElement>(null)
  const added = React.useRef<string | null>(null)
  React.useLayoutEffect(() => {
    const field = added.current === null ? undefined : fields.current.get(added.current)
    added.current = null
    if (field) focusWithoutRing(field)
  }, [keys])
  const change = useEventHandler((id: string, value: string) => {
    onChange(examples.map((example, index) => keys[index] === id ? value : example))
  })
  const remove = useEventHandler((id: string) => {
    const index = keys.indexOf(id)
    const adjacent = adjacentItem(keys, index)
    const target = adjacent === undefined ? addButton.current : fields.current.get(adjacent)
    if (target) focusWithoutRing(target, { preventScroll: true })
    setKeys(current => current.filter(key => key !== id))
    onChange(examples.filter((_, position) => position !== index))
  })
  const add = useEventHandler(() => {
    const key: string = randomUUID()
    added.current = key
    setKeys(current => [...current, key])
    onChange([...examples, ''])
  })
  return <>
    {examples.map((example, index) => <ExampleField key={keys[index]} id={keys[index] ?? ''} value={example} fields={fields}
      label={`${t('team.examples')}${index + 1}`} removeLabel={t('team.removeExample')} removable={examples.length > minimum}
      disabled={disabled} onChange={change} onRemove={remove} />)}
    <Button ref={addButton} variant="outline" disabled={disabled || examples.length >= MAX_EXAMPLES} onClick={add}>
      <IconPlusOutlineMedium />{t('team.addExample')}</Button>
  </>
}

/** Examples that start a chat draft when chosen; focus on a removed example returns to the given control.
 * @param props Examples, pending state and the selection consumer; without a consumer the examples are read-only.
 * @returns One button per distinct example.
 */
export function ExampleButtons({ examples, busy, selecting, t, focusTarget, onSelect }: {
  readonly examples: readonly string[]
  readonly busy: boolean
  /** Example being written to the draft. */
  readonly selecting?: string | undefined
  readonly t: AgencyTranslate
  readonly focusTarget: () => HTMLElement | null
  readonly onSelect?: ((example: string) => void) | undefined
}) {
  const [focused, setFocused] = React.useState<string | null>(null)
  const removed = useLibraryRemovalFocus(focusTarget)
  const select = useEventHandler((example: string) => { if (!busy) onSelect?.(example) })
  return <>
    <div className={css.examples}>
      {[...new Set(examples)].map(example => <LibraryItemButton item={example} variant="outline" key={example}
        ref={example === focused ? removed : undefined} disabled={!onSelect} aria-disabled={busy || !onSelect}
        className={onSelect && busy ? 'product-control-pending' : undefined} aria-busy={selecting === example}
        onItemFocus={setFocused} onActivate={select}>
        <span>“{example}”</span>
        <IconSendOutlineMedium size={16} />
      </LibraryItemButton>)}
    </div>
    <p className={css.note}>{t('team.examplesHint')}</p>
  </>
}
