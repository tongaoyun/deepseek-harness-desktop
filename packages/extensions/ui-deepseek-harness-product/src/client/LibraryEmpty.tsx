/** Explain an empty file list and offer the action that fills it. */
import type { ReactNode } from 'react'
import { Button, IconFolderCloseRegular, IconSearchOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LibraryText } from './library-data.ts'
import css from '../DeepSeekHarnessProduct.module.css'

/**
 * @param props Whether a search is active, how to clear it, and the upload action when the employee can write here.
 * @returns A centered message with at most one action.
 */
export function LibraryEmpty({ t, searching, onClear, onUpload }: {
  readonly t: LibraryText
  readonly searching: boolean
  readonly onClear: () => void
  readonly onUpload?: () => void
}): ReactNode {
  if (searching) return <div className={css.libraryHomeEmpty}>
    <IconSearchOutlineRegular size={32} />
    <p>{t('libraryNoMatches')}</p>
    <Button variant="outline" onClick={onClear}>{t('libraryClearSearch')}</Button>
  </div>
  return <div className={css.libraryHomeEmpty}>
    <IconFolderCloseRegular size={32} />
    <p>{t('libraryEmpty')}</p>
    {onUpload && <small>{t('libraryEmptyHint')}</small>}
    {onUpload && <Button variant="outline" onClick={onUpload}>{t('libraryUploadFirst')}</Button>}
  </div>
}
