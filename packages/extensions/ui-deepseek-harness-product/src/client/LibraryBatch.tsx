/** Move, delete or download several entries; each entry settles on its own. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { z } from 'zod'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { Button, FileTypeIcon, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LibraryItem } from './LibraryFileList.tsx'
import { LibraryDirectoryPicker } from './LibraryDirectoryPicker.tsx'
import { libraryFileIdentity, useLibraryRequests, type LibraryLocation, type LibraryText } from './library-data.ts'
import { productErrorMessage, stopsBatch } from './product-errors.ts'
import css from '../DeepSeekHarnessProduct.module.css'

/** Operation applied to every selected entry. */
export type LibraryBatchKind = 'move' | 'delete' | 'download'

const TITLES = { move: 'libraryMove', delete: 'deleteResource', download: 'libraryBatchDownload' } as const
const SUBMIT_LABELS = { move: 'libraryMove', delete: 'deleteResource', download: 'libraryDownloadChoose' } as const
const directorySchema = z.union([
  z.object({ cancelled: z.literal(true) }), z.object({ cancelled: z.literal(false), directoryId: z.string() }),
])

/** Confirmed entries leave the list; failed ones stay with their reason and can be retried.
 * @param props Operation, selected entries and the library that receives moved ones.
 * @returns Dialog that closes itself after every entry was moved or deleted.
 */
export function LibraryBatch({ kind, items, location, t, renderFactorySlot, onClose }: PropsRenderFactories & {
  readonly kind: LibraryBatchKind
  readonly items: readonly LibraryItem[]
  /** Library shown by the destination picker. */
  readonly location?: LibraryLocation
  readonly t: LibraryText
  /** `changed` reports that the server may hold different entries than the listing. */
  readonly onClose: (changed: boolean) => void
}): ReactNode {
  const request = useLibraryRequests()
  // Folders are deleted last so their selected contents are gone first.
  const [remaining, setRemaining] = useState<readonly LibraryItem[]>(() => kind === 'download'
    ? items.filter(item => item.entry.kind === 'FILE')
    : [...items].sort((left, right) => Number(left.entry.kind === 'FOLDER') - Number(right.entry.kind === 'FOLDER')))
  const [failures, setFailures] = useState<ReadonlyMap<string, unknown>>(new Map())
  const [error, setError] = useState<unknown>()
  const [progress, setProgress] = useState<{ readonly done: number; readonly total: number }>()
  const [completed, setCompleted] = useState(0)
  const [destination, setDestination] = useState<LibraryLocation>()
  const writing = useRef<AbortController>(undefined)
  const changed = useRef(false)
  useEffect(() => () => { writing.current?.abort() }, [])
  const running = progress !== undefined
  const movable = destination !== undefined && destination.library.canManage
    && remaining.every(item => item.entry.libraryId === destination.library.id && item.entry.id !== destination.parentId)
    && remaining.some(item => item.entry.parentId !== destination.parentId)
  const ready = remaining.length > 0 && (kind !== 'move' || movable)
  const run = useCallback(async () => {
    if (writing.current || !ready) return
    const controller = new AbortController(), signal = controller.signal
    writing.current = controller
    setProgress({ done: 0, total: remaining.length })
    const operate = async ({ entry }: LibraryItem, directoryId: string | undefined): Promise<void> => {
      if (kind === 'download') {
        await request('library.files.download', { ...libraryFileIdentity(entry), directoryId }, signal)
      } else if (kind === 'delete') {
        changed.current = true
        await request('library.entries.delete', { libraryId: entry.libraryId, entryId: entry.id, version: entry.version }, signal)
      } else if (destination && entry.parentId !== destination.parentId) {
        changed.current = true
        await request('library.entries.update', { libraryId: entry.libraryId, entryId: entry.id, name: entry.name,
          parentId: destination.parentId, version: entry.version }, signal)
      }
      signal.throwIfAborted()
    }
    let left = remaining
    try {
      let directoryId: string | undefined
      if (kind === 'download') {
        const chosen = directorySchema.parse(await request('library.files.download.directory', {}, signal))
        signal.throwIfAborted()
        if (chosen.cancelled) return
        directoryId = chosen.directoryId
      }
      setError(undefined)
      for (const [done, item] of remaining.entries()) {
        setProgress({ done, total: remaining.length })
        const id = item.entry.id
        try {
          await operate(item, directoryId)
          left = left.filter(value => value.entry.id !== id)
          setRemaining(left)
          setCompleted(value => value + 1)
          setFailures(current => new Map([...current].filter(([key]) => key !== id)))
        } catch (failure) {
          if (signal.aborted) return
          setFailures(current => new Map(current).set(id, failure))
          if (stopsBatch(failure)) break
        }
      }
      if (left.length === 0 && kind !== 'download') onClose(changed.current)
    } catch (failure) {
      if (!signal.aborted) setError(failure)
    } finally {
      writing.current = undefined
      setProgress(undefined)
    }
  }, [destination, kind, onClose, ready, remaining, request])
  const submit = useCallback(() => { void run() }, [run])
  const close = useCallback(() => { if (!writing.current) onClose(changed.current) }, [onClose])
  const cancel = useCallback(() => {
    if (writing.current) writing.current.abort()
    else close()
  }, [close])
  const changeDestination = useCallback((value: LibraryLocation | undefined) => { setDestination(value) }, [])
  const summary = (): string => {
    if (kind === 'delete') return t('libraryBatchDeleteConfirm').replace('{count}', String(remaining.length))
    if (kind === 'move') return t('libraryBatchMoveHint').replace('{count}', String(remaining.length))
    if (remaining.length === 0) return t('libraryDownloaded').replace('{count}', String(completed))
    return t(items.some(item => item.entry.kind === 'FOLDER') ? 'libraryDownloadFilesOnly' : 'libraryDownloadHint')
      .replace('{count}', String(remaining.length))
  }
  return <Modal open title={t(TITLES[kind])} closeLabel={t('close')} onClose={close}
    className={`${css.detailModal} ${css.libraryModal} ${kind === 'move' ? css.libraryPicker : css.libraryDialog}`}
    contentClassName={css.detailModalContent as string}
    footer={<div className={css.libraryMutationFooter}>
      <div className={css.feedbackResult}>
        <span aria-hidden="true">{t('libraryBatchFailures').replace('{count}', String(remaining.length))}</span>
        {(failures.size > 0 || error !== undefined) && <p role="alert" tabIndex={0} className={css.catalogError}>
          {error === undefined ? t('libraryBatchFailures').replace('{count}', String(failures.size))
            : productErrorMessage(error, t, 'libraryBatchFailed')}</p>}
        {progress && failures.size === 0 && <p role="status">{t('libraryBatchProgress')
          .replace('{done}', String(progress.done)).replace('{total}', String(progress.total))}</p>}
      </div>
      <div className={css.detailActions}>
        <Button variant="outline" onClick={cancel}>{t(remaining.length === 0 ? 'close' : 'cancel')}</Button>
        {remaining.length > 0 && <Button variant="primary" aria-disabled={running || !ready} aria-busy={running}
          onClick={submit}>{t(SUBMIT_LABELS[kind])}</Button>}
      </div>
    </div>}>
    <div className={css.libraryBatchBody}>
      <p>{summary()}</p>
      {kind === 'move' && <LibraryDirectoryPicker t={t} navigationLocked={running} renderFactorySlot={renderFactorySlot}
        {...(location ? { rootLibrary: location.library } : {})} onLocation={changeDestination} />}
      {(kind !== 'move' || failures.size > 0) && <ul className={css.libraryBatchItems} aria-label={t('libraryFiles')}>
        {remaining.map(({ entry }) => <li key={entry.id}>
          {entry.kind === 'FOLDER' ? <FileTypeIcon kind="folder" size={20} /> : <FileTypeIcon path={entry.name} size={20} />}
          <span>{entry.name}{failures.has(entry.id) && <span className={css.libraryUploadReason}>
            {productErrorMessage(failures.get(entry.id), t, 'libraryBatchFailed')}</span>}</span>
        </li>)}
      </ul>}
    </div>
  </Modal>
}
