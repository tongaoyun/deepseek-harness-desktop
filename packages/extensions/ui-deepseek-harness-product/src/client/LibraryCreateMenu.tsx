import { useCallback, useRef, useState, type ReactNode } from 'react'
import { Button, IconPlusOutlineRegular, Menu, focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LibraryLocation, LibraryText } from './library-data.ts'
import css from '../DeepSeekHarnessProduct.module.css'

/** Add files and folders directly to the directory that owns the trigger.
 * @param props Accessible directory label and target-bound creation callback.
 * @returns Native menu with stable hover and keyboard controls.
 */
export function LibraryCreateMenu<T extends LibraryLocation | 'personal'>({ t, label, target, onCreate }: {
  readonly t: LibraryText
  readonly label: string
  readonly target: T
  readonly onCreate: (kind: 'upload' | 'folder', target: T) => void
}): ReactNode {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const closeMenu = useCallback(() => { setOpen(false) }, [])
  const selectAction = useCallback((id: string) => {
    if (trigger.current) focusWithoutRing(trigger.current)
    setOpen(false)
    if (id === 'upload' || id === 'folder') onCreate(id, target)
  }, [onCreate, target])
  const toggleMenu = useCallback(() => { setOpen(value => !value) }, [])
  return <Menu portal align="end" open={open} onClose={closeMenu} items={[
    { id: 'upload', label: t('libraryUpload') }, { id: 'folder', label: t('libraryNewFolder') },
  ]} onSelect={selectAction} anchor={<Button ref={trigger} variant="ghost" size="sm"
    className={css.libraryAddAction} aria-label={label} aria-haspopup="menu" aria-expanded={open}
    onClick={toggleMenu}><IconPlusOutlineRegular size={16} /></Button>} />
}
