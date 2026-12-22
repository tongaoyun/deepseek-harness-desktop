/** Selection actions and recent-file filters above the file rows. */
import { useCallback, type ReactNode } from 'react'
import { Button, Checkbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { CategorySelect } from '@deepseek-harness/product-experts/client'
import type { LibraryBatchKind } from './LibraryBatch.tsx'
import type { LibraryItem } from './LibraryFileList.tsx'
import type { LibraryFileCategory, LibraryFileSort, LibraryText } from './library-data.ts'
import css from '../DeepSeekHarnessProduct.module.css'

/** Type and order of the recent list. */
export interface LibraryListFilter {
  readonly category: LibraryFileCategory
  readonly sort: LibraryFileSort
}

/** Show every type in latest-access order. */
export const DEFAULT_LIBRARY_FILTER: LibraryListFilter = { category: 'all', sort: 'accessed' }

const CATEGORIES = [['all', 'libraryTypeAll'], ['document', 'libraryTypeDocument'], ['media', 'libraryTypeMedia'],
  ['html', 'libraryTypeHtml'], ['other', 'libraryTypeOther']] as const
const SORTS = [['accessed', 'libraryAccessed'], ['updated', 'updatedAt'], ['name', 'libraryName'], ['size', 'librarySize']] as const

function BatchAction({ kind, label, blocked, busy, onRun }: {
  readonly kind: LibraryBatchKind
  readonly label: string
  /** Why the selection does not allow this action. */
  readonly blocked: string | undefined
  readonly busy: boolean
  readonly onRun: (kind: LibraryBatchKind) => void
}): ReactNode {
  const unavailable = busy || blocked !== undefined
  const run = useCallback(() => { if (!unavailable) onRun(kind) }, [kind, onRun, unavailable])
  return <Button variant="outline" size="sm" title={blocked} aria-disabled={unavailable} onClick={run}>{label}</Button>
}

/**
 * @param props Visible rows, current selection, and filters when the listing supports them.
 * @returns A row of fixed height, so selecting files does not move the list.
 */
export function LibraryListToolbar({ t, files, selected, busy, filter, onFilter, onSelectAll, onClear, onRun }: {
  readonly t: LibraryText
  readonly files: readonly LibraryItem[]
  readonly selected: readonly LibraryItem[]
  readonly busy: boolean
  /** Absent for folders, which the server always orders by kind and name. */
  readonly filter?: LibraryListFilter
  readonly onFilter: (filter: LibraryListFilter) => void
  readonly onSelectAll: () => void
  readonly onClear: () => void
  readonly onRun: (kind: LibraryBatchKind) => void
}): ReactNode {
  const all = files.length > 0 && selected.length === files.length
  const toggleAll = useCallback((next: boolean) => { if (next) onSelectAll(); else onClear() }, [onClear, onSelectAll])
  const changeCategory = useCallback((value: string) => {
    const category = CATEGORIES.find(([id]) => id === value)?.[0]
    if (filter && category) onFilter({ ...filter, category })
  }, [filter, onFilter])
  const changeSort = useCallback((value: string) => {
    const sort = SORTS.find(([id]) => id === value)?.[0]
    if (filter && sort) onFilter({ ...filter, sort })
  }, [filter, onFilter])
  const manageable = selected.every(item => item.canManage)
  const sameLibrary = new Set(selected.map(item => item.entry.libraryId)).size === 1
  const moveBlocked = (): string | undefined => {
    if (!manageable) return t('libraryBatchForbidden')
    return sameLibrary ? undefined : t('libraryBatchMoveOneLibrary')
  }
  return <div className={css.libraryListToolbar}>
    {files.length > 0 && <Checkbox checked={all} indeterminate={selected.length > 0 && !all} disabled={busy} onChange={toggleAll}
      label={selected.length > 0 ? t('librarySelectionCount').replace('{count}', String(selected.length)) : t('librarySelectAll')} />}
    {selected.length > 0 && <div role="group" aria-label={t('libraryBatchActions')} className={css.libraryListActions}>
      <BatchAction kind="move" label={t('libraryMove')} blocked={moveBlocked()} busy={busy} onRun={onRun} />
      <BatchAction kind="download" label={t('libraryBatchDownload')} busy={busy} onRun={onRun}
        blocked={selected.some(item => item.entry.kind === 'FILE') ? undefined : t('libraryBatchNoFiles')} />
      <BatchAction kind="delete" label={t('deleteResource')} busy={busy} onRun={onRun}
        blocked={manageable ? undefined : t('libraryBatchForbidden')} />
      <Button variant="ghost" size="sm" onClick={onClear}>{t('libraryClearSelection')}</Button>
    </div>}
    {selected.length === 0 && filter && <div className={css.libraryListFilters}>
      <CategorySelect id="library-category" label={t('libraryType')} value={filter.category} onChange={changeCategory}
        options={CATEGORIES.map(([value, label]) => ({ value, label: t(label) }))} />
      <CategorySelect id="library-sort" label={t('librarySort')} value={filter.sort} onChange={changeSort}
        options={SORTS.map(([value, label]) => ({ value, label: t('librarySortBy').replace('{order}', t(label)) }))} />
    </div>}
  </div>
}
