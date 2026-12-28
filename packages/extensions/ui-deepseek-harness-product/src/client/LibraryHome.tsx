/** File-first product navigation, backed by employee-authorized server pagination. */
import { type ChangeEvent, Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button, IconSearchOutlineRegular, Input, focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Library, LibraryEntry } from '@deepseek-harness/product/library'
import { ProductInternalError, ProductError } from '@deepseek-harness/product/errors'
import type { LibraryText, LibraryLocation } from './library-data.ts'
import { LibraryMutation } from './LibraryMutation.tsx'
import { LibraryPreview } from './LibraryPreview.tsx'
import { LibraryDestination } from './LibraryDestination.tsx'
import { LibraryPagination } from './LibraryPagination.tsx'
import { LibraryItemButton } from './LibraryItemButton.tsx'
import { LibraryFileList, type LibraryItem } from './LibraryFileList.tsx'
import { LibraryMembers } from './LibraryMembers.tsx'
import { LibraryTrash } from './LibraryTrash.tsx'
import { LibrarySidebar } from './LibrarySidebar.tsx'
import type { LibraryMemory } from './library-memory.ts'
import { LibraryPageHeader } from './LibraryPageHeader.tsx'
import { LibraryBatch, type LibraryBatchKind } from './LibraryBatch.tsx'
import { DEFAULT_LIBRARY_FILTER, LibraryListToolbar, type LibraryListFilter } from './LibraryListToolbar.tsx'
import { LibraryEmpty } from './LibraryEmpty.tsx'
import { LibraryLoading } from './LibraryLoading.tsx'
import { useNativeFileDrop } from './useNativeFileDrop.ts'
import { useLibraryDrag } from './useLibraryDrag.ts'
import { productErrorMessage, type ProductFailureReport } from './product-errors.ts'
import { listLibraryEntries, listRecentFiles, readLibrary, readLibraryEntry, readLibraryTrail, useLibraryRequests } from './library-data.ts'
import { useLibraryListing } from './useLibraryListing.ts'
import { useResultFocus } from './useResultFocus.ts'
import { useSearchText } from './useSearchText.ts'
import css from '../DeepSeekHarnessProduct.module.css'
/** Native navigation actions supplied at the slot boundary. */
export interface LibraryNavigation {
  readonly startLibraryCreation?: () => void
  readonly openLibrarySource?: (sessionId: string) => void
}
type View = 'recent' | 'mine'
type Edit = { readonly kind: 'rename' | 'move' | 'delete'; readonly file: LibraryItem; readonly location?: LibraryLocation }
type Directory = { readonly location: LibraryLocation; readonly trail?: readonly LibraryEntry[] }
type Result = { readonly data: readonly LibraryItem[]; readonly totalPages: number; readonly directory?: Directory }
const isDefaultFilter = (filter: LibraryListFilter) =>
  filter.category === DEFAULT_LIBRARY_FILTER.category && filter.sort === DEFAULT_LIBRARY_FILTER.sort

/** Keep rows, search and dialogs mounted while refreshing confirmed data.
 * @param props Native previews and conversation navigation.
 * @returns File navigation, authorized directories and native file actions.
 */
export function LibraryHome({
  t, renderFactorySlot, startLibraryCreation, openLibrarySource, memory,
}: PropsRenderFactories & LibraryNavigation & {
  readonly t: LibraryText
  readonly memory?: LibraryMemory
}): ReactNode {
  const request = useLibraryRequests()
  const [view, setView] = useState<View>('recent')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [filter, setFilter] = useState(DEFAULT_LIBRARY_FILTER)
  const [result, setResult] = useState<Result | undefined>(memory?.recent)
  const directoryPages = useRef(new Map<string, { readonly revision: number; readonly result: Result }>())
  const confirmedLibraries = useRef(new Map<string, Library>())
  const [confirmedLibrary, setConfirmedLibrary] = useState<Library>()
  const [directory, setDirectory] = useState<Directory>()
  const personalRoot = useRef<Library>(undefined)
  const confirmedTrail = useRef<{
    readonly libraryId: string
    readonly parentId: string | null
    readonly revision: number
    readonly trail: readonly LibraryEntry[]
  }>(undefined)
  const [writeError, setWriteError] = useState<ProductFailureReport>()
  const [busyId, setBusyId] = useState<string>()
  const [preview, setPreview] = useState<LibraryItem>()
  const [editor, setEditor] = useState<Edit>()
  const [teamEditor, setTeamEditor] = useState<{ kind: 'createLibrary' | 'editLibrary' | 'deleteLibrary'; library?: Library }>()
  const [membersLibrary, setMembersLibrary] = useState<Library>()
  const [trashLibrary, setTrashLibrary] = useState<Library>()
  const [creating, setCreating] = useState<{ readonly kind: 'upload' | 'folder'; readonly location?: LibraryLocation; readonly paths?: readonly string[] }>()
  const writing = useRef(false)
  const activeOpen = useRef<AbortController>(undefined)
  const root = useRef<HTMLElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const uploadButton = useRef<HTMLButtonElement>(null)
  const body = useRef<HTMLElement | null>(null)
  const capture = useResultFocus(root, search)
  const dialogOrigin = useRef<HTMLButtonElement | null>(null)
  const rememberOrigin = useCallback(() => {
    const active = root.current?.ownerDocument.activeElement
    dialogOrigin.current = active instanceof HTMLButtonElement ? active : null
  }, [])
  const captureCancel = useResultFocus(body, () => {
    const origin = dialogOrigin.current
    const target = origin?.isConnected && !origin.matches(':disabled') ? origin : search.current
    if (target) focusWithoutRing(target, { preventScroll: true })
  })
  const captureClose = useResultFocus(body, search)
  const prepareCancel = useCallback(() => {
    body.current = root.current?.ownerDocument.body ?? null
    captureCancel()
  }, [captureCancel])
  const prepareClose = useCallback(() => {
    body.current = root.current?.ownerDocument.body ?? null
    captureClose()
  }, [captureClose])
  const directoryId = directory?.location.library.id
  const directoryParentId = directory?.location.parentId
  const { applied: appliedQuery, change: changeSearch, compositionProps } = useSearchText({
    query, onQuery: setQuery, onSettle: () => { setPage(1) },
  })
  const identity = JSON.stringify([view, directoryId, directoryParentId, appliedQuery, view === 'recent' ? filter : null])
  const { pending, failure, revision, cancel, leave, reload, retry } = useLibraryListing<Result>({
    identity, page, onPage: setPage, capture,
    read: async (signal, revision) => {
      activeOpen.current?.abort()
      if (view !== 'mine') {
        const baseline = new Map(confirmedLibraries.current)
        const recent = await listRecentFiles(request, page, appliedQuery, signal, filter)
        return { ...recent, data: recent.data.map((file) => {
          const library = confirmedLibraries.current.get(file.entry.libraryId)
          return library && library !== baseline.get(file.entry.libraryId)
            ? { ...file, libraryName: library.name, canManage: library.canManage } : file
        }) }
      }
      const libraryId = directoryId ?? personalRoot.current?.id
      const baseline = libraryId ? confirmedLibraries.current.get(libraryId) : undefined
      const received = await readLibrary(request, libraryId, signal)
      signal.throwIfAborted()
      const confirmed = confirmedLibraries.current.get(received.id)
      // Versions remain monotonic; at the same version retain access confirmed during this request.
      const library = confirmed && (confirmed.version > received.version
        || confirmed.version === received.version && confirmed !== baseline) ? confirmed : received
      confirmedLibraries.current.set(library.id, library)
      if (directoryId === undefined || personalRoot.current?.id === library.id) personalRoot.current = library
      const withLibrary = (current: Result): Result => current.directory?.location.library.id === library.id
        ? { ...current, directory: { ...current.directory, location: { ...current.directory.location, library } },
          data: current.data.map(item => ({ ...item, libraryName: library.name, canManage: library.canManage })) }
        : current
      capture()
      setResult(current => current ? withLibrary(current) : current)
      setDirectory(current => current?.location.library.id === library.id
        ? { ...current, location: { ...current.location, library } } : current)
      for (const [key, cached] of directoryPages.current) {
        const updated = withLibrary(cached.result)
        if (updated !== cached.result) directoryPages.current.set(key, { ...cached, result: updated })
      }
      const parentId = directoryParentId ?? null
      const readTrail = async () => {
        if (parentId === null) return []
        const cached = confirmedTrail.current
        if (cached?.libraryId === library.id && cached.parentId === parentId && cached.revision === revision) return cached.trail
        const folder = await readLibraryEntry(request, library.id, parentId, signal)
        if (folder.kind !== 'FOLDER') throw new ProductInternalError('Invalid library folder ancestry', 'PRODUCT_INVALID_RESPONSE')
        const trail = await readLibraryTrail(request, folder, signal)
        signal.throwIfAborted()
        confirmedTrail.current = { libraryId: library.id, parentId, revision, trail }
        return trail
      }
      const [entries, trail] = await Promise.all([
        listLibraryEntries(request, { libraryId: library.id, parentId, query: appliedQuery, page }, signal),
        readTrail(),
      ])
      const latestLibrary = confirmedLibraries.current.get(library.id) ?? library
      const parentName = trail.at(-1)?.name
      return { totalPages: entries.totalPages,
        data: entries.data.map(entry => ({ entry, libraryName: latestLibrary.name,
          canManage: latestLibrary.canManage, lastAccessedAt: entry.updatedAt })),
        directory: { location: { library: latestLibrary, parentId, ...(parentName ? { parentName } : {}) }, trail } }
    },
    accept: (next, revision) => {
      if (next.directory && appliedQuery === '' && page === 1) {
        const { library, parentId } = next.directory.location
        directoryPages.current.set(`${library.id}/${parentId ?? ''}`, { revision, result: next })
      }
      if (memory && !next.directory && appliedQuery === '' && page === 1 && isDefaultFilter(filter)) memory.recent = next
      setResult(next)
    },
  })
  useEffect(() => () => { activeOpen.current?.abort() }, [])
  // A change may have removed remembered files; the next completed read replaces them.
  useEffect(() => { if (memory && revision > 0) delete memory.recent }, [memory, revision])
  const dragProps = useLibraryDrag({
    isBusy: () => writing.current || creating !== undefined || editor !== undefined,
    onStart: (file) => { writing.current = true; setBusyId(file.entry.id) },
    onSuccess: () => { capture(); setWriteError(undefined); reload() },
    onFailure: (failure) => { setWriteError({ failure, fallback: 'saveFailed' }) },
    onFinish: () => { writing.current = false; setBusyId(undefined) },
  })
  // The recent list reorders after a preview; folders did not change, so the tree keeps its rows.
  const [listOnlyReloads, setListOnlyReloads] = useState(0)
  const refresh = useCallback(() => { if (!writing.current) retry() }, [retry])
  const visibleDirectory = result?.directory ?? directory
  const teamConfirmed = useCallback((library: Library) => {
    const previous = confirmedLibraries.current.get(library.id)
    if (previous && previous.version > library.version) return previous
    confirmedLibraries.current.set(library.id, library)
    setConfirmedLibrary(library)
    if (personalRoot.current?.id === library.id) personalRoot.current = library
    capture()
    setDirectory(current => current?.location.library.id === library.id
      ? { ...current, location: { ...current.location, library } } : current)
    setResult((current) => {
      if (!current) return current
      return { ...current,
        data: current.data.map(file => file.entry.libraryId === library.id
          ? { ...file, libraryName: library.name, canManage: library.canManage } : file),
        ...(current.directory?.location.library.id === library.id ? { directory: {
          ...current.directory, location: { ...current.directory.location, library },
        } } : {}),
      }
    })
    for (const [key, cached] of directoryPages.current) {
      if (cached.result.directory?.location.library.id !== library.id) continue
      directoryPages.current.set(key, { ...cached, result: { ...cached.result,
        directory: { ...cached.result.directory, location: { ...cached.result.directory.location, library } },
        data: cached.result.data.map(file => ({ ...file, libraryName: library.name, canManage: library.canManage })),
      } })
    }
    return library
  }, [capture])
  /** Confirm that the library still allows moving before its folders are offered. */
  const openMove = useCallback(async (file: LibraryItem): Promise<LibraryLocation | undefined> => {
    writing.current = true
    setBusyId(file.entry.id)
    const controller = new AbortController()
    activeOpen.current = controller
    try {
      const received = await readLibrary(request, file.entry.libraryId, controller.signal)
      controller.signal.throwIfAborted()
      const library = teamConfirmed(received)
      if (!library.canManage) throw new ProductError('LIBRARY_MANAGEMENT_FORBIDDEN', 'Library management unavailable', false)
      setWriteError(undefined)
      return { library, parentId: file.entry.parentId }
    } catch (error) {
      if (!controller.signal.aborted) setWriteError({ failure: error, fallback: 'saveFailed' })
      return undefined
    }
    finally {
      if (activeOpen.current === controller) {
        activeOpen.current = undefined
        writing.current = false; setBusyId(undefined)
      }
    }
  }, [request, teamConfirmed])
  const edit = useCallback(async (file: LibraryItem, kind: Edit['kind']) => {
    if (writing.current) return
    rememberOrigin()
    if (kind !== 'move') { setEditor({ file, kind }); return }
    const location = await openMove(file)
    if (location) setEditor({ file, kind, location })
  }, [openMove, rememberOrigin])
  const allowNavigation = useCallback(() => {
    if (activeOpen.current) {
      activeOpen.current.abort(); activeOpen.current = undefined
      writing.current = false; setBusyId(undefined)
    }
    return !writing.current
  }, [])
  const navigate = useCallback((location: LibraryLocation, trail?: readonly LibraryEntry[]): boolean => {
    const current = directory?.location ?? result?.directory?.location
    const sameDirectory = view === 'mine' && current?.library.id === location.library.id && current.parentId === location.parentId
    if (sameDirectory && query === '' && page === 1) return false
    if (!allowNavigation()) return true
    capture()
    if (sameDirectory) cancel()
    else leave()
    confirmedTrail.current = trail ? { libraryId: location.library.id, parentId: location.parentId, revision, trail } : undefined
    setDirectory({ location, ...(trail ? { trail } : {}) })
    setView('mine'); setQuery(''); setPage(1)
    if (!sameDirectory) {
      const cached = directoryPages.current.get(`${location.library.id}/${location.parentId ?? ''}`)
      setResult(cached?.revision === revision ? cached.result : undefined)
    }
    return true
  }, [allowNavigation, cancel, capture, directory, leave, page, query, result, revision, view])
  const create = useCallback((kind: 'upload' | 'folder', target?: LibraryLocation | 'personal', paths?: readonly string[]) => {
    if (writing.current) return
    rememberOrigin()
    if (target !== 'personal') {
      const location = target ?? (view === 'mine' && visibleDirectory?.location.library.canManage
        ? visibleDirectory.location : undefined)
      setCreating({ kind, ...(location ? { location } : {}), ...(paths ? { paths } : {}) })
      return
    }
    const controller = new AbortController()
    activeOpen.current = controller
    writing.current = true; setBusyId('personal')
    void readLibrary(request, undefined, controller.signal).then((library) => {
      controller.signal.throwIfAborted()
      personalRoot.current = library
      setCreating({ kind, location: { library, parentId: null } })
      setWriteError(undefined)
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setWriteError({ failure, fallback: 'saveFailed' })
    }).finally(() => {
      if (activeOpen.current === controller) {
        activeOpen.current = undefined; writing.current = false; setBusyId(undefined)
      }
    })
  }, [rememberOrigin, request, view, visibleDirectory])
  const open = useCallback((file: LibraryItem) => {
    if (file.entry.kind === 'FILE') {
      if (allowNavigation()) setPreview(file)
      return
    }
    const current = result?.directory
    if (!current) return
    navigate({ library: current.location.library, parentId: file.entry.id, parentName: file.entry.name },
      file.entry.parentId === current.location.parentId ? [...(current.trail ?? []), file.entry] : undefined)
  }, [allowNavigation, navigate, result])
  const committed = useCallback((location?: LibraryLocation) => {
    prepareClose()
    cancel()
    setEditor(undefined)
    setCreating(undefined)
    const current = result?.directory ?? directory
    const removedFolder = editor?.file.entry
    const ancestorIndex = current?.trail?.findIndex(folder => folder.id === removedFolder?.id) ?? -1
    if ((editor?.kind === 'delete' || editor?.kind === 'move') && removedFolder?.kind === 'FOLDER'
      && current?.location.library.id === removedFolder.libraryId
      && (current.location.parentId === removedFolder.id || ancestorIndex >= 0)) {
      const trail = ancestorIndex >= 0 ? current.trail?.slice(0, ancestorIndex) ?? [] : []
      const parentId = ancestorIndex >= 0 ? removedFolder.parentId : null
      const parentName = trail.at(-1)?.name
      setDirectory({ location: { library: current.location.library, parentId, ...(parentName ? { parentName } : {}) }, trail })
      setResult(undefined); leave(); setQuery(''); setPage(1)
    }
    if (creating && location) {
      const current = result?.directory
      const sameDirectory = current?.location.library.id === location.library.id && current.location.parentId === location.parentId
      const trail = sameDirectory ? current.trail : undefined
      const filesBelongHere = result?.data.every(file =>
        file.entry.libraryId === location.library.id && file.entry.parentId === location.parentId)
      if (!sameDirectory && (current !== undefined || !filesBelongHere)) {
        setResult(undefined); leave()
      }
      setDirectory({ location, ...(trail ? { trail } : {}) })
      setView('mine'); setQuery(''); setPage(1)
    }
    reload()
  }, [cancel, creating, directory, editor, leave, prepareClose, reload, result])
  const teamChanged = useCallback((library: Library) => {
    teamConfirmed(library)
    reload()
  }, [reload, teamConfirmed])
  const teamCommitted = useCallback((location?: LibraryLocation) => {
    prepareClose(); cancel()
    if (teamEditor?.kind === 'deleteLibrary') {
      const deletedId = teamEditor.library?.id
      if (directory?.location.library.id === deletedId || result?.directory?.location.library.id === deletedId) {
        setDirectory(undefined); setResult(undefined); leave(); setView('mine'); setPage(1); setQuery('')
      }
    } else if (location) {
      if (teamEditor?.kind === 'createLibrary') navigate(location, [])
      else teamChanged(location.library)
    }
    setTeamEditor(undefined); reload()
  }, [cancel, directory, leave, navigate, prepareClose, reload, result, teamChanged, teamEditor])
  const currentFolder = visibleDirectory?.trail?.at(-1)
  const selectedLibrary = visibleDirectory?.location.library
  const libraryName = selectedLibrary && selectedLibrary.scope !== 'PERSONAL' ? selectedLibrary.name : t('libraryPersonal')
  const title = view === 'mine' ? visibleDirectory?.location.parentName ?? libraryName : t('libraryRecent')
  const canUploadHere = view !== 'mine' || selectedLibrary?.canManage !== false
  const { dragging, dropProps } = useNativeFileDrop({
    blocked: () => !canUploadHere || writing.current || creating !== undefined,
    onPaths: (paths) => { create('upload', undefined, paths) },
    onError: (failure) => { setWriteError({ failure, fallback: 'librarySelectionFailed' }) },
  })
  const createTeam = useCallback(() => { if (!writing.current) setTeamEditor({ kind: 'createLibrary' }) }, [])
  const showMembers = useCallback((library: Library) => { if (!writing.current) setMembersLibrary(library) }, [])
  const editTeam = useCallback((library: Library, kind: 'editLibrary' | 'deleteLibrary') => {
    if (!writing.current) setTeamEditor({ kind, library })
  }, [])
  const editFile = useCallback((file: LibraryItem, kind: Edit['kind']) => { void edit(file, kind) }, [edit])
  const uploadFiles = useCallback((target: LibraryLocation | 'personal' | undefined) => { create('upload', target) }, [create])
  const createFolder = useCallback((target: LibraryLocation | 'personal' | undefined) => { create('folder', target) }, [create])
  const changeView = useCallback((value: View) => {
    if (!allowNavigation()) return
    if (value === view && (value !== 'mine' || !directory)) return
    if (value === 'mine') {
      setDirectory(undefined)
      const current = result?.directory?.location
      if (view !== 'mine' || current && (current.library.scope !== 'PERSONAL' || current.parentId !== null)) {
        capture(); leave()
        const cached = query === '' && personalRoot.current && directoryPages.current.get(`${personalRoot.current.id}/`)
        setResult(cached && cached.revision === revision ? cached.result : undefined)
      }
    } else {
      capture(); leave()
      setResult(query === '' && isDefaultFilter(filter) ? memory?.recent : undefined)
    }
    setView(value); setPage(1)
  }, [allowNavigation, capture, directory, filter, leave, memory, query, result, revision, view])
  const openAncestor = useCallback((index: number) => {
    const trail = visibleDirectory?.trail
    const folder = trail?.[index]
    if (visibleDirectory && trail && folder && folder.id !== visibleDirectory.location.parentId) {
      navigate({ library: visibleDirectory.location.library, parentId: folder.id }, trail.slice(0, index + 1))
    }
  }, [navigate, visibleDirectory])
  const openRoot = useCallback(() => {
    if (visibleDirectory) navigate({ library: visibleDirectory.location.library, parentId: null,
    }, []) }, [navigate, visibleDirectory])
  const searchFiles = useCallback((event: ChangeEvent<HTMLInputElement>) => { changeSearch(event.target.value) }, [changeSearch])
  // The empty message disappears once a file exists, so the dialog returns focus to the header button.
  const uploadFirst = useCallback(() => {
    if (uploadButton.current) focusWithoutRing(uploadButton.current)
    create('upload')
  }, [create])
  const clearSearch = useCallback(() => {
    setFilter(DEFAULT_LIBRARY_FILTER); setQuery(''); setPage(1)
    if (search.current) focusWithoutRing(search.current)
  }, [])
  const changeFilter = useCallback((next: LibraryListFilter) => { setFilter(next); setPage(1) }, [])
  // A selection belongs to the page it was made on.
  const selectionKey = JSON.stringify([identity, page])
  const [selection, setSelection] = useState<{ readonly key: string; readonly ids: ReadonlySet<string> }>({ key: '', ids: new Set() })
  const selected = useMemo(() => result?.data.filter(file => selection.key === selectionKey && selection.ids.has(file.entry.id)) ?? [],
    [result, selection, selectionKey])
  const selectedIds = new Set(selected.map(file => file.entry.id))
  const toggleFile = useCallback((file: LibraryItem) => {
    setSelection((current) => {
      const ids = new Set(current.key === selectionKey ? current.ids : [])
      if (!ids.delete(file.entry.id)) ids.add(file.entry.id)
      return { key: selectionKey, ids }
    })
  }, [selectionKey])
  const selectAll = useCallback(() => {
    setSelection({ key: selectionKey, ids: new Set(result?.data.map(file => file.entry.id)) })
  }, [result, selectionKey])
  const clearSelection = useCallback(() => { setSelection({ key: '', ids: new Set() }) }, [])
  const [batch, setBatch] = useState<{
    readonly kind: LibraryBatchKind
    readonly items: readonly LibraryItem[]
    readonly location?: LibraryLocation
  }>()
  const runBatch = useCallback(async (kind: LibraryBatchKind) => {
    const first = selected[0]
    if (writing.current || !first) return
    if (kind !== 'move') { setBatch({ kind, items: selected }); return }
    const location = await openMove(first)
    if (location) setBatch({ kind, items: selected, location })
  }, [openMove, selected])
  const startBatch = useCallback((kind: LibraryBatchKind) => { void runBatch(kind) }, [runBatch])
  const closeBatch = useCallback((changed: boolean) => {
    prepareClose(); setBatch(undefined)
    if (changed) { clearSelection(); reload() }
  }, [clearSelection, prepareClose, reload])
  const closeTeam = useCallback(() => { prepareClose(); setTeamEditor(undefined) }, [prepareClose])
  const closeMembers = useCallback(() => { prepareClose(); setMembersLibrary(undefined) }, [prepareClose])
  const closePreview = useCallback((failed: boolean) => {
    prepareClose(); setPreview(undefined)
    if (failed) reload()
    else if (view === 'recent') { setListOnlyReloads(value => value + 1); reload() }
  }, [prepareClose, reload, view])
  const closeEditor = useCallback(() => {
    prepareCancel(); setEditor(undefined)
  }, [prepareCancel])
  const closeTrash = useCallback((restored: boolean) => {
    prepareClose(); setTrashLibrary(undefined)
    if (restored) reload()
  }, [prepareClose, reload])
  const closeCreation = useCallback(() => {
    prepareCancel(); setCreating(undefined)
  }, [prepareCancel])
  const path = view === 'mine' && visibleDirectory && visibleDirectory.location.parentId !== null && <>
    <Button variant="ghost" size="sm" {...dragProps({ library: visibleDirectory.location.library, parentId: null })}
      onClick={openRoot}>{libraryName}</Button>
    <span aria-hidden="true"> / </span>
    {(visibleDirectory.trail ?? []).slice(0, -1).map((folder, index, trail) => <Fragment key={folder.id}>
      <LibraryItemButton variant="ghost" size="sm"
        {...dragProps({ library: visibleDirectory.location.library, parentId: folder.id, parentName: folder.name },
          undefined, trail.slice(0, index + 1).map(entry => entry.id))}
        item={index} onActivate={openAncestor}>{folder.name}</LibraryItemButton>
      <span aria-hidden="true"> / </span>
    </Fragment>)}
  </>
  return <section ref={root} className={css.libraryHome} aria-label={t('libraryFiles')}>
    <LibrarySidebar t={t} view={view} revision={revision - listOnlyReloads} renderFactorySlot={renderFactorySlot}
      {...(memory ? { memory } : {})}
      {...(confirmedLibrary ? { confirmedLibrary } : {})}
      {...(view === 'mine' && visibleDirectory ? { location: visibleDirectory.location, trail: visibleDirectory.trail } : {})}
      onCreateTeam={createTeam}
      onMembers={showMembers}
      onEditTeam={editTeam}
      onNavigate={navigate} onEdit={editFile} onUpload={uploadFiles} dragProps={dragProps}
      {...(startLibraryCreation ? { onGenerate: startLibraryCreation } : {})}
      onCreateFolder={createFolder}
      onView={changeView} />
    <div className={css.libraryMain} data-dragging={dragging || undefined} {...dropProps}>
      <LibraryPageHeader t={t} uploadButton={uploadButton} busy={busyId !== undefined}
        title={title} path={path}
        {...(view === 'mine' && selectedLibrary?.scope === 'TEAM' ? { onMembers: () => {
          if (!writing.current) setMembersLibrary(selectedLibrary)
        } } : {})}
        {...(view === 'mine' && selectedLibrary?.canManage ? { onTrash: () => {
          if (!writing.current) setTrashLibrary(selectedLibrary)
        } } : {})}
        {...(view === 'mine' && selectedLibrary?.canManage && currentFolder
          && currentFolder.id === visibleDirectory?.location.parentId ? { onRename: () => {
            void edit({ entry: currentFolder, libraryName: selectedLibrary.name, canManage: true, lastAccessedAt: null }, 'rename')
          } } : {})}
        {...(canUploadHere ? { onUpload: () => { create('upload') } } : {})}
        {...(startLibraryCreation ? { onGenerate: startLibraryCreation } : {})}>
        <Input ref={search} type="search" className={css.libraryHomeSearch as string} icon={<IconSearchOutlineRegular size={16} />}
          aria-label={t('librarySearch')} placeholder={t('librarySearch')}
          maxLength={180} value={query} onChange={searchFiles} {...compositionProps} />
      </LibraryPageHeader>
      <div {...dragProps(view === 'mine' ? visibleDirectory?.location : undefined, undefined, visibleDirectory?.trail?.map(folder => folder.id))}
        role="region" aria-label={t('libraryFiles')} aria-busy={pending}>
        <div className={css.libraryFeedback}>
          <div className={css.libraryErrorStack}>
            <div className={css.feedbackResult}>
              <span aria-hidden="true">{t('libraryLoadFailed')}</span>
              {failure !== undefined && <div role="region" aria-label={t('libraryLoadFailed')} tabIndex={0} className={css.catalogError}>
                <p role="alert">{productErrorMessage(failure.error, t, 'libraryLoadFailed')}</p>
              </div>}
            </div>
            <div className={css.feedbackResult}>
              <span aria-hidden="true">{t(writeError?.fallback ?? 'saveFailed')}</span>
              {writeError !== undefined && <div role="region" aria-label={t(writeError.fallback)} tabIndex={0} className={css.catalogError}>
                <p role="alert">{productErrorMessage(writeError.failure, t, writeError.fallback)}</p>
              </div>}
            </div>
          </div>
          {failure !== undefined && <Button variant="outline" aria-disabled={pending} aria-busy={pending} onClick={refresh}>{t('retry')}</Button>}
        </div>
        {result === undefined && pending && failure === undefined && <LibraryLoading label={t('loading')} />}
        {result !== undefined && (result.data.length > 0 || view === 'recent' && filter.category !== 'all')
          && <LibraryListToolbar t={t} files={result.data} selected={selected} busy={busyId !== undefined}
            {...(view === 'recent' ? { filter } : {})} onFilter={changeFilter} onSelectAll={selectAll} onClear={clearSelection}
            onRun={startBatch} />}
        {result?.data.length === 0 && <LibraryEmpty t={t} onClear={clearSearch}
          searching={appliedQuery !== '' || view === 'recent' && filter.category !== 'all'}
          {...(canUploadHere ? { onUpload: uploadFirst } : {})} />}
        {result !== undefined && <LibraryFileList files={result.data} t={t} pending={busyId !== undefined}
          selected={selectedIds} onSelect={toggleFile}
          {...(result.directory ? { location: result.directory.location, trail: result.directory.trail ?? [] } : {})} dragProps={dragProps}
          directory={result.directory !== undefined} onOpen={open} {...(openLibrarySource ? { onSource: openLibrarySource } : {})}
          onEdit={editFile} />}
        <LibraryPagination t={t} page={page} pages={result?.totalPages ?? 0} locked={pending} size="md" onChange={setPage} />
      </div>
    </div>
    {teamEditor && <LibraryMutation renderFactorySlot={renderFactorySlot} kind={teamEditor.kind} t={t}
      {...(teamEditor.library ? { location: { library: teamEditor.library, parentId: null } } : {})}
      onClose={closeTeam} onCommitted={teamCommitted} />}
    {membersLibrary && <LibraryMembers library={membersLibrary} t={t} onChanged={teamChanged} onConfirmed={teamConfirmed}
      onClose={closeMembers} />}
    {trashLibrary && <LibraryTrash library={trashLibrary} t={t} onClose={closeTrash} />}
    {preview && <LibraryPreview entry={preview.entry} t={t} renderFactorySlot={renderFactorySlot} onClose={closePreview} />}
    {editor && <LibraryMutation renderFactorySlot={renderFactorySlot} kind={editor.kind} entry={editor.file.entry}
      {...(editor.location ? { location: editor.location } : {})} t={t} onClose={closeEditor} onCommitted={committed} />}
    {batch && <LibraryBatch kind={batch.kind} items={batch.items} {...(batch.location ? { location: batch.location } : {})}
      t={t} renderFactorySlot={renderFactorySlot} onClose={closeBatch} />}
    {creating && <LibraryDestination kind={creating.kind} t={t} renderFactorySlot={renderFactorySlot}
      {...(creating.location ? { initialLocation: creating.location } : {})}
      {...(creating.paths ? { paths: creating.paths } : {})} onClose={closeCreation} onCommitted={committed} />}
  </section>
}
