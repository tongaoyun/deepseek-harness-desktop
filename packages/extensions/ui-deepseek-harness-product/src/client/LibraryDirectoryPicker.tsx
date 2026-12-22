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
import { type LibraryText, type LibraryLocation, listLibraries, listLibraryEntries, readLibrary, useLibraryRequests } from './library-data.ts'
import { useLibraryFolderOpening, useLibraryListing } from './useLibraryListing.ts'
import { useResultFocus } from './useResultFocus.ts'
import { useSearchText } from './useSearchText.ts'
import { productErrorMessage } from './product-errors.ts'
import { LibraryLoading } from './LibraryLoading.tsx'
import { LibraryPagination } from './LibraryPagination.tsx'
import { LibraryItemButton } from './LibraryItemButton.tsx'
import { LibraryMutation } from './LibraryMutation.tsx'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
type Listing = { readonly totalPages: number }
  & ({ readonly libraries: readonly Library[] } | { readonly entries: readonly LibraryEntry[] })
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
  useEffect(() => {
    onLocation?.(location)
  }, [location, onLocation])
  const { applied: appliedQuery, change: changeSearch, compositionProps } = useSearchText({
    query, scope: JSON.stringify([location?.library.id, location?.parentId]),
    onQuery: location === undefined ? setLibraryQuery : setEntryQuery,
    onSettle: () => { if (location === undefined) setLibraryPage(1); else setPage(1) } })
  const { pending, failure, leave, report, reload, retry } = useLibraryListing<Listing>({
    identity: JSON.stringify([personalReady, location?.library.id, location?.parentId, appliedQuery]),
    page: location === undefined ? libraryPage : page,
    onPage: location === undefined ? setLibraryPage : setPage,
    capture,
    read: async (signal) => {
      if (!personalReady) {
        const library = await readLibrary(request, undefined, signal)
        signal.throwIfAborted()
        capture()
        setLocation({ library, parentId: null })
        setPersonalReady(true)
        return undefined
      }
      if (location === undefined) {
        const result = await listLibraries(request, libraryPage, appliedQuery, signal)
        return { totalPages: result.totalPages, libraries: result.data }
      }
      const [, result] = await Promise.all([
        readLibrary(request, location.library.id, signal).then((library) => {
          signal.throwIfAborted()
          capture()
          setLocation(current => (current?.library.id === library.id ? { ...current, library } : current))
        }),
        listLibraryEntries(request,
          { libraryId: location.library.id, parentId: location.parentId, page, size: 20, query: appliedQuery, view: 'folders' }, signal),
      ])
      return { totalPages: result.totalPages, entries: result.data }
    },
    accept: (result) => {
      if ('libraries' in result) {
        setLibraries(result.libraries)
        setLibraryPages(result.totalPages)
      } else {
        setEntries(result.entries)
        setPages(result.totalPages)
      }
    },
  })
  const navigate = useCallback((next: LibraryLocation | undefined, breadcrumbs: readonly LibraryEntry[] = []) => {
    const currentRoot = location?.library.id === rootLibrary?.id ? location?.library : rootLibrary
    const target = next ?? (currentRoot && rootLibrary ? { library: currentRoot, parentId: null } : undefined)
    const sameDirectory = target?.library.id === location?.library.id && target?.parentId === location?.parentId
    if (sameDirectory && page === 1 && entryQuery === '') return
    capture()
    const parentName = breadcrumbs.at(-1)?.name
    setLocation(target && { ...target, ...(parentName ? { parentName } : {}) })
    setTrail(breadcrumbs)
    if (!sameDirectory) { setEntries(undefined); leave() }
    setPage(1)
    setEntryQuery('')
  }, [capture, entryQuery, leave, location, page, rootLibrary])
  const { openingId, open, cancel: cancelOpening } = useLibraryFolderOpening({
    request, locked: navigationLocked, onOpen: navigate, onFailure: report,
  })
  const locked = navigationLocked || openingId !== undefined
  const openFolder = useCallback((entry: LibraryEntry) => {
    if (location) void open(entry, location, trail)
  }, [location, open, trail])
  const committed = useCallback(() => {
    preserveModalCloseFocus()
    setCreatingFolder(false)
    reload()
  }, [preserveModalCloseFocus, reload])
  const visibleEntries = entries?.filter(entry => entry.kind === 'FOLDER')
  const folderRows = visibleEntries?.map(folder => ({ path: folder.id, name: folder.name, meta: { kind: 'directory' as const }, folder }))
  const displayed = location === undefined ? libraries : visibleEntries
  const showLibraries = useCallback(() => {
    if (!locked) navigate(undefined)
  }, [locked, navigate])
  const openRoot = useCallback(() => {
    if (!locked && location) navigate({ library: location.library, parentId: null })
  }, [location, locked, navigate])
  const openLibrary = useCallback((library: Library) => {
    if (!locked) navigate({ library, parentId: null })
  }, [locked, navigate])
  const openAncestor = useCallback((index: number) => {
    const folder = trail[index]
    if (!locked && location && folder) navigate({ library: location.library, parentId: folder.id }, trail.slice(0, index + 1))
  }, [location, locked, navigate, trail])
  const changeQuery = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    if (navigationLocked) return
    cancelOpening()
    changeSearch(event.target.value)
  }, [cancelOpening, changeSearch, navigationLocked])
  const createFolder = useCallback(() => { if (!locked) setCreatingFolder(true) }, [locked])
  const retryRead = useCallback(() => {
    if (pending || locked) return
    if (failure?.folder) openFolder(failure.folder)
    else retry()
  }, [failure, locked, openFolder, pending, retry])
  const closeFolder = useCallback(() => { preserveModalCloseFocus(); setCreatingFolder(false) }, [preserveModalCloseFocus])
  return (
    <section ref={root} tabIndex={-1} className={css.libraryBrowser} aria-label={t('library')}>
      <div className={css.libraryToolbar}>
        <div className={css.libraryBreadcrumbs}>
          <Button
            variant="ghost"
            size="sm"
            aria-disabled={locked}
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
                aria-disabled={locked}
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
                aria-disabled={locked}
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
          {...compositionProps}
        />
        {location?.library.canManage && <Button variant="outline" size="sm" aria-disabled={locked}
          onClick={createFolder}>{t('libraryNewFolder')}</Button>}
      </div>
      <div className={css.libraryFeedback}>
        {failure !== undefined && <>
          <div className={css.feedbackResult}>
            <span aria-hidden="true">{t('libraryLoadFailed')}</span>
            <div role="region" aria-label={t('libraryLoadFailed')} tabIndex={0} className={css.catalogError}>
              <p role="alert">{productErrorMessage(failure.error, t, 'libraryLoadFailed')}</p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            aria-disabled={pending || locked}
            aria-busy={pending || openingId !== undefined}
            onClick={retryRead}
          >
            {t('retry')}
          </Button>
        </>}
      </div>
      <div className={css.libraryRows} aria-busy={pending}>
        {displayed === undefined && failure === undefined && <LibraryLoading label={t('loading')} />}
        {location === undefined && libraries?.map(library => (
          <article key={library.id} className={css.libraryRow}>
            <IconDatabaseOutlineRegular size={22} />
            <LibraryItemButton
              variant="ghost"
              className={css.libraryRowTitle}
              aria-disabled={locked}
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
        ))}
        {location !== undefined && !!folderRows?.length && renderFactorySlot('sidebar.files.tree', {
          root: '', entries: folderRows, expanded: [],
          onToggle: (entry) => {
            const row = folderRows.find(folder => folder.path === entry.path)
            if (row) openFolder(row.folder)
          },
          onOpen: () => {},
          rowTriggerProps: entry => ({ tabIndex: 0, 'aria-disabled': locked, 'aria-busy': openingId === entry.path }),
        }, TREE_OPTIONS)}
        {displayed?.length === 0 && <p className={css.libraryDirectoryEmpty}>{t(
          location === undefined ? 'libraryDirectoryEmpty' : 'libraryFoldersEmpty',
        )}</p>}
      </div>
      <LibraryPagination t={t} page={location ? page : libraryPage} pages={location ? pages : libraryPages}
        locked={pending || locked} variant="outline" onChange={location ? setPage : setLibraryPage} />
      {creatingFolder && location && <LibraryMutation kind="folder" location={location} t={t} renderFactorySlot={renderFactorySlot}
        onClose={closeFolder} onCommitted={committed} />}
    </section>
  )
}
