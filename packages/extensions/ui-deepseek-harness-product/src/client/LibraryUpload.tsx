/** Native file selection and per-file receipts retain successful uploads during retries. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, IconFolderCloseRegular, IconUploadOutlineRegular, fileSizeText, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LibraryEntrySchema, LibrarySelectionResultSchema, type LibrarySelection, type LibrarySkippedFile } from '@deepseek-harness/product/library'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { ProductInternalError, ProductError } from '@deepseek-harness/product/errors'
import { useLibraryRequests } from './library-data.ts'
import type { LibraryLocation, LibraryText } from './library-data.ts'
import { productErrorMessage, stopsBatch } from './product-errors.ts'
import { useResultFocus } from './useResultFocus.ts'
import { useNativeFileDrop } from './useNativeFileDrop.ts'
import { LibraryItemButton } from './LibraryItemButton.tsx'
import css from '../DeepSeekHarnessProduct.module.css'

function skipReason(reason: LibrarySkippedFile['reason'], t: LibraryText): string {
  switch (reason) {
    case 'EMPTY': return t('librarySkippedEmpty')
    case 'TOO_LARGE': return t('librarySkippedTooLarge')
    case 'NOT_FILE': return t('librarySkippedNotFile')
    case 'NAME': return t('librarySkippedName')
  }
}

/** Each file settles on its own: failures stay listed while the rest continue.
 * Retry uses the original key for the same selected file; confirmed files are never submitted twice.
 * @param props Authorized destination, files dropped before opening, and close/commit callbacks.
 * @returns Upload modal without document parsing or indexing settings.
 */
export function LibraryUpload({
  location,
  initialPaths,
  t,
  onClose,
  onCommitted,
}: {
  readonly location: LibraryLocation
  readonly initialPaths?: readonly string[]
  readonly t: LibraryText
  readonly onClose: () => void
  readonly onCommitted: () => void
}): ReactNode {
  const request = useLibraryRequests()
  const [files, setFiles] = useState<readonly LibrarySelection[]>([])
  const [pending, setPending] = useState<string>()
  const [reviewing, setReviewing] = useState(false)
  const [skipped, setSkipped] = useState<readonly LibrarySkippedFile[]>([])
  const [progress, setProgress] = useState<{ readonly done: number; readonly total: number }>()
  const [selectionError, setSelectionError] = useState<unknown>()
  const [failures, setFailures] = useState<ReadonlyMap<string, unknown>>(new Map())
  const busy = useRef(false)
  const writing = useRef<AbortController>(undefined)
  const lifetime = useRef(new AbortController())
  const owned = useRef<readonly LibrarySelection[]>([])
  const keys = useRef(new Map<string, string>())
  const folders = useRef(new Map<string, { readonly key: string; id?: string }>())
  const confirmed = useRef(false)
  const chooseButton = useRef<HTMLButtonElement>(null)
  const selectionList = useRef<HTMLUListElement>(null)
  const capture = useResultFocus(selectionList, chooseButton)
  const feedback = useRef<HTMLDivElement>(null)
  const captureFeedback = useResultFocus(feedback, chooseButton)
  useEffect(
    () => {
      if (lifetime.current.signal.aborted) lifetime.current = new AbortController()
      const owner = lifetime.current
      return () => {
        owner.abort()
        for (const file of owned.current)
          void request('library.files.upload.discard', { selectionId: file.selectionId }).catch((failure: unknown) => {
            console.warn('Library selection cleanup failed', failure)
          })
      }
    },
    [request],
  )
  const choose = useCallback(async (input: { readonly mode?: 'folder'; readonly paths?: readonly string[] } = {}) => {
    const signal = lifetime.current.signal
    if (busy.current) return
    busy.current = true
    setPending(input.paths ? 'drop' : input.mode ?? 'select')
    try {
      signal.throwIfAborted()
      const result = LibrarySelectionResultSchema.parse(await request('library.files.upload.select', input, signal))
      signal.throwIfAborted()
      if (result.length === 0) return
      const selected = result.filter(item => item.kind !== 'SKIPPED')
      const names = new Set(owned.current.map(file => JSON.stringify([...file.folders ?? [], file.name].map(name => name.trim()))))
      const conflict = selected.some((file) => {
        const path = JSON.stringify([...file.folders ?? [], file.name].map(name => name.trim()))
        if (names.has(path)) return true
        names.add(path)
        return false
      })
      if (conflict) {
        for (const file of selected) void request('library.files.upload.discard', { selectionId: file.selectionId }).catch((failure: unknown) => {
          console.warn('Library selection cleanup failed', failure)
        })
        throw new ProductError('LIBRARY_SELECTION_CONFLICT', 'Selected paths have the same destination', false)
      }
      setReviewing(true)
      const nextSkipped = result.filter(item => item.kind === 'SKIPPED')
      if (nextSkipped.length > 0) {
        setSkipped((current) => {
          const merged = new Map(current.map(item => [item.path, item]))
          for (const item of nextSkipped) merged.set(item.path, item)
          return [...merged.values()]
        })
      }
      owned.current = [...owned.current, ...selected]
      setFiles(owned.current)
      captureFeedback()
      setSelectionError(undefined)
    } catch (failure) {
      if (!signal.aborted) setSelectionError(failure)
    } finally {
      busy.current = false
      if (!signal.aborted) setPending(undefined)
    }
  }, [captureFeedback, request])
  const settleFailure = useCallback((ids: Iterable<string>, failure?: unknown) => {
    captureFeedback()
    setFailures((current) => {
      const next = new Map(current)
      for (const id of ids) {
        if (failure === undefined) next.delete(id)
        else next.set(id, failure)
      }
      return next
    })
  }, [captureFeedback])
  const upload = useCallback(async (selectionId?: string) => {
    const owner = lifetime.current.signal
    const selected = owned.current.filter(file => selectionId === undefined || file.selectionId === selectionId)
    if (busy.current || owner.aborted || selected.length === 0) return
    const cancellation = new AbortController()
    const signal = AbortSignal.any([owner, cancellation.signal])
    const closed = (): boolean => owner.aborted
    // A folder that fails once fails for its whole contents in this run.
    const failedFolders = new Map<string, unknown>()
    busy.current = true
    writing.current = cancellation
    const send = async (file: LibrarySelection): Promise<void> => {
      let parentId = location.parentId
      const segments: string[] = []
      for (const name of [...file.folders ?? [], ...(file.kind === 'FOLDER' ? [file.name] : [])]) {
        segments.push(name)
        const path = JSON.stringify(segments)
        if (failedFolders.has(path)) throw failedFolders.get(path)
        let folder = folders.current.get(path)
        if (!folder) { folder = { key: randomUUID() }; folders.current.set(path, folder) }
        if (!folder.id) {
          try {
            const entry = LibraryEntrySchema.parse(await request('library.folders.create', {
              libraryId: location.library.id, parentId, name, key: folder.key,
            }, signal))
            signal.throwIfAborted()
            if (entry.kind !== 'FOLDER' || entry.libraryId !== location.library.id || entry.parentId !== parentId || entry.name !== name.trim())
              throw new ProductInternalError('Invalid folder creation receipt', 'PRODUCT_INVALID_RESPONSE')
            folder.id = entry.id
            confirmed.current = true
          } catch (failure) {
            failedFolders.set(path, failure)
            throw failure
          }
        }
        parentId = folder.id
      }
      if (file.kind === 'FILE') {
        const key = keys.current.get(file.selectionId) ?? randomUUID()
        keys.current.set(file.selectionId, key)
        await request(
          'library.files.upload',
          { selectionId: file.selectionId, libraryId: location.library.id, parentId, key },
          signal,
        )
      }
      signal.throwIfAborted()
      void request('library.files.upload.discard', { selectionId: file.selectionId }).catch((failure: unknown) => {
        console.warn('Library selection cleanup failed', failure)
      })
      confirmed.current = true
      capture()
      owned.current = owned.current.filter(value => value.selectionId !== file.selectionId)
      setFiles(owned.current)
    }
    for (const [done, file] of selected.entries()) {
      setProgress({ done, total: selected.length })
      setPending(file.selectionId)
      try {
        await send(file)
        settleFailure([file.selectionId])
      } catch (failure) {
        if (signal.aborted) break
        settleFailure([file.selectionId], failure)
        if (stopsBatch(failure)) break
      }
    }
    busy.current = false
    writing.current = undefined
    if (closed()) return
    // The server may have stored the file whose request was cancelled.
    if (cancellation.signal.aborted) confirmed.current = true
    setPending(undefined)
    setProgress(undefined)
    if (owned.current.length === 0) onCommitted()
  }, [capture, location, onCommitted, request, settleFailure])
  const remove = useCallback((selectionId: string) => {
    if (busy.current) return
    const selected = owned.current.find(file => file.selectionId === selectionId)
    const path = selected?.kind === 'FOLDER' ? [...selected.folders ?? [], selected.name] : undefined
    const removed = owned.current.filter(file => file.selectionId === selectionId
      || path && path.every((name, index) => file.folders?.[index] === name))
    const ids = new Set(removed.map(file => file.selectionId))
    capture()
    owned.current = owned.current.filter(file => !ids.has(file.selectionId))
    for (const id of ids) keys.current.delete(id)
    setFiles(owned.current)
    settleFailure(ids)
    for (const id of ids) void request('library.files.upload.discard', { selectionId: id }).catch((failure: unknown) => {
      console.warn('Library selection cleanup failed', failure)
    })
  }, [capture, request, settleFailure])
  const close = useCallback(() => {
    if (!writing.current) {
      lifetime.current.abort()
      if (confirmed.current) onCommitted()
      else onClose()
    }
  }, [onClose, onCommitted])
  const selecting = pending === 'select' || pending === 'folder' || pending === 'drop'
  const startUpload = useCallback(() => { void upload() }, [upload])
  const retry = useCallback((selectionId: string) => { void upload(selectionId) }, [upload])
  const uploading = pending !== undefined && !selecting
  const closeOrCancel = useCallback(() => {
    if (writing.current) writing.current.abort()
    else close()
  }, [close])
  const chooseFiles = useCallback(() => { void choose() }, [choose])
  const chooseFolder = useCallback(() => { void choose({ mode: 'folder' }) }, [choose])
  const { dragging, dropProps } = useNativeFileDrop({
    blocked: () => busy.current,
    onPaths: (paths) => { void choose({ paths }) },
    onError: setSelectionError,
  })
  useEffect(() => {
    if (!initialPaths) return
    // Deferred so a remount during development chooses the dropped files once.
    const timer = setTimeout(() => { void choose({ paths: initialPaths }) })
    return () => { clearTimeout(timer) }
  }, [choose, initialPaths])
  const failureSummary = (count: number) => t('libraryUploadFailures').replace('{count}', String(count))
  const closeLabel = t(uploading ? 'libraryUploadCancel' : 'close')
  return (
    <Modal
      open
      title={t('libraryUpload')}
      closeLabel={t('close')}
      onClose={close}
      className={`${css.detailModal} ${css.libraryModal} ${css.libraryUploadDialog}`}
      contentClassName={css.detailModalContent as string}
      footer={!reviewing && selectionError === undefined ? undefined :
        <div className={css.libraryMutationFooter}>
          <div ref={feedback} className={css.libraryErrorStack}>
            <div className={css.feedbackResult}>
              <span aria-hidden="true">{t('librarySelectionFailed')}</span>
              {selectionError !== undefined && <div role="region" aria-label={t('librarySelectionFailed')} tabIndex={0} className={css.catalogError}>
                <p role="alert">{productErrorMessage(selectionError, t, 'librarySelectionFailed')}</p></div>}
            </div>
            <div className={css.feedbackResult}>
              <span aria-hidden="true">{failureSummary(files.length)}</span>
              {failures.size > 0 && <div role="region" aria-label={t('libraryUploadFailed')} tabIndex={0} className={css.catalogError}>
                <p role="alert">{failureSummary(failures.size)}</p></div>}
            </div>
          </div>
          <div className={css.detailActions}>
            <Button variant="outline" onClick={closeOrCancel}>
              {closeLabel}
            </Button>
            <Button
              variant="primary"
              aria-disabled={pending !== undefined || files.length === 0}
              aria-busy={uploading}
              onClick={startUpload}
            >
              {t('libraryUpload')}
            </Button>
          </div>
        </div>
      }
    >
      <div className={css.libraryUploadDrop} data-dragging={dragging || undefined}
        role="group" aria-label={t('libraryDropFiles')}
        data-compact={files.length > 0 || undefined} {...dropProps}>
        <IconUploadOutlineRegular size={40} />
        {progress ? <p role="status">{t('libraryUploadProgress').replace('{done}', String(progress.done)).replace('{total}', String(progress.total))}</p>
          : <p>{t('libraryDropFiles')}</p>}
        <Button ref={chooseButton} variant="primary" aria-disabled={pending !== undefined} aria-busy={pending === 'select'}
          onClick={chooseFiles}>{t('libraryChooseLocalFiles')}</Button>
        <Button variant="ghost" aria-disabled={pending !== undefined} aria-busy={pending === 'folder'}
          onClick={chooseFolder}>{t('libraryChooseLocalFolder')}</Button>
        {progress && <progress aria-label={t('libraryUpload')} value={progress.done} max={progress.total} />}
      </div>
      {skipped.length > 0 && <details open className={css.libraryUploadSkipped}>
        <summary>{t('librarySkippedFiles').replace('{count}', String(skipped.length))}</summary>
        <ul>{skipped.map(file => <li key={file.path}>{file.path}<span>{skipReason(file.reason, t)}</span></li>)}</ul>
      </details>}
      <ul ref={selectionList} className={css.libraryUploadFiles}>
        {files.map(file => (
          <li key={file.selectionId} aria-busy={pending === file.selectionId}>
            <span>{file.kind === 'FOLDER' && <IconFolderCloseRegular size={16} />}
              {[...file.folders ?? [], file.name].join('/')}{file.kind === 'FILE' && ` · ${fileSizeText(file.sizeBytes)}`}
              {failures.has(file.selectionId) && <span className={css.libraryUploadReason}>
                {productErrorMessage(failures.get(file.selectionId), t, 'libraryUploadFailed')}</span>}
            </span>
            {failures.has(file.selectionId) && <LibraryItemButton variant="ghost" size="sm" aria-label={`${t('retry')}: ${file.name}`}
              aria-disabled={pending !== undefined} item={file.selectionId} onActivate={retry}>
              {t('retry')}
            </LibraryItemButton>}
            <LibraryItemButton variant="ghost" size="sm" aria-label={`${t('remove')}: ${file.name}`} aria-disabled={pending !== undefined}
              item={file.selectionId} onActivate={remove}>
              {t('remove')}
            </LibraryItemButton>
          </li>
        ))}
      </ul>
    </Modal>
  )
}
