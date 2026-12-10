import { useCallback, type ComponentProps } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'

/** Bind a list item's action to the native button while preserving its focus and drag props. */
export function LibraryItemButton<T>({ item, onActivate, ...button }: Omit<ComponentProps<typeof Button>, 'onClick'> & {
  readonly item: T
  readonly onActivate: (item: T) => void
}) {
  const activate = useCallback(() => { onActivate(item) }, [item, onActivate])
  return <Button {...button} onClick={activate} />
}
