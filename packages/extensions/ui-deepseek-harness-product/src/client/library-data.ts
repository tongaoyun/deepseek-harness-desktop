import { useCallback, useEffect, useRef } from 'react'
import { z } from 'zod'
import { LibraryEntryPageSchema, LibraryEntrySchema, LibraryFilePageSchema, type LibraryFileQuerySchema, LibraryPageSchema, LibraryTrashPageSchema, LibrarySchema, LibrarySelectionResultSchema, libraryTransferHandle, readLibraryTransfer, type Library, type LibraryEntry } from '@deepseek-harness/product/library'
import type { DeepSeekHarnessProductKey } from '../locales.ts'
import { invokeProduct, productApi } from './product-api.ts'
import { ProductInternalError } from '@deepseek-harness/product/errors'
/** Complete private bytes of one library file or its converted PDF. */
export interface LibraryFile {
  readonly data: Uint8Array<ArrayBuffer>
  readonly missingFonts?: readonly string[]
  readonly mediaType?: string
}
/** Resolve a product locale key in the active language. */
export type LibraryText = (key: DeepSeekHarnessProductKey, params?: Readonly<Record<string, string>>) => string
/** Selected folder or root in an authorized library. */
export interface LibraryLocation {
  readonly library: Library
  readonly parentId: string | null
  /** Display name of the confirmed destination folder; absent for a library root. */
  readonly parentName?: string
}

/** File types offered by the recent-file filter. */
export type LibraryFileCategory = z.infer<typeof LibraryFileQuerySchema>['category']
/** Orders offered by the recent-file list. */
export type LibraryFileSort = z.infer<typeof LibraryFileQuerySchema>['sort']

type LibraryRequest = ReturnType<typeof useLibraryRequests>

/** Resolve an authorized library or the employee's personal root.
 * @param request Product metadata transport.
 * @param id Library identity, or undefined for the personal library.
 * @param signal Navigation lifetime.
 * @returns The authorized library.
 */
export async function readLibrary(request: LibraryRequest, id: string | undefined, signal: AbortSignal): Promise<Library> {
  const value = id === undefined ? await request('library.personal.ensure', {}, signal) : await request('library.get', { libraryId: id }, signal)
  signal.throwIfAborted()
  const library = LibrarySchema.parse(value)
  if (id !== undefined && library.id !== id) throw new ProductInternalError('Invalid library identity', 'PRODUCT_INVALID_RESPONSE')
  return library
}

/** Read an entry and verify its identity.
 * @param request Product metadata transport.
 * @param libraryId Containing library.
 * @param entryId Requested entry.
 * @param signal Navigation lifetime.
 * @returns The authorized entry.
 */
export async function readLibraryEntry(
  request: LibraryRequest, libraryId: string, entryId: string, signal: AbortSignal,
): Promise<LibraryEntry> {
  const value = await request('library.entries.get', { libraryId, entryId }, signal)
  signal.throwIfAborted()
  const entry = LibraryEntrySchema.parse(value)
  if (entry.libraryId !== libraryId || entry.id !== entryId) throw new ProductInternalError('Invalid library entry identity', 'PRODUCT_INVALID_RESPONSE')
  return entry
}

/** Read one server-filtered page of accessible libraries.
 * @param request Product metadata transport.
 * @param page Requested page number.
 * @param query Search text.
 * @param signal Navigation lifetime.
 * @returns A validated page of accessible libraries.
 */
export async function listLibraries(
  request: LibraryRequest, page: number, query: string, signal: AbortSignal,
): Promise<z.infer<typeof LibraryPageSchema>> {
  const result = await request('library.list', { page, size: 20, query }, signal)
  signal.throwIfAborted()
  return LibraryPageSchema.parse(result)
}

/** Read one page of entries for a directory or destination picker.
 * @param request Product metadata transport.
 * @param input Directory and filter parameters.
 * @param signal Navigation lifetime.
 * @returns The validated page of entries.
 */
export async function listLibraryEntries(request: LibraryRequest, input: {
  libraryId: string
  parentId: string | null
  query: string
  page: number
  size?: number
  view?: 'folder' | 'folders'
}, signal: AbortSignal): Promise<z.infer<typeof LibraryEntryPageSchema>> {
  const result = await request('library.entries.list', { size: 20, view: 'folder', ...input }, signal)
  signal.throwIfAborted()
  return LibraryEntryPageSchema.parse(result)
}

/** Read one server-filtered page of recently accessed files.
 * @param request Product metadata transport.
 * @param page Requested page number.
 * @param query Search text.
 * @param signal Navigation lifetime.
 * @param filter File type and order; every type in latest-access order by default.
 * @returns A validated page of recently accessed files.
 */
export async function listRecentFiles(
  request: LibraryRequest, page: number, query: string, signal: AbortSignal,
  filter: { readonly category: LibraryFileCategory; readonly sort: LibraryFileSort } = { category: 'all', sort: 'accessed' },
): Promise<z.infer<typeof LibraryFilePageSchema>> {
  const result = await request('library.files.list', { view: 'recent', query, category: filter.category,
    sort: filter.sort, direction: filter.sort === 'name' ? 'asc' : 'desc', page, size: 20 }, signal)
  signal.throwIfAborted()
  return LibraryFilePageSchema.parse(result)
}

/** Read one page of a library's recycle bin.
 * @param request Product metadata transport.
 * @param libraryId Library whose deleted items are read.
 * @param page Requested page number.
 * @param signal Dialog lifetime.
 * @returns A validated page of deleted items.
 */
export async function listLibraryTrash(
  request: LibraryRequest, libraryId: string, page: number, signal: AbortSignal,
): Promise<z.infer<typeof LibraryTrashPageSchema>> {
  const result = await request('library.trash.list', { libraryId, page, size: 20 }, signal)
  signal.throwIfAborted()
  return LibraryTrashPageSchema.parse(result)
}

/** Resolve a folder's path within its authorized library, rejecting cycles and mismatched replies.
 * @param request Cancellable metadata transport.
 * @param entry Folder whose ancestors are needed.
 * @param signal Owning navigation lifetime.
 * @returns Root-to-folder breadcrumbs, including the supplied folder.
 */
export async function readLibraryTrail(
  request: ReturnType<typeof useLibraryRequests>, entry: LibraryEntry, signal: AbortSignal,
): Promise<readonly LibraryEntry[]> {
  const ancestors = [entry]
  const visited = new Set([entry.id])
  let parentId = entry.parentId
  while (parentId !== null) {
    if (visited.has(parentId)) throw new ProductInternalError('Invalid library folder ancestry', 'PRODUCT_INVALID_RESPONSE')
    visited.add(parentId)
    const parent = await readLibraryEntry(request, entry.libraryId, parentId, signal)
    if (parent.kind !== 'FOLDER') {
      throw new ProductInternalError('Invalid library folder ancestry', 'PRODUCT_INVALID_RESPONSE')
    }
    ancestors.unshift(parent)
    parentId = parent.parentId
  }
  signal.throwIfAborted()
  return ancestors
}
/** Identify the same version for preview, conversion, download and attachment admission.
 * @param entry Selected library record.
 * @returns File identity and its digest when supplied by the server.
 */
export function libraryFileIdentity(entry: Pick<LibraryEntry, 'libraryId' | 'id' | 'sha256'>): { libraryId: string; entryId: string; sha256?: string } {
  return { libraryId: entry.libraryId, entryId: entry.id, ...(entry.sha256 ? { sha256: entry.sha256 } : {}) }
}

/** Read a bounded private file transfer and release its handle on every outcome.
 * @param request Cancellable library transport with independent cleanup requests.
 * @param payload Authorized resource identity and requested representation.
 * @param signal Preview or native attachment lifetime.
 * @returns Bytes for the native preview or attachment provider.
 */
export async function readLibraryFile(
  request: ReturnType<typeof useLibraryRequests>,
  payload: {
    readonly libraryId: string
    readonly entryId: string
    readonly rendered?: boolean
    readonly attachment?: boolean
    readonly sha256?: string
  },
  signal: AbortSignal,
): Promise<LibraryFile> {
  const descriptor = await request('library.files.preview.open', payload, signal)
  const file = await readLibraryTransfer(descriptor, {
    read: (transferId, offset, lifetime) => request('library.files.preview.read', { transferId, offset }, lifetime),
    decode: chunk => chunk.data instanceof Uint8Array ? chunk.data : undefined,
    close: transferId => request('library.files.preview.close', { transferId }),
  }, signal)
  try {
    await request('library.entries.access', { libraryId: payload.libraryId, entryId: payload.entryId }, signal)
  } catch (error) {
    if (signal.aborted) throw error
    console.warn('Library access tracking failed', error)
  }
  signal.throwIfAborted()
  return file
}

/** Invoke a library operation and release resources returned after caller cancellation.
 * @param method Allowlisted metadata or file-transfer operation.
 * @param payload Resource identity or main-owned handle.
 * @param signal Caller lifetime; omitted for cleanup that must finish after cancellation.
 * @returns Operation result, or a cancellation rejection while late resources are released.
 */
export async function invokeLibraryRequest(
  method: string,
  payload: unknown,
  signal: AbortSignal = new AbortController().signal,
): Promise<unknown> {
  const api = productApi()
  if (api === undefined) throw new ProductInternalError('Product transport unavailable', 'PRODUCT_UNAVAILABLE')
  const timeoutMs = [
    'library.files.preview.open',
    'library.files.download',
    'library.files.download.directory',
    'library.files.upload',
    'library.files.upload.select',
    'library.files.archive.select',
  ].includes(method)
    ? 300_000
    : undefined
  let opening: Promise<unknown> | undefined
  const transport =
    method === 'library.files.preview.open' || method === 'library.files.upload.select' || method === 'library.files.archive.select'
      ? {
        ...api,
        invoke(...args: Parameters<typeof api.invoke>) {
          opening = api.invoke(...args)
          return opening
        },
      }
      : api
  try {
    return await invokeProduct(transport, method, payload, signal, timeoutMs)
  } finally {
    // Late replies still own native resources after the caller stops waiting.
    if (signal.aborted)
      void opening
        ?.then(
          async (value) => {
            if (method === 'library.files.preview.open') {
              await api.invoke('library.files.preview.close', { transferId: libraryTransferHandle(value) })
            } else {
              const selections = LibrarySelectionResultSchema.parse(value).filter(item => item.kind !== 'SKIPPED')
              const results = await Promise.allSettled(selections.map(({ selectionId }) =>
                api.invoke('library.files.upload.discard', { selectionId })))
              const failures = results.filter(result => result.status === 'rejected')
              if (failures.length) throw /* plain-error: AggregateError keeps every failure of one cleanup. */ new AggregateError(failures.map((result): unknown => result.reason), 'Library selection cleanup failed')
            }
          },
          () => undefined,
        )
        .catch((error: unknown) => {
          console.warn('Library resource cleanup failed', error)
        })
  }
}

/** Own request cancellation for one mounted library view.
 * @returns Requests that reject on caller cancellation or view unload; transfer cleanup can still run afterward.
 */
export function useLibraryRequests(): (method: string, payload: unknown, signal?: AbortSignal) => Promise<unknown> {
  const requests = useRef(new Set<AbortController>())
  useEffect(
    () => () => {
      for (const controller of requests.current) controller.abort()
      requests.current.clear()
    },
    [],
  )
  return useCallback(async (method: string, payload: unknown, signal?: AbortSignal) => {
    const controller = new AbortController()
    requests.current.add(controller)
    try {
      return await invokeLibraryRequest(method, payload,
        signal === undefined ? controller.signal : AbortSignal.any([signal, controller.signal]))
    } finally {
      requests.current.delete(controller)
    }
  }, [])
}
