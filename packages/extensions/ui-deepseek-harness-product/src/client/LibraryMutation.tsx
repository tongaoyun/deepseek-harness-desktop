/** Native modal forms keep the draft mounted under the discard confirmation. */
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LibrarySchema, type Library, type LibraryEntry } from '@deepseek-harness/product/library'
import { ProductInternalError, ProductError, productFailure } from '@deepseek-harness/product/errors'
import { LibraryConfirm, useDraftGuard } from '@deepseek-harness/product-experts/client'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { LibraryDirectoryPicker } from './LibraryDirectoryPicker.tsx'
import { type LibraryLocation, type LibraryText } from './library-data.ts'
import { useResultFocus } from './useResultFocus.ts'
import { readLibrary, readLibraryEntry, useLibraryRequests } from './library-data.ts'
import { productErrorMessage } from './product-errors.ts'
import css from '../DeepSeekHarnessProduct.module.css'

const MUTATION_TITLES = {
  createLibrary: 'libraryNewTeam', editLibrary: 'libraryEdit', folder: 'libraryNewFolder', rename: 'libraryRename',
  move: 'libraryMove', delete: 'deleteResource', deleteLibrary: 'deleteResource',
} as const
/** Save once; a later directory refresh is owned by the parent and cannot repeat the write.
 * @param props One metadata edit or explicit deletion and its immutable resource version.
 * @returns Native modal with retained inputs and scoped pending state.
 */
export function LibraryMutation({
  renderFactorySlot,
  kind,
  location: initialLocation,
  entry: initialEntry,
  t,
  onClose,
  onCommitted,
}: PropsRenderFactories & {
  readonly kind: 'createLibrary' | 'folder' | 'rename' | 'move' | 'delete' | 'deleteLibrary' | 'editLibrary'
  readonly location?: LibraryLocation
  readonly entry?: LibraryEntry
  readonly t: LibraryText
  readonly onClose: () => void
  readonly onCommitted: (location?: LibraryLocation) => void
}): ReactNode {
  const request = useLibraryRequests()
  const [personalRoot, setPersonalRoot] = useState<LibraryLocation>()
  const [checkedEntry, setCheckedEntry] = useState<LibraryEntry>()
  const [checkedLibrary, setCheckedLibrary] = useState<Library>()
  const entry = checkedEntry ?? initialEntry
  const sourceLocation = initialLocation ?? personalRoot
  const location = checkedLibrary && sourceLocation ? { ...sourceLocation, library: checkedLibrary } : sourceLocation
  const nameInput = useRef<HTMLInputElement>(null)
  const saveButton = useRef<HTMLButtonElement>(null)
  const rootFeedback = useRef<HTMLDivElement>(null)
  const captureRootResult = useResultFocus(rootFeedback, kind === 'delete' || kind === 'deleteLibrary' ? saveButton : nameInput)
  const [rootPending, setRootPending] = useState(kind === 'folder' && !initialLocation)
  const [rootError, setRootError] = useState<unknown>()
  const [rootRevision, setRootRevision] = useState(0)
  const rootRead = useRef(false)
  useEffect(() => {
    if (kind !== 'folder' || initialLocation) return
    const controller = new AbortController()
    rootRead.current = true
    setRootPending(true)
    void readLibrary(request, undefined, controller.signal).then((library) => {
      controller.signal.throwIfAborted()
      captureRootResult()
      setPersonalRoot({ library, parentId: null })
      setRootError(undefined)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setRootError(failure)
    }).finally(() => {
      if (!controller.signal.aborted) { rootRead.current = false; setRootPending(false) }
    })
    return () => { controller.abort() }
  }, [request, kind, initialLocation, rootRevision, captureRootResult])
  const [name, setName] = useState(entry?.name ?? (kind === 'editLibrary' ? location?.library.name : '') ?? '')
  const [destination, setDestination] = useState<LibraryLocation>()
  const [operation, setOperation] = useState<'save' | 'reread'>()
  const pending = operation !== undefined
  const [error, setError] = useState<unknown>()
  const [conflict, setConflict] = useState(false)
  const [errorFallback, setErrorFallback] = useState<'saveFailed' | 'libraryLoadFailed'>('saveFailed')
  const lifetime = useRef(new AbortController())
  useEffect(
    () => {
      if (lifetime.current.signal.aborted) lifetime.current = new AbortController()
      const owner = lifetime.current
      return () => { owner.abort() }
    },
    [],
  )
  const writing = useRef(false)
  const operationKey = useRef<{ fingerprint: string; key: string }>(undefined)
  const initialName = initialEntry?.name ?? (kind === 'editLibrary' ? initialLocation?.library.name : '') ?? ''
  const deleted = kind === 'delete' || kind === 'deleteLibrary'
  const [closeBlocked, setCloseBlocked] = useState(false)
  const { discarding, requestClose, keepEditing } = useDraftGuard(
    !deleted && kind !== 'move' && kind !== 'createLibrary' && name !== initialName,
    pending,
    () => writing.current,
    onClose,
  )
  const close = useCallback(() => {
    if (writing.current) setCloseBlocked(true)
    else requestClose()
  }, [requestClose])
  const canSave = kind === 'move'
    ? entry !== undefined && destination !== undefined && destination.library.id === entry.libraryId
      && destination.library.canManage && destination.parentId !== entry.parentId && destination.parentId !== entry.id
    : deleted || (name.trim().length > 0 && (kind !== 'folder' || location?.library.canManage === true))
  const title = t(MUTATION_TITLES[kind])
  const save = useCallback(async () => {
    const signal = lifetime.current.signal
    if (discarding || writing.current || conflict || !canSave) return
    const invoke = (method: string, payload: unknown) => request(method, payload, signal)
    setCloseBlocked(false)
    writing.current = true
    setOperation('save')
    try {
      signal.throwIfAborted()
      const savedName = name.trim()
      const fingerprint = JSON.stringify([
        kind,
        savedName,
        entry?.id,
        kind === 'move' ? destination?.parentId : location?.parentId,
        location?.library.id,
      ])
      if (operationKey.current?.fingerprint !== fingerprint) operationKey.current = { fingerprint, key: randomUUID() }
      const key = operationKey.current.key
      let committedLocation = location
      if (kind === 'createLibrary') {
        const library = LibrarySchema.parse(await invoke('library.create', { name: savedName, key }))
        committedLocation = { library, parentId: null }
      } else if (kind === 'editLibrary' && location) {
        const library = LibrarySchema.parse(await invoke('library.update', {
          libraryId: location.library.id,
          name: savedName,
          version: location.library.version,
        }))
        committedLocation = { ...location, library }
      } else if (kind === 'folder' && location)
        await invoke('library.folders.create', {
          libraryId: location.library.id,
          parentId: location.parentId,
          name: savedName,
          key,
        })
      else if ((kind === 'rename' || kind === 'move') && entry)
        await invoke('library.entries.update', {
          libraryId: entry.libraryId,
          entryId: entry.id,
          name: kind === 'move' ? entry.name : savedName,
          parentId: kind === 'move' ? destination?.parentId : entry.parentId,
          version: entry.version,
        })
      else if (kind === 'delete' && entry)
        await invoke('library.entries.delete', {
          libraryId: entry.libraryId,
          entryId: entry.id,
          version: entry.version,
        })
      else if (kind === 'deleteLibrary' && location)
        await invoke('library.delete', { libraryId: location.library.id, version: location.library.version })
      else throw new ProductInternalError('Missing library selection', 'PRODUCT_INVALID_REQUEST')
      signal.throwIfAborted()
      onCommitted(committedLocation)
    } catch (failure) {
      if (!signal.aborted) {
        setError(failure); setErrorFallback('saveFailed')
        if (productFailure(failure).code === 'LIBRARY_CONFLICT') setConflict(true)
      }
    } finally {
      writing.current = false
      if (!signal.aborted) setOperation(undefined)
    }
  }, [canSave, conflict, destination, discarding, entry, kind, location, name, onCommitted, request])
  const reread = useCallback(async () => {
    const signal = lifetime.current.signal
    const libraryId = entry?.libraryId ?? location?.library.id
    if (!libraryId || !conflict || writing.current || discarding) return
    writing.current = true; setOperation('reread'); setCloseBlocked(false)
    try {
      const library = await readLibrary(request, libraryId, signal)
      signal.throwIfAborted()
      if (!library.canManage || (!entry && library.role !== 'OWNER'))
        throw new ProductError('LIBRARY_MANAGEMENT_FORBIDDEN', 'Library management unavailable', false)
      const latest = entry ? await readLibraryEntry(request, libraryId, entry.id, signal) : undefined
      signal.throwIfAborted()
      captureRootResult(); setCheckedEntry(latest); setCheckedLibrary(library); setConflict(false); setError(undefined)
    } catch (failure) {
      if (!signal.aborted) { setError(failure); setErrorFallback('libraryLoadFailed') }
    } finally {
      writing.current = false
      if (!signal.aborted) setOperation(undefined)
    }
  }, [captureRootResult, conflict, discarding, entry, location, request])
  const changeLocation = useCallback((value: LibraryLocation | undefined) => {
    setDestination(value)
  }, [])
  const retryRoot = useCallback(() => {
    if (rootRead.current) return
    rootRead.current = true
    setRootRevision(value => value + 1)
  }, [])
  const reloadEntry = useCallback(() => { void reread() }, [reread])
  const submitMutation = useCallback(() => {
    void save()
  }, [save])
  return (
    <Modal
      open
      title={title}
      closeLabel={t('close')}
      onClose={close}
      className={`${css.detailModal} ${css.libraryModal} ${kind === 'move' ? css.libraryPicker : css.libraryDialog}`}
      contentClassName={css.detailModalContent as string}
      footer={
        <div className={css.libraryMutationFooter}>
          <div ref={rootFeedback} className={css.libraryMutationFeedback}>
            <div className={css.feedbackResult}>
              <span aria-hidden="true">{t('saveFailed')}</span>
              {(error !== undefined || rootError !== undefined) && <p role="alert" tabIndex={0} className={css.catalogError}>
                {productErrorMessage(error ?? rootError, t, error !== undefined ? errorFallback : 'libraryLoadFailed')}
              </p>}
            </div>
            {closeBlocked && pending && <div role="region" aria-label={t('libraryWait')} tabIndex={0} className={css.libraryWaitStatus}>
              <p role="status">{t('libraryWait')}</p>
            </div>}
            {rootError !== undefined && <Button variant="outline" size="sm" aria-disabled={rootPending} aria-busy={rootPending} onClick={retryRoot}>{t('retry')}</Button>}
            {conflict && <Button variant="outline" size="sm" aria-disabled={pending} aria-busy={operation === 'reread'}
              onClick={reloadEntry}>{t('libraryReread')}</Button>}
          </div>
          <div className={css.detailActions}>
            <Button variant="outline" aria-disabled={pending} onClick={close}>
              {t('cancel')}
            </Button>
            <Button
              ref={saveButton}
              variant="primary"
              aria-disabled={pending || conflict || !canSave}
              aria-busy={operation === 'save'}
              onClick={submitMutation}
            >
              {t(deleted ? 'deleteResource' : 'saveResource')}
            </Button>
          </div>
        </div>
      }
    >
      <div>
        {deleted && (
          <p>
            {t(kind === 'deleteLibrary' ? 'libraryDeleteLibraryConfirm' : 'libraryDeleteConfirm').replace(
              '{name}',
              entry?.name ?? location?.library.name ?? '',
            )}
          </p>
        )}
        {kind === 'move' && (
          <LibraryDirectoryPicker
            t={t}
            navigationLocked={pending}
            {...(location ? { rootLibrary: location.library } : {})}
            onLocation={changeLocation}
            renderFactorySlot={renderFactorySlot}
          />
        )}
        {!deleted && kind !== 'move' && (
          <>
            <label className={css.libraryField}>
              {t('libraryName')}
              <input
                ref={nameInput}
                data-modal-autofocus
                value={name}
                maxLength={180}
                onChange={(event) => {
                  setName(event.target.value)
                }}
                readOnly={pending}
              />
            </label>
            {kind === 'createLibrary' && <p>{t('libraryTeamPrivate')}</p>}
          </>
        )}
      </div>
      {discarding && <LibraryConfirm danger closeLabel={t('close')} title={t('libraryDiscardConfirm')}
        cancelLabel={t('libraryKeepEditing')} confirmLabel={t('libraryDiscard')} close={keepEditing} confirm={onClose} />}
    </Modal>
  )
}
