/** Recycle bin of one library: restore an item or delete it permanently. */
import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Button, FileTypeIcon, Modal, focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { type Library, type LibraryTrashItem } from '@deepseek-harness/product/library'
import { listLibraryTrash, useLibraryRequests, type LibraryText } from './library-data.ts'
import { LibraryItemButton } from './LibraryItemButton.tsx'
import { LibraryLoading } from './LibraryLoading.tsx'
import { LibraryPagination } from './LibraryPagination.tsx'
import { productErrorMessage } from './product-errors.ts'
import { useLibraryListing } from './useLibraryListing.ts'
import { useResultFocus } from './useResultFocus.ts'
import css from '../DeepSeekHarnessProduct.module.css'

type TrashPage = Awaited<ReturnType<typeof listLibraryTrash>>
const dateText = (value: string) => new Date(value).toLocaleDateString(undefined, { dateStyle: 'short' })

/** List deleted items page by page; a failed operation keeps the list and can be repeated.
 * @param props Library whose bin is shown, localized text and the close command.
 * @returns The recycle bin dialog. `onClose` receives whether an item was restored.
 */
export function LibraryTrash({ library, t, onClose }: {
  readonly library: Library
  readonly t: LibraryText
  readonly onClose: (restored: boolean) => void
}): ReactNode {
  const request = useLibraryRequests()
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<TrashPage>()
  const [busyId, setBusyId] = useState<string>()
  const [purging, setPurging] = useState<LibraryTrashItem>()
  const restored = useRef(false)
  const writing = useRef(false)
  const content = useRef<HTMLDivElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const cancelButton = useRef<HTMLButtonElement>(null)
  const confirmed = useRef(false)
  const capture = useResultFocus(content, closeButton)
  const { pending, failure, reload, report, retry } = useLibraryListing<TrashPage>({
    identity: library.id, page, onPage: setPage, capture, accept: setResult,
    read: signal => listLibraryTrash(request, library.id, page, signal),
  })
  const run = useCallback(async (method: 'library.trash.restore' | 'library.trash.delete', { entry }: LibraryTrashItem) => {
    if (writing.current) return
    writing.current = true
    setBusyId(entry.id)
    try {
      await request(method, { libraryId: entry.libraryId, entryId: entry.id, version: entry.version })
      if (method === 'library.trash.restore') restored.current = true
      reload()
    } catch (error) { report(error) } finally {
      writing.current = false
      setBusyId(undefined)
      setPurging(undefined)
    }
  }, [reload, report, request])
  const restore = useCallback((item: LibraryTrashItem) => { void run('library.trash.restore', item) }, [run])
  const purge = useCallback(() => { if (purging) void run('library.trash.delete', purging) }, [purging, run])
  const askPurge = useCallback((item: LibraryTrashItem) => { if (!writing.current) setPurging(item) }, [])
  const cancelPurge = useCallback(() => { if (!writing.current) setPurging(undefined) }, [])
  const close = useCallback(() => { if (!writing.current) onClose(restored.current) }, [onClose])
  const busy = busyId !== undefined
  // The confirmation replaces the focused list and footer buttons in both directions.
  const confirming = purging !== undefined
  useLayoutEffect(() => {
    if (confirmed.current === confirming) return
    confirmed.current = confirming
    const target = confirming ? cancelButton.current : closeButton.current
    if (target) focusWithoutRing(target)
  }, [confirming])
  return <Modal open title={t('libraryTrashTitle', { name: library.name })} closeLabel={t('close')} onClose={close}
    className={`${css.detailModal} ${css.libraryModal} ${css.libraryPicker}`} contentClassName={css.detailModalContent as string}
    footer={<div className={css.libraryMutationFooter}>
      <div className={css.feedbackResult}>
        <span aria-hidden="true">{t('libraryTrashFailed')}</span>
        {failure && <p role="alert" tabIndex={0} className={css.catalogError}>{productErrorMessage(failure.error, t, 'libraryTrashFailed')}</p>}
      </div>
      <div className={css.detailActions}>
        {purging && <>
          <Button ref={cancelButton} variant="outline" aria-disabled={busy} onClick={cancelPurge}>{t('cancel')}</Button>
          <Button variant="primary" aria-disabled={busy} aria-busy={busy} onClick={purge}>{t('libraryTrashPurge')}</Button>
        </>}
        {!purging && failure && <Button variant="outline" aria-disabled={pending} aria-busy={pending} onClick={retry}>{t('libraryReread')}</Button>}
        {!purging && <Button ref={closeButton} variant="outline" aria-disabled={busy} onClick={close}>{t('close')}</Button>}
      </div>
    </div>}>
    {purging && <p>{t('libraryTrashPurgeConfirm', { name: purging.entry.name })}</p>}
    <div ref={content} hidden={confirming}>
      {!result && !failure && <LibraryLoading label={t('loading')} />}
      {result?.data.length === 0 && <p>{t('libraryTrashEmpty')}</p>}
      {result && result.data.length > 0 && <ul className={css.libraryTrash} aria-label={t('libraryTrash')} aria-busy={pending}>
        {result.data.map(item => <li key={item.entry.id} className={css.libraryRow}>
          {item.entry.kind === 'FOLDER' ? <FileTypeIcon kind="folder" size={24} /> : <FileTypeIcon path={item.entry.name} size={24} />}
          <div className={css.libraryRowTitle}>
            <strong>{item.entry.name}</strong>
            <span>{t('libraryTrashDetail', { name: item.deletedBy, deleted: dateText(item.deletedAt), expires: dateText(item.expiresAt) })}</span>
          </div>
          <LibraryItemButton size="sm" variant="outline" item={item} onActivate={restore}
            aria-label={t('libraryTrashRestoreName', { name: item.entry.name })}
            aria-disabled={busy || pending} aria-busy={busyId === item.entry.id}>{t('libraryTrashRestore')}</LibraryItemButton>
          <LibraryItemButton size="sm" variant="ghost" item={item} onActivate={askPurge}
            aria-label={t('libraryTrashPurgeName', { name: item.entry.name })}
            aria-disabled={busy || pending}>{t('libraryTrashPurge')}</LibraryItemButton>
        </li>)}
      </ul>}
      {result && <LibraryPagination page={page} pages={result.totalPages} locked={busy || pending} onChange={setPage} t={t} />}
    </div>
  </Modal>
}
