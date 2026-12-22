/** The folder path, search and page actions share one responsive header. */
import { useCallback, type ReactNode, type Ref } from 'react'
import { Button, IconTrashOutlineRegular, IconUsersOutlineRegular, IconUploadOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LibraryText } from './library-data.ts'
import css from '../DeepSeekHarnessProduct.module.css'

/**
 * @param props Localized heading, ancestor links, search field and available file actions.
 * @returns One row with the folder path on the left and search and actions on the right; it wraps when narrow.
 */
export function LibraryPageHeader({ t, busy, onUpload, onGenerate, onMembers, onTrash, onRename, title, path, uploadButton, children }: {
  readonly t: LibraryText
  readonly title: string
  /** Links to the folders above the current one. */
  readonly path?: ReactNode
  /** Search field. */
  readonly children: ReactNode
  readonly busy: boolean
  readonly onMembers?: () => void
  readonly onTrash?: () => void
  readonly onRename?: () => void
  readonly onUpload?: () => void
  /** Receives the upload button so an action that disappears can hand it focus. */
  readonly uploadButton?: Ref<HTMLButtonElement>
  readonly onGenerate?: () => void
}): ReactNode {
  const renameLibrary = useCallback(() => { if (!busy) onRename?.() }, [busy, onRename])
  return <header className={css.libraryPageHeader}>
    <nav className={css.libraryPath} aria-label={t('libraryPath')}>
      {path}
      <h2 className={css.libraryPageTitle} aria-label={title} aria-current="page">{onRename
        ? <Button variant="ghost" className={css.libraryRenameTitle} aria-label={`${t('libraryRename')}: ${title}`}
          aria-disabled={busy} onClick={renameLibrary}>{title}</Button>
        : title}</h2>
    </nav>
    <div className={css.libraryPageActions}>
      {children}
      {onMembers && <Button variant="ghost" onClick={onMembers}><IconUsersOutlineRegular size={16} />{t('libraryMemberList')}</Button>}
      {onTrash && <Button variant="ghost" onClick={onTrash}><IconTrashOutlineRegular size={16} />{t('libraryTrash')}</Button>}
      {onGenerate && <Button variant="outline" onClick={onGenerate}>{t('libraryGenerate')}</Button>}
      {onUpload && <Button ref={uploadButton} variant="primary" aria-disabled={busy} onClick={onUpload}>
        <IconUploadOutlineRegular size={16} />{t('libraryUpload')}
      </Button>}
    </div>
  </header>
}
