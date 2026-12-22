/** Read-only attachment selection across recent, personal and shared files. */
import { useCallback, type FocusEvent, type ChangeEvent, useId, useRef, useState, type ReactNode } from 'react'
import { Button, Checkbox, FileTypeIcon, IconSearchOutlineRegular, Input, SegmentedTabs } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { type Library, type LibraryEntry } from '@deepseek-harness/product/library'
import type { LibraryLocation, LibraryText } from './library-data.ts'
import { listLibraries, listLibraryEntries, listRecentFiles, readLibrary, useLibraryRequests } from './library-data.ts'
import { useLibraryFolderOpening, useLibraryListing } from './useLibraryListing.ts'
import { LibraryLoading } from './LibraryLoading.tsx'
import { LibraryPagination } from './LibraryPagination.tsx'
import { LibraryItemButton } from './LibraryItemButton.tsx'
import { productErrorMessage } from './product-errors.ts'
import { useResultFocus } from './useResultFocus.ts'
import { useSearchText } from './useSearchText.ts'
import css from '../DeepSeekHarnessProduct.module.css'

type Source = 'recent' | 'mine' | 'shared'
type Directory = { readonly location: LibraryLocation; readonly trail: readonly LibraryEntry[] }
type Row = { readonly entry: LibraryEntry; readonly libraryName: string; readonly date: string | null } | { readonly library: Library }
type Result = { readonly rows: readonly Row[]; readonly totalPages: number; readonly directory?: Directory }

const directoryKeyFor = (source: Source, location?: LibraryLocation) => JSON.stringify([source, location?.library.id, location?.parentId])

function FileCheckbox({ entry, checked, locked, onSelect }: {
  readonly entry: LibraryEntry
  readonly checked: boolean
  readonly locked: boolean
  readonly onSelect: (entry: LibraryEntry) => void
}) {
  const select = useCallback(() => { if (!locked) onSelect(entry) }, [entry, locked, onSelect])
  return <Checkbox className={css.libraryPickerCheck} checked={checked} label={entry.name} disabled={locked} onChange={select} />
}

/**
 * @param props Employee-authorized selection and the owning attachment operation's lock.
 * @returns Source tabs and a checkbox table retaining each directory's latest confirmed rows through reads and retries.
 */
export function LibraryFilePicker({ t, selected, onSelect, navigationLocked }: {
  readonly t: LibraryText
  readonly selected: ReadonlyMap<string, LibraryEntry>
  readonly onSelect: (entry: LibraryEntry) => void
  readonly navigationLocked: boolean
}): ReactNode {
  const request = useLibraryRequests()
  const id = useId()
  const [source, setSource] = useState<Source>('recent')
  const [locations, setLocations] = useState<Partial<Record<Source, Directory>>>({})
  const [queries, setQueries] = useState<Record<Source, string>>({ recent: '', mine: '', shared: '' })
  const query = queries[source]
  const target = locations[source]
  const [page, setPage] = useState(1)
  const [results, setResults] = useState<Readonly<Record<string, Result>>>({})
  const directoryKey = directoryKeyFor(source, target?.location)
  const result = results[directoryKey]
  const personal = useRef<Library>(undefined)
  const root = useRef<HTMLElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const searchSelections = useRef<Partial<Record<Source, {
    readonly value: string
    readonly start: number
    readonly end: number
    readonly direction: HTMLInputElement['selectionDirection']
  }>>>({})
  const capture = useResultFocus(root, search)
  const directory = result?.directory ?? target
  const { applied: appliedQuery, change: changeSearch, compositionProps } = useSearchText({ query, scope: directoryKey,
    onQuery: (value) => { setQueries(current => ({ ...current, [source]: value })) }, onSettle: () => { setPage(1) } })
  const { pending, failure, leave, report, retry } = useLibraryListing<Result>({
    identity: JSON.stringify([directoryKey, appliedQuery]), page, onPage: setPage, capture,
    read: async (signal) => {
      if (source === 'recent') {
        const value = await listRecentFiles(request, page, appliedQuery, signal)
        return { totalPages: value.totalPages, rows: value.data.map(file => ({
          entry: file.entry, libraryName: file.libraryName, date: file.lastAccessedAt,
        })) }
      }
      if (source === 'shared' && !target) {
        const value = await listLibraries(request, page, appliedQuery, signal)
        return { totalPages: value.totalPages, rows: value.data.filter(library => library.scope === 'TEAM').map(library => ({ library })) }
      }
      const known = target?.location.library ?? personal.current
      const library = await readLibrary(request, known?.id, signal)
      signal.throwIfAborted()
      if (source === 'mine') personal.current = library
      const parentId = target?.location.parentId ?? null
      const value = await listLibraryEntries(request, { libraryId: library.id, parentId, query: appliedQuery, page }, signal)
      return { totalPages: value.totalPages,
        directory: { location: { library, parentId }, trail: target?.trail ?? [] },
        rows: value.data.map(entry => ({ entry, libraryName: target?.trail.at(-1)?.name ?? library.name, date: entry.updatedAt })) }
    },
    accept: (value) => { setResults(current => ({ ...current, [directoryKey]: value })) },
  })
  const navigate = useCallback((next?: Directory) => {
    capture()
    if (directoryKeyFor(source, next?.location) !== directoryKey) leave()
    setLocations(current => ({ ...current, [source]: next }))
    setQueries(current => ({ ...current, [source]: '' }))
    setPage(1)
  }, [capture, directoryKey, leave, source])
  const openLocation = useCallback((location: LibraryLocation, trail: readonly LibraryEntry[]) => {
    navigate({ location, trail })
  }, [navigate])
  const { openingId, open } = useLibraryFolderOpening({ request, locked: navigationLocked, onOpen: openLocation, onFailure: report })
  const locked = navigationLocked || openingId !== undefined
  const openFolder = useCallback((entry: LibraryEntry) => {
    if (directory) void open(entry, directory.location, directory.trail)
  }, [directory, open])
  const sources = [{ value: 'recent', label: t('libraryRecent') }, { value: 'mine', label: t('libraryPersonal') },
    { value: 'shared', label: t('libraryShared') }] as const
  const changeSource = useCallback((next: Source) => {
    if (locked || next === source) return
    capture(); leave(); setSource(next); setPage(1)
  }, [capture, leave, locked, source])
  const saveSelection = useCallback((event: FocusEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    if (input.selectionStart !== null && input.selectionEnd !== null) searchSelections.current[source] = {
      value: input.value, start: input.selectionStart, end: input.selectionEnd, direction: input.selectionDirection,
    }
  }, [source])
  const restoreSelection = useCallback((event: FocusEvent<HTMLInputElement>) => {
    const input = event.currentTarget, selection = searchSelections.current[source]
    if (input.selectionStart === input.selectionEnd && selection?.value === input.value)
      input.setSelectionRange(selection.start, selection.end, selection.direction ?? undefined)
  }, [source])
  const searchFiles = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    if (locked) return
    changeSearch(event.target.value)
  }, [changeSearch, locked])
  const openAncestor = useCallback((index: number) => {
    const folder = directory?.trail[index]
    if (locked || !directory || !folder) return
    navigate({ location: { library: directory.location.library, parentId: folder.id }, trail: directory.trail.slice(0, index + 1) })
  }, [directory, locked, navigate])
  const openSource = useCallback(() => { if (!locked) navigate() }, [locked, navigate])
  const openRoot = useCallback(() => {
    if (!locked && directory) navigate({ location: { library: directory.location.library, parentId: null }, trail: [] })
  }, [directory, locked, navigate])
  const retryRead = useCallback(() => {
    if (pending || locked) return
    if (failure?.folder) openFolder(failure.folder)
    else retry()
  }, [failure, locked, openFolder, pending, retry])
  const emptyText = t(source === 'shared' && !directory ? 'librarySharedEmpty' : 'libraryEmpty')
  return <section ref={root} className={css.libraryFilePicker} aria-label={t('library')}>
    <div className={css.libraryPickerToolbar}>
      <div className={css.libraryPickerTabs} aria-disabled={locked}><SegmentedTabs<Source> size="sm" label={t('libraryFileViews')} value={source}
        items={[
          { value: 'recent', label: t('libraryRecent'), id: `${id}-recent`, panelId: `${id}-files` },
          { value: 'mine', label: t('libraryPersonal'), id: `${id}-mine`, panelId: `${id}-files` },
          { value: 'shared', label: t('libraryShared'), id: `${id}-shared`, panelId: `${id}-files` },
        ]} onChange={changeSource} /></div>
      <Input ref={search} type="search" maxLength={180} value={query} readOnly={locked} className={css.libraryPickerSearch as string}
        icon={<IconSearchOutlineRegular size={16} />} aria-label={t('librarySearch')} placeholder={t('librarySearch')}
        onBlur={saveSelection}
        onFocus={restoreSelection}
        onChange={searchFiles} {...compositionProps} />
    </div>
    <nav className={css.libraryPickerPath} aria-label={t('libraryPath')}
      hidden={!directory?.trail.length && !(source === 'shared' && directory)}>
      <Button variant="ghost" size="sm" aria-disabled={locked} onClick={openSource}>{sources.find(item => item.value === source)?.label}</Button>
      {source === 'shared' && directory && <><span aria-hidden="true">/</span><Button variant="ghost" size="sm" aria-disabled={locked}
        onClick={openRoot}>
        {directory.location.library.name}</Button></>}
      {directory?.trail.map((folder, index) => <span key={folder.id}><span aria-hidden="true">/</span><LibraryItemButton variant="ghost" size="sm"
        aria-disabled={locked} item={index} onActivate={openAncestor}>{folder.name}</LibraryItemButton></span>)}
    </nav>
    <div className={css.libraryPickerFeedback}>
      {failure !== undefined && <><p role="alert" tabIndex={0}>{productErrorMessage(failure.error, t, 'libraryLoadFailed')}</p><Button variant="ghost" size="sm"
        aria-disabled={pending || locked} aria-busy={pending || openingId !== undefined} onClick={retryRead}>{t('retry')}</Button></>}
    </div>
    <div id={`${id}-files`} role="tabpanel" aria-labelledby={`${id}-${source}`} className={css.libraryPickerTable} aria-busy={pending}>
      <table aria-label={t('libraryFiles')}>
        <thead><tr><th scope="col">{t('libraryName')}</th><th scope="col">{t('libraryLocation')}</th><th scope="col">{t(source === 'recent' ? 'libraryAccessed' : 'updatedAt')}</th></tr></thead>
        <tbody>
          {!result && failure === undefined && <tr><td colSpan={3}><LibraryLoading label={t('loading')} /></td></tr>}
          {result?.rows.map((row) => {
            const entry = 'entry' in row ? row.entry : undefined
            const library = 'library' in row ? row.library : undefined
            const name = entry?.name ?? library?.name ?? ''
            const folder = entry?.kind === 'FOLDER' || library !== undefined
            const date = 'date' in row ? row.date : library?.updatedAt
            return <tr key={entry?.id ?? library?.id} aria-selected={entry?.kind === 'FILE' ? selected.has(entry.id) : undefined}>
              <td><div className={css.libraryPickerName}>
                {entry?.kind === 'FILE' ? <FileCheckbox entry={entry} checked={selected.has(entry.id)} locked={navigationLocked} onSelect={onSelect} /> : <span className={css.libraryPickerCheckSpace} />}
                <button type="button" className={css.libraryFileName} aria-disabled={locked} aria-busy={openingId !== undefined && openingId === entry?.id}
                  onClick={() => {
                    if (locked) return
                    if (library) navigate({ location: { library, parentId: null }, trail: [] })
                    else if (entry?.kind === 'FOLDER') openFolder(entry)
                    else if (entry) onSelect(entry)
                  }}><FileTypeIcon {...(folder ? { kind: 'folder' } : { path: name })} size={22} /><span>{name}</span></button>
              </div></td>
              <td>{'libraryName' in row ? row.libraryName : t('libraryShared')}</td>
              <td><time dateTime={date ?? undefined}>{date ? new Date(date).toLocaleDateString() : '—'}</time></td>
            </tr>
          })}
          {result?.rows.length === 0 && <tr><td colSpan={3}><p className={css.libraryHomeEmpty}>{appliedQuery ? t('libraryNoMatches') : emptyText}</p></td></tr>}
        </tbody>
      </table>
    </div>
    <LibraryPagination t={t} page={page} pages={result?.totalPages ?? 0} locked={pending || locked} variant="outline" onChange={setPage} />
  </section>
}
