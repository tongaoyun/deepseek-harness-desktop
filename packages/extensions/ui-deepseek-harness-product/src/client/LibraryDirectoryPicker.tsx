/** Directory navigation and destination selection for library mutations. */
import { type ChangeEvent, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  Button,
  Input,
  IconDatabaseOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import {
  type Library,
  type LibraryEntry,
} from '@deepseek-harness/product/library'
import css from '../DeepSeekHarnessProduct.module.css'
import { type LibraryText, type LibraryLocation, listLibraries, listLibraryEntries, readLibrary, readLibraryTrail, useLibraryRead, useLibraryRequests } from './library-data.ts'
import { useResultFocus } from './useResultFocus.ts'
import { productErrorMessage } from './product-errors.ts'
import { LibraryLoading } from './LibraryLoading.tsx'
import { LibraryItemButton } from './LibraryItemButton.tsx'
import { LibraryMutation } from './LibraryMutation.tsx'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
const TREE_OPTIONS = { fallback: null }
/** Confirmed rows remain mounted while a request refreshes them.
 * @param props Destination navigation and native file tree factory.
 * @returns Paginated libraries and folders.
 */
export function LibraryDirectoryPicker({
  t,
  renderFactorySlot,
  onLocation,
  rootLibrary,
  navigationLocked = false,
}: PropsRenderFactories & {
  readonly t: LibraryText
  readonly rootLibrary?: Library
  /** Keep the selected destination and its controls mounted during a parent-owned write. */
  readonly navigationLocked?: boolean
  readonly onLocation?: (location: LibraryLocation | undefined) => void
}): ReactNode {
  const request = useLibraryRequests()
  const [libraries, setLibraries] = useState<readonly Library[]>()
  const [libraryPage, setLibraryPage] = useState(1)
  const [libraryPages, setLibraryPages] = useState(0)
  const [location, setLocation] = useState<LibraryLocation | undefined>(() =>
    rootLibrary ? { library: rootLibrary, parentId: null } : undefined,
  )
  const [personalReady, setPersonalReady] = useState(rootLibrary !== undefined)
  const [trail, setTrail] = useState<readonly LibraryEntry[]>([])
  const [entries, setEntries] = useState<readonly LibraryEntry[]>()
  const [page, setPage] = useState(1)
  const [pages, setPages] = useState(0)
  const [libraryQuery, setLibraryQuery] = useState('')
  const [entryQuery, setEntryQuery] = useState('')
  const query = location === undefined ? libraryQuery : entryQuery
  const [revision, setRevision] = useState(0)
  const [pending, setPending] = useState(true)
  const pageRead = useLibraryRead()
  const [error, setError] = useState<{ readonly failure: unknown; readonly folder?: LibraryEntry }>()
  const errorRevision = useRef(0)
  const pageCorrection = useRef<{ key: string; feedbackRevision: number }>(undefined)
  const reportError = useCallback((failure?: unknown, folder?: LibraryEntry) => {
    errorRevision.current++
    setError(failure === undefined ? undefined : { failure, ...(folder ? { folder } : {}) })
  }, [])
  const [creatingFolder, setCreatingFolder] = useState(false)
  const root = useRef<HTMLElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const capture = useResultFocus(root, () => search.current?.focus({ preventScroll: true }))
  const modalArea = useRef<HTMLElement | null>(null)
  const captureModalClose = useResultFocus(modalArea, search)
  const preserveModalCloseFocus = useCallback(() => {
    modalArea.current = root.current?.ownerDocument.body ?? null
    captureModalClose()
  }, [captureModalClose])
  const operation = useRef<AbortController>(undefined)
  const [openingId, setOpeningId] = useState<string>()
  const operationPending = openingId !== undefined
  useEffect(
    () => {
      if (navigationLocked) setOpeningId(undefined)
      return () => {
        operation.current?.abort()
        operation.current = undefined
      }
    },
    [navigationLocked],
  )
  const refresh = useCallback(() => {
    if (navigationLocked || operation.current || pageRead.pending) return
    setRevision(value => value + 1)
  }, [navigationLocked, pageRead])
  useEffect(() => {
    onLocation?.(location)
  }, [location, onLocation])
  useEffect(() => {
    if (operation.current) {
      operation.current.abort()
      operation.current = undefined
    }
    setOpeningId(undefined)
    const controller = pageRead.begin()
    let correctingPage = false
    const readKey = (nextLibraryPage = libraryPage, nextPage = page) =>
      JSON.stringify([location?.library.id, location?.parentId, nextLibraryPage, nextPage, query, revision])
    const feedbackRevision = pageCorrection.current?.key === readKey() ? pageCorrection.current.feedbackRevision : errorRevision.current
    pageCorrection.current = undefined
    setPending(true)
    const read =
      !personalReady
        ? readLibrary(request, undefined, controller.signal).then((library) => {
          controller.signal.throwIfAborted()
          capture()
          correctingPage = true
          setLocation({ library, parentId: null })
          setPersonalReady(true)
        })
        : location === undefined
          ? listLibraries(request, libraryPage, query, controller.signal).then((result) => {
            controller.signal.throwIfAborted()
            if (libraryPage > Math.max(1, result.totalPages)) {
              correctingPage = true
              const nextPage = Math.max(1, result.totalPages)
              pageCorrection.current = { key: readKey(nextPage), feedbackRevision }
              setLibraryPage(nextPage)
              return
            }
            capture()
            setLibraries(result.data)
            setLibraryPages(result.totalPages)
          })
          : Promise.all([
            readLibrary(request, location.library.id, controller.signal).then((library) => {
              controller.signal.throwIfAborted()
              capture()
              setLocation(current => (current?.library.id === library.id ? { ...current, library } : current))
            }),
            listLibraryEntries(request,
              { libraryId: location.library.id, parentId: location.parentId, page, size: 20, query, view: 'folders' },
              controller.signal,
            ),
          ]).then(([, result]) => {
            controller.signal.throwIfAborted()
            if (page > Math.max(1, result.totalPages)) {
              correctingPage = true
              const nextPage = Math.max(1, result.totalPages)
              pageCorrection.current = { key: readKey(libraryPage, nextPage), feedbackRevision }
              setPage(nextPage)
              return
            }
            capture()
            setEntries(result.data)
            setPages(result.totalPages)
          })
    void read
      .then(() => {
        if (!controller.signal.aborted && !correctingPage && errorRevision.current === feedbackRevision) {
          capture()
          reportError()
        }
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted || errorRevision.current !== feedbackRevision) return
        capture()
        reportError(failure)
      })
      .finally(() => {
        pageRead.finish(controller)
        if (!controller.signal.aborted && !correctingPage) setPending(false)
      })
    return () => {
      controller.abort()
      pageRead.finish(controller)
    }
  }, [request, pageRead, personalReady, location?.library.id, location?.parentId, libraryPage, page, query,
    revision, capture, reportError])
  const navigate = useCallback((next: LibraryLocation | undefined, breadcrumbs: readonly LibraryEntry[] = []) => {
    if (navigationLocked || operation.current) return
    const target = next ?? (rootLibrary ? {
      library: location?.library.id === rootLibrary.id ? location.library : rootLibrary, parentId: null,
    } : undefined)
    const sameDirectory = target?.library.id === location?.library.id && target?.parentId === location?.parentId
    if (sameDirectory && page === 1 && entryQuery === '') return
    capture()
    const parentName = breadcrumbs.at(-1)?.name
    setLocation(target && { ...target, ...(parentName ? { parentName } : {}) })
    setTrail(breadcrumbs)
    if (!sameDirectory) { setEntries(undefined); reportError() }
    setPage(1)
    setEntryQuery('')
  }, [capture, entryQuery, location, navigationLocked, page, reportError, rootLibrary])
  const openFolder = useCallback(async (entry: LibraryEntry) => {
    if (navigationLocked || operation.current || !location) return
    if (entry.parentId === location.parentId) {
      navigate({ library: location.library, parentId: entry.id }, [...trail, entry])
      return
    }
    const controller = new AbortController()
    operation.current = controller
    setOpeningId(entry.id)
    try {
      const ancestors = await readLibraryTrail(request, entry, controller.signal)
      controller.signal.throwIfAborted()
      operation.current = undefined
      navigate({ library: location.library, parentId: entry.id }, ancestors)
    } catch (failure) {
      if (!controller.signal.aborted) {
        capture()
        reportError(failure, entry)
      }
    } finally {
      if (operation.current === controller) operation.current = undefined
      if (!controller.signal.aborted) setOpeningId(undefined)
    }
  }, [capture, location, navigate, navigationLocked, reportError, request, trail])
  const committed = useCallback(() => {
    preserveModalCloseFocus()
    setCreatingFolder(false)
    setRevision(value => value + 1)
  }, [preserveModalCloseFocus])
  const visibleEntries = entries?.filter(entry => entry.kind === 'FOLDER')
  const folderRows = visibleEntries?.map(folder => ({ path: folder.id, name: folder.name, meta: { kind: 'directory' as const }, folder }))
  const displayed = location === undefined ? libraries : visibleEntries
  const showLibraries = useCallback(() => {
    navigate(undefined)
  }, [navigate])
  const openRoot = useCallback(() => {
    if (location) navigate({ library: location.library, parentId: null })
  }, [location, navigate])
  const openLibrary = useCallback((library: Library) => { navigate({ library, parentId: null }) }, [navigate])
  const openAncestor = useCallback((index: number) => {
    const folder = trail[index]
    if (location && folder) navigate({ library: location.library, parentId: folder.id }, trail.slice(0, index + 1))
  }, [location, navigate, trail])
  const changeQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    if (navigationLocked) return
    if (location === undefined) {
      setLibraryQuery(event.target.value)
      setLibraryPage(1)
    } else {
      setEntryQuery(event.target.value)
      setPage(1)
    }
  }, [location, navigationLocked])
  const createFolder = useCallback(() => { if (!navigationLocked && !operation.current) setCreatingFolder(true) }, [navigationLocked])
  const retryRead = useCallback(() => {
    if (pending || navigationLocked || operation.current) return
    if (error?.folder) void openFolder(error.folder)
    else refresh()
  }, [error, navigationLocked, openFolder, pending, refresh])
  const previousPage = useCallback(() => {
    if (navigationLocked || pending || (location ? page : libraryPage) <= 1) return
    if (location) setPage(value => Math.max(1, value - 1))
    else setLibraryPage(value => Math.max(1, value - 1))
  }, [libraryPage, location, navigationLocked, page, pending])
  const nextPage = useCallback(() => {
    if (navigationLocked || pending) return
    if (location && page < pages) setPage(value => value + 1)
    else if (!location && libraryPage < libraryPages) setLibraryPage(value => value + 1)
  }, [libraryPage, libraryPages, location, navigationLocked, page, pages, pending])
  const closeFolder = useCallback(() => { preserveModalCloseFocus(); setCreatingFolder(false) }, [preserveModalCloseFocus])
  return (
    <section ref={root} tabIndex={-1} className={css.libraryBrowser} aria-label={t('library')}>
      <div className={css.libraryToolbar}>
        <div className={css.libraryBreadcrumbs}>
          <Button
            variant="ghost"
            size="sm"
            aria-disabled={navigationLocked || operationPending}
            onClick={showLibraries}
          >
            {t('library')}
          </Button>
          {location && (
            <>
              <span aria-hidden="true">/</span>
              <Button
                variant="ghost"
                size="sm"
                aria-disabled={navigationLocked || operationPending}
                onClick={openRoot}
              >
                {location.library.name}
              </Button>
            </>
          )}
          {trail.map((folder, index) => (
            <span key={folder.id}>
              <span aria-hidden="true"> / </span>
              <LibraryItemButton
                variant="ghost"
                size="sm"
                aria-disabled={navigationLocked || operationPending}
                item={index} onActivate={openAncestor}
              >
                {folder.name}
              </LibraryItemButton>
            </span>
          ))}
        </div>
      </div>
      <div className={css.libraryToolbar}>
        <Input
          ref={search}
          className={css.librarySearch as string}
          type="search"
          maxLength={180}
          value={query}
          readOnly={navigationLocked}
          aria-label={t('librarySearch')}
          placeholder={t('librarySearch')}
          onChange={changeQuery}
        />
        {location?.library.canManage && <Button variant="outline" size="sm" aria-disabled={navigationLocked || operationPending}
          onClick={createFolder}>{t('libraryNewFolder')}</Button>}
      </div>
      <div className={css.libraryFeedback}>
        {error !== undefined && <>
          <div className={css.feedbackResult}>
            <span aria-hidden="true">{t('libraryLoadFailed')}</span>
            <div role="region" aria-label={t('libraryLoadFailed')} tabIndex={0} className={css.catalogError}>
              <p role="alert">{productErrorMessage(error.failure, t, 'libraryLoadFailed')}</p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            aria-disabled={pending || navigationLocked || operationPending}
            aria-busy={pending || operationPending}
            onClick={retryRead}
          >
            {t('retry')}
          </Button>
        </>}
      </div>
      <div className={css.libraryRows} aria-busy={pending}>
        {displayed === undefined && error === undefined && <LibraryLoading label={t('loading')} />}
        {location === undefined
          ? libraries?.map(library => (
            <article key={library.id} className={css.libraryRow}>
              <IconDatabaseOutlineRegular size={22} />
              <LibraryItemButton
                variant="ghost"
                className={css.libraryRowTitle}
                aria-disabled={navigationLocked || operationPending}
                item={library} onActivate={openLibrary}
              >
                <strong>{library.name}</strong>
              </LibraryItemButton>
              <span>
                {t(
                  library.scope === 'PERSONAL'
                    ? 'scopePersonal'
                    : 'libraryShared',
                )}
              </span>
            </article>
          ))
          : folderRows?.length ? renderFactorySlot('sidebar.files.tree', {
            root: '', entries: folderRows, expanded: [],
            onToggle: (entry) => {
              const row = folderRows.find(folder => folder.path === entry.path)
              if (row) void openFolder(row.folder)
            },
            onOpen: () => {},
            rowTriggerProps: entry => ({ tabIndex: 0, 'aria-disabled': navigationLocked || operationPending, 'aria-busy': openingId === entry.path }),
          }, TREE_OPTIONS) : null}
        {displayed?.length === 0 && <p className={css.libraryDirectoryEmpty}>{t(
          location === undefined ? 'libraryDirectoryEmpty' : 'libraryFoldersEmpty',
        )}</p>}
      </div>
      <div className={css.libraryPagination} hidden={(location ? page : libraryPage) <= 1 && (location ? pages : libraryPages) <= 1}>
        <Button
          variant="outline"
          size="sm"
          aria-disabled={(location ? page : libraryPage) <= 1 || pending || navigationLocked}
          onClick={previousPage}
        >
          {t('libraryPrevious')}
        </Button>
        <span>
          {location ? page : libraryPage} / {Math.max(1, location ? pages : libraryPages)}
        </span>
        <Button
          variant="outline"
          size="sm"
          aria-disabled={(location ? page >= pages : libraryPage >= libraryPages) || pending || navigationLocked}
          onClick={nextPage}
        >
          {t('libraryNext')}
        </Button>
      </div>
      {creatingFolder && location && <LibraryMutation kind="folder" location={location} t={t} renderFactorySlot={renderFactorySlot}
        onClose={closeFolder} onCommitted={committed} />}
    </section>
  )
}
