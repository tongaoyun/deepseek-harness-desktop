/** Stable file rows with native icons and authorized actions. */
import { useCallback, useRef, useState, type ReactNode } from 'react'
import { Checkbox, FileTypeIcon, IconEllipsisOutlineRegular, Menu, fileSizeText, focusWithoutRing, type MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LibraryEntry, LibraryFile } from '@deepseek-harness/product/library'
import type { LibraryText } from './library-data.ts'
import type { LibraryLocation } from './library-data.ts'
import type { LibraryDragProps } from './useLibraryDrag.ts'
import css from '../DeepSeekHarnessProduct.module.css'

const SOURCE_LABELS = { CONVERSATION: 'libraryFromConversation', UPLOAD: 'libraryFromUpload' } as const
/** Directory entries and global files share presentation without inventing file metadata for folders. */
export interface LibraryItem {
  readonly entry: LibraryEntry
  readonly libraryName: string
  readonly canManage: boolean
  readonly lastAccessedAt: string | null
  readonly sourceKind?: LibraryFile['sourceKind']
  readonly sourceSessionId?: string | null
}
/** Selection box of one row. */
function LibraryFileCheck({ file, checked, disabled, t, onSelect }: {
  readonly file: LibraryItem
  readonly checked: boolean
  readonly disabled: boolean
  readonly t: LibraryText
  readonly onSelect: (file: LibraryItem) => void
}): ReactNode {
  const select = useCallback(() => { onSelect(file) }, [file, onSelect])
  return <Checkbox className={css.libraryPickerCheck} checked={checked} disabled={disabled}
    label={`${t('libraryChoose')}: ${file.entry.name}`} onChange={select} />
}

/** Native file icons, metadata and row menus retain identity across reads.
 * @param props Authorized files and owner actions.
 * @returns Authorized files and folders in a list.
 */
export function LibraryFileList({
  files, t, pending, directory = false, location, trail = [], dragProps, selected, onSelect, onOpen, onSource, onEdit,
}: {
  readonly files: readonly LibraryItem[]
  readonly t: LibraryText
  readonly pending: boolean
  readonly directory?: boolean
  readonly location?: LibraryLocation
  readonly trail?: readonly LibraryEntry[]
  readonly dragProps?: LibraryDragProps
  readonly selected: ReadonlySet<string>
  readonly onSelect: (file: LibraryItem) => void
  readonly onOpen: (file: LibraryItem) => void
  readonly onSource?: (sessionId: string) => void
  readonly onEdit: (file: LibraryItem, kind: 'rename' | 'move' | 'delete') => void
}): ReactNode {
  if (files.length === 0) return null
  return (
    <div>
      <div className={css.libraryFileHead} data-directory={directory || undefined} aria-hidden="true"><span /><span>{t('libraryName')}</span><span>{t(directory ? 'updatedAt' : 'libraryAccessed')}</span><span>{t('librarySize')}</span>{!directory && <span>{t('librarySource')}</span>}<span /></div>
      <ul className={css.libraryFileRows} aria-label={t('libraryFiles')}>
        {files.map(file => <li key={file.entry.id} className={css.libraryFileRow} data-directory={directory || undefined}
          {...(file.entry.kind === 'FOLDER' && location ? dragProps?.(
            { library: location.library, parentId: file.entry.id, parentName: file.entry.name },
            undefined, trail.map(folder => folder.id),
          ) : {})}>
          <LibraryFileCheck file={file} checked={selected.has(file.entry.id)} disabled={pending} t={t} onSelect={onSelect} />
          <button type="button" className={css.libraryFileName}
            {...dragProps?.(undefined, file)}
            onClick={() => { onOpen(file) }}>
            {file.entry.kind === 'FOLDER' ? <FileTypeIcon kind="folder" size={24} /> : <FileTypeIcon path={file.entry.name} size={24} />}
            <span><strong>{file.entry.name}</strong>{!directory && <small>{file.libraryName}</small>}</span>
          </button>
          <time className={css.libraryFileDate} dateTime={file.lastAccessedAt ?? undefined}>
            {file.lastAccessedAt ? new Date(file.lastAccessedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' }) : '—'}
          </time>
          <span className={css.libraryFileSize}>{file.entry.kind === 'FOLDER' ? '—' : fileSizeText(file.entry.sizeBytes)}</span>
          {!directory && <span className={css.libraryFileSource}
            data-empty={!file.sourceKind && !(file.sourceSessionId && onSource) || undefined}>
            {!!file.sourceSessionId && onSource && <button type="button" onClick={() => { onSource(file.sourceSessionId as string) }}>{t('libraryFromConversation')}</button>}
            {!(file.sourceSessionId && onSource) && (file.sourceKind ? t(SOURCE_LABELS[file.sourceKind]) : '—')}</span>}
          {file.canManage && <LibraryFileActions file={file} t={t} pending={pending}
            onEdit={onEdit} />}
        </li>)}
      </ul>
    </div>
  )
}
/** Reuse the native entry menu in file rows and folder navigation.
 * @param props Authorized entry, available operations and mutation callback.
 * @returns A stable menu trigger that restores focus before opening an editor.
 */
export function LibraryFileActions({ file, t, pending, onEdit }: {
  readonly file: LibraryItem
  readonly t: LibraryText
  readonly pending: boolean
  readonly onEdit: (file: LibraryItem, kind: 'rename' | 'move' | 'delete') => void
}): ReactNode {
  const [open, setOpen] = useState(false)
  if (open && pending) setOpen(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const items: MenuEntry[] = [{ id: 'rename', label: t('libraryRename') }, { id: 'move', label: t('libraryMove') }, { id: 'delete', label: t('deleteResource'), danger: true }]
  const closeMenu = useCallback(() => { setOpen(false) }, [])
  const selectAction = useCallback((id: string) => {
    if (pending) return
    if (trigger.current) focusWithoutRing(trigger.current)
    setOpen(false)
    if (id === 'rename' || id === 'move' || id === 'delete') onEdit(file, id)
  }, [file, onEdit, pending])
  return <div className={css.libraryFileActions}><Menu open={open && !pending} items={items} portal align="end" onClose={closeMenu}
    onSelect={selectAction} anchor={<button type="button" ref={trigger} className={css.cardAction} aria-label={`${t('resourceActions')} · ${file.entry.name}`}
      aria-disabled={pending} aria-haspopup="menu" aria-expanded={open && !pending} onClick={() => { if (!pending) setOpen(!open) }}>
      <IconEllipsisOutlineRegular size={18} />
    </button>} /></div>
}
