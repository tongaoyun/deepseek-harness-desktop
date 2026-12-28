/** Paginated reads and folder navigation shared by the library page, destination picker and file picker. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { LibraryEntry } from '@deepseek-harness/product/library'
import { readLibraryTrail, type LibraryLocation, type useLibraryRequests } from './library-data.ts'

/** Latest failed operation of a listing; `folder` is present when opening that folder failed. */
export interface LibraryListingFailure {
  readonly error: unknown
  readonly folder?: LibraryEntry
}
/** State and commands of one paginated listing. */
export interface LibraryListing {
  readonly pending: boolean
  readonly failure: LibraryListingFailure | undefined
  /** Increases with every retry and reload. */
  readonly revision: number
  /** Show a failure that a page read already in progress must not clear. */
  readonly report: (error: unknown, folder?: LibraryEntry) => void
  /** Abort the active read; the caller then changes the listing or reloads it. */
  readonly cancel: () => void
  /** Abort the active read and show loading without the previous failure; the caller must change `identity`, `page` or reload. */
  readonly leave: () => void
  /** Read the page again after a confirmed change. */
  readonly reload: () => void
  /** Read the page again unless a read is active. */
  readonly retry: () => void
}

/** Retry the failed navigation or page read once the picker is available. */
export function usePickerRetry(
  { pending, failure, retry }: Pick<LibraryListing, 'pending' | 'failure' | 'retry'>,
  locked: boolean,
  openFolder: (entry: LibraryEntry) => void,
) {
  return useCallback(() => {
    if (pending || locked) return
    if (failure?.folder) openFolder(failure.folder)
    else retry()
  }, [failure, locked, openFolder, pending, retry])
}

/** Read one page whenever its identity, page number or revision changes, keeping confirmed rows with their owner.
 * A page beyond the last one moves to the last page without settling the read.
 * @param options Listing identity, controlled page number, read operation and focus capture.
 * `read` returns undefined when it changed `identity` itself; `accept` commits a page that is still current.
 * @returns Read state and commands.
 */
export function useLibraryListing<Page extends { readonly totalPages: number }>(options: {
  /** Serialized library, directory and search text. */
  readonly identity: string
  readonly page: number
  readonly onPage: (page: number) => void
  readonly read: (signal: AbortSignal, revision: number) => Promise<Page | undefined>
  readonly accept: (page: Page, revision: number) => void
  /** Record focus before results or failures replace controls. */
  readonly capture: () => void
}): LibraryListing {
  const { identity, page, onPage, read, accept, capture } = options
  const [pending, setPending] = useState(true)
  const [failure, setFailure] = useState<LibraryListingFailure>()
  const [revision, setRevision] = useState(0)
  const active = useRef<AbortController>(undefined)
  const failures = useRef(0)
  const correction = useRef<{ readonly key: string; readonly failures: number }>(undefined)
  const operations = useRef({ onPage, read, accept })
  operations.current = { onPage, read, accept }
  const showFailure = useCallback((next?: LibraryListingFailure) => {
    failures.current++
    setFailure(next)
  }, [])
  useEffect(() => {
    // One read keeps the callbacks of the render that started it.
    const operation = operations.current
    const controller = new AbortController()
    active.current = controller
    const keyFor = (value: number) => JSON.stringify([identity, value, revision])
    const baseline = correction.current?.key === keyFor(page) ? correction.current.failures : failures.current
    correction.current = undefined
    let settled = false
    setPending(true)
    void operation.read(controller.signal, revision).then((value) => {
      controller.signal.throwIfAborted()
      if (value === undefined) return
      const last = Math.max(1, value.totalPages)
      if (page > last) {
        correction.current = { key: keyFor(last), failures: baseline }
        operation.onPage(last)
        return
      }
      capture()
      operation.accept(value, revision)
      settled = true
      if (failures.current === baseline) showFailure()
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return
      settled = true
      if (failures.current !== baseline) return
      capture()
      showFailure({ error })
    }).finally(() => {
      if (active.current === controller) active.current = undefined
      if (settled && !controller.signal.aborted) setPending(false)
    })
    return () => {
      controller.abort()
      if (active.current === controller) active.current = undefined
    }
  }, [identity, page, revision, capture, showFailure])
  const commands = useMemo(() => {
    const cancel = () => { active.current?.abort() }
    const reload = () => { cancel(); setRevision(value => value + 1) }
    return {
      cancel,
      reload,
      report(error: unknown, folder?: LibraryEntry) { capture(); showFailure({ error, ...(folder && { folder }) }) },
      leave() { cancel(); setPending(true); showFailure() },
      retry() { if (active.current === undefined) reload() },
    }
  }, [capture, showFailure])
  return useMemo(() => ({ pending, failure, revision, ...commands }), [pending, failure, revision, commands])
}

/** Open folders from a picker listing, reading the missing path of a search result first.
 * @param options Metadata transport, parent-owned lock, navigation commit and failure report.
 * @returns The folder being opened and commands; `open` does nothing while locked or already opening.
 */
export function useLibraryFolderOpening(options: {
  readonly request: ReturnType<typeof useLibraryRequests>
  readonly locked: boolean
  readonly onOpen: (location: LibraryLocation, trail: readonly LibraryEntry[]) => void
  readonly onFailure: (error: unknown, folder: LibraryEntry) => void
}): {
  readonly openingId: string | undefined
  readonly open: (folder: LibraryEntry, location: LibraryLocation, trail: readonly LibraryEntry[]) => Promise<void>
  readonly cancel: () => void
} {
  const { request, locked, onOpen, onFailure } = options
  const active = useRef<AbortController>(undefined)
  const [openingId, setOpeningId] = useState<string>()
  const cancel = useCallback(() => {
    active.current?.abort()
    active.current = undefined
    setOpeningId(undefined)
  }, [])
  useEffect(() => {
    if (locked) cancel()
  }, [locked, cancel])
  useEffect(() => () => { active.current?.abort() }, [])
  const open = useCallback(async (folder: LibraryEntry, location: LibraryLocation, trail: readonly LibraryEntry[]) => {
    if (locked || active.current) return
    const target = { library: location.library, parentId: folder.id }
    if (folder.parentId === location.parentId) {
      onOpen(target, [...trail, folder])
      return
    }
    const controller = new AbortController()
    active.current = controller
    setOpeningId(folder.id)
    try {
      const ancestors = await readLibraryTrail(request, folder, controller.signal)
      controller.signal.throwIfAborted()
      onOpen(target, ancestors)
    } catch (error) {
      if (!controller.signal.aborted) onFailure(error, folder)
    } finally {
      if (active.current === controller) cancel()
    }
  }, [cancel, locked, onFailure, onOpen, request])
  return { openingId, open, cancel }
}
