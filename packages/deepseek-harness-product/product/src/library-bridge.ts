/** Validated metadata operations; original bytes stay in the main-owned file transport. */
import { z } from 'zod'
import { ProductInternalError, ProductError } from './errors.ts'
import type { DeepSeekHarnessApiClient } from './http-client.ts'
import {
  LibrarySchema,
  LibraryEntrySchema,
  type LibraryEntry,
  LibraryPageSchema,
  LibraryEntryPageSchema,
  LibraryIdentitySchema,
  LibraryFilePageSchema,
  LibraryFileQuerySchema,
  LibraryMemberPageSchema,
  LibraryCandidateSchema,
  LibraryCandidatePageSchema,
  LibrarySearchPageSchema,
  LibraryTextSchema,
  LibraryTrashPageSchema,
} from './library.ts'
const id = z.uuid()
const name = z.string().trim().min(1).max(180)
const version = z.number().int().positive()
function reply(valid: boolean): void {
  if (!valid) throw new ProductError('INVALID_SERVER_RESPONSE', 'Library response does not match the request', false)
}
function uniqueRows(ids: readonly string[]): void {
  reply(new Set(ids).size === ids.length)
}
const libraryIdentity = z.object({ libraryId: id }).strict()
const paging = {
  page: z.number().int().min(1).max(1_000_000).default(1),
  size: z.number().int().min(1).max(100).default(20),
}
const key = z.string().regex(/^[A-Za-z0-9._~-]{16,128}$/u)
/** Read the current server upload policy for the authenticated employee.
 * @param api Employee-authenticated client.
 * @param signal Request lifetime.
 * @returns Inclusive per-file byte limit.
 */
export async function readLibraryUploadLimit(api: DeepSeekHarnessApiClient, signal: AbortSignal): Promise<number> {
  return z.number().int().positive().parse(await api.request('/api/v1/libraries/file-policy', { signal }))
}

/** Read the authorized library entry.
 * @param api Employee-authenticated client.
 * @param identity Requested library and entry IDs.
 * @param signal Request lifetime.
 * @returns The entry validated against both requested IDs.
 */
export async function readLibraryEntry(
  api: DeepSeekHarnessApiClient,
  identity: z.infer<typeof LibraryIdentitySchema>,
  signal: AbortSignal,
): Promise<LibraryEntry> {
  const { libraryId, entryId } = identity
  const entry = LibraryEntrySchema.parse(await api.request(`/api/v1/libraries/${libraryId}/entries/${entryId}`, { signal }))
  reply(entry.id === entryId && entry.libraryId === libraryId)
  return entry
}

/** Record access to a library entry.
 * @param api Employee-authenticated client.
 * @param identity Library and entry IDs to record.
 * @param signal Request lifetime.
 * @returns Whether the server acknowledged the access.
 */
export async function recordLibraryAccess(
  api: DeepSeekHarnessApiClient,
  identity: z.infer<typeof LibraryIdentitySchema>,
  signal: AbortSignal,
): Promise<boolean> {
  const { libraryId, entryId } = identity
  const result = await api.request(`/api/v1/libraries/${libraryId}/entries/${entryId}/access`, { method: 'PUT', signal })
  signal.throwIfAborted()
  return result === true
}

/** Dispatch one allowlisted library metadata request.
 * @param api Employee-authenticated server client.
 * @param method Product metadata method.
 * @param input Untrusted IPC payload.
 * @param signal Employee and request lifecycle.
 * @returns Validated metadata or a completed mutation receipt.
 */
export async function invokeLibrary(
  api: DeepSeekHarnessApiClient,
  method: string,
  input: Readonly<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<unknown> {
  const json = (body: unknown, verb: string, requestKey?: string): RequestInit => ({
    method: verb,
    signal,
    headers: {
      'content-type': 'application/json',
      ...(requestKey === undefined ? {} : { 'Idempotency-Key': requestKey }),
    },
    body: JSON.stringify(body),
  })
  if (method === 'library.files.list') {
    const { page, size, ...filters } = LibraryFileQuerySchema.extend(paging).strict().parse(input)
    const result = LibraryFilePageSchema.parse(await api.list(
      `/api/v1/library-files?${new URLSearchParams(filters)}`, page, size, signal,
    ))
    uniqueRows(result.data.map(row => row.entry.id))
    return result
  }
  if (method === 'runtime.library.search') {
    const { query, page, size } = z.object({ query: z.string().trim().min(1).max(180), ...paging }).strict().parse(input)
    const result = LibrarySearchPageSchema.parse(await api.list(`/api/v1/library-search?${new URLSearchParams({ query })}`, page, size, signal))
    uniqueRows(result.data.map(row => row.entry.id))
    return result
  }
  if (method === 'runtime.library.text') {
    const { libraryId, entryId, offset } = LibraryIdentitySchema.extend({ offset: z.number().int().nonnegative() }).strict().parse(input)
    const result = LibraryTextSchema.parse(await api.request(`/api/v1/libraries/${libraryId}/entries/${entryId}/text?offset=${offset}`, { signal }))
    reply(result.entryId === entryId && (result.status !== 'READY'
      || (result.offset === offset && (result.nextOffset === null || result.nextOffset > offset))))
    return result
  }
  if (method === 'library.trash.list') {
    const { libraryId, page, size } = z.object({ libraryId: id, ...paging }).strict().parse(input)
    const result = LibraryTrashPageSchema.parse(await api.list(`/api/v1/libraries/${libraryId}/trash`, page, size, signal))
    uniqueRows(result.data.map(row => row.entry.id))
    reply(result.data.every(row => row.entry.libraryId === libraryId))
    return result
  }
  if (method === 'library.trash.restore') {
    const { libraryId, entryId, version: expected } = z.object({ ...LibraryIdentitySchema.shape, version }).strict().parse(input)
    const result = LibraryEntrySchema.parse(await api.request(`/api/v1/libraries/${libraryId}/trash/${entryId}/restoration`,
      json({ version: expected }, 'POST')))
    reply(result.libraryId === libraryId && result.id === entryId && result.version === expected + 1)
    return result
  }
  if (method === 'library.trash.delete') {
    const { libraryId, entryId, version: expected } = z.object({ ...LibraryIdentitySchema.shape, version }).strict().parse(input)
    reply(await api.request(`/api/v1/libraries/${libraryId}/trash/${entryId}?version=${expected}`, { method: 'DELETE', signal }) === true)
    return true
  }
  if (method === 'library.entries.access') {
    reply(await recordLibraryAccess(api, LibraryIdentitySchema.parse(input), signal))
    return true
  }
  if (method === 'library.personal.ensure') {
    z.object({}).strict().parse(input)
    const result = LibrarySchema.parse(await api.request('/api/v1/libraries/personal-root', { method: 'POST', signal }))
    reply(result.scope === 'PERSONAL' && result.canManage && result.role === 'OWNER')
    return result
  }
  if (method === 'library.list') {
    const query = z
      .object({ ...paging, query: z.string().max(180).default('') })
      .strict()
      .parse(input)
    const result = LibraryPageSchema.parse(
      await api.list(
        `/api/v1/libraries?${new URLSearchParams({ query: query.query })}`,
        query.page,
        query.size,
        signal,
      ),
    )
    uniqueRows(result.data.map(row => row.id))
    return result
  }
  if (method === 'library.get') {
    const value = libraryIdentity.parse(input)
    const result = LibrarySchema.parse(await api.request(`/api/v1/libraries/${value.libraryId}`, { signal }))
    reply(result.id === value.libraryId)
    return result
  }
  if (method === 'library.create') {
    const { key: requestKey, ...body } = z.object({ name, key }).strict().parse(input)
    const result = LibrarySchema.parse(await api.request('/api/v1/libraries', json(body, 'POST', requestKey)))
    reply(result.scope === 'TEAM' && result.role === 'OWNER' && result.canManage && result.name === body.name)
    return result
  }
  if (method === 'library.memberOptions.employees') {
    const { query, page, size } = z.object({ query: z.string().max(180).default(''), ...paging }).strict().parse(input)
    const result = LibraryCandidatePageSchema.parse(await api.list(`/api/v1/libraries/member-options/employees?${new URLSearchParams({ query })}`, page, size, signal))
    uniqueRows(result.data.map(row => row.id))
    return result
  }
  if (method === 'library.memberOptions.departments') {
    z.object({}).strict().parse(input)
    return z.array(LibraryCandidateSchema).parse(await api.request('/api/v1/libraries/member-options/departments', { signal }))
  }
  if (method === 'library.members.list') {
    const { libraryId, query, page, size } = z.object({ libraryId: id, query: z.string().max(180).default(''), ...paging }).strict().parse(input)
    const result = LibraryMemberPageSchema.parse(await api.list(`/api/v1/libraries/${libraryId}/members?${new URLSearchParams({ query })}`, page, size, signal))
    uniqueRows(result.data.map(row => `${row.subjectType}:${row.subjectId}`))
    return result
  }
  if (method === 'library.members.save' || method === 'library.members.remove' || method === 'library.owner.transfer') {
    const subject = { subjectType: z.enum(['EMPLOYEE', 'DEPARTMENT', 'COMPANY']), subjectId: z.string().min(1).max(128) }
    const parseChange = () => {
      if (method === 'library.owner.transfer') {
        return z.object({ libraryId: id, employeeId: z.string().min(1).max(128), version }).strict().parse(input)
      }
      if (method === 'library.members.save') {
        return z.object({ libraryId: id, ...subject, role: z.enum(['EDITOR', 'VIEWER']), version }).strict().parse(input)
      }
      return z.object({ libraryId: id, ...subject, version }).strict().parse(input)
    }
    const value = parseChange()
    const { libraryId, ...body } = value
    const path = 'employeeId' in value ? 'owner' : 'members'
    const result = LibrarySchema.parse(await api.request(`/api/v1/libraries/${libraryId}/${path}${method === 'library.members.remove' && 'subjectType' in value
      ? `/${value.subjectType}/${encodeURIComponent(value.subjectId)}?version=${value.version}` : ''}`,
    method === 'library.members.remove' ? { method: 'DELETE', signal } : json(body, 'PUT')))
    reply(result.id === libraryId && result.scope === 'TEAM' && result.version === value.version + 1
      && result.role === (method === 'library.owner.transfer' ? 'EDITOR' : 'OWNER') && result.canManage)
    if ('employeeId' in value) reply(result.ownerId === value.employeeId)
    return result
  }
  if (method === 'library.update') {
    const { libraryId, ...body } = z
      .object({ libraryId: id, name, version })
      .strict()
      .parse(input)
    const result = LibrarySchema.parse(await api.request(`/api/v1/libraries/${libraryId}`, json(body, 'PUT')))
    reply(
      result.id === libraryId &&
        result.version === body.version + 1 &&
        result.name === body.name,
    )
    return result
  }
  if (method === 'library.delete') {
    const value = z.object({ libraryId: id, version }).strict().parse(input)
    const result = await api.request(`/api/v1/libraries/${value.libraryId}?version=${value.version}`, {
      method: 'DELETE',
      signal,
    })
    reply(result === true)
    return result
  }
  if (method === 'library.entries.list') {
    const { libraryId, ...query } = z
      .object({
        libraryId: id,
        parentId: id.nullable().optional(),
        query: z.string().max(180).default(''),
        view: z.enum(['folder', 'folders', 'recent']).default('folder'),
        ...paging,
      })
      .strict()
      .parse(input)
    const params = new URLSearchParams()
    if (query.parentId != null) params.set('parentId', query.parentId)
    params.set('query', query.query)
    params.set('view', query.view)
    const result = LibraryEntryPageSchema.parse(
      await api.list(`/api/v1/libraries/${libraryId}/entries?${params}`, query.page, query.size, signal),
    )
    uniqueRows(result.data.map(row => row.id))
    reply(
      result.data.every(
        row =>
          row.libraryId === libraryId &&
          (!['folder', 'folders'].includes(query.view) || query.query.trim() !== '' || row.parentId === (query.parentId ?? null))
          && (query.view !== 'folders' || row.kind === 'FOLDER'),
      ),
    )
    return result
  }
  if (method === 'library.entries.get') return readLibraryEntry(api, LibraryIdentitySchema.parse(input), signal)
  if (method === 'library.folders.create') {
    const {
      libraryId,
      key: requestKey,
      ...body
    } = z.object({ libraryId: id, parentId: id.nullable(), name, key }).strict().parse(input)
    const result = LibraryEntrySchema.parse(
      await api.request(`/api/v1/libraries/${libraryId}/folders`, json(body, 'POST', requestKey)),
    )
    reply(
      result.libraryId === libraryId &&
        result.kind === 'FOLDER' &&
        result.name === body.name &&
        result.parentId === body.parentId,
    )
    return result
  }
  if (method === 'library.entries.update') {
    const { libraryId, entryId, ...body } = z
      .object({ ...LibraryIdentitySchema.shape, name, parentId: id.nullable(), version })
      .strict()
      .parse(input)
    const result = LibraryEntrySchema.parse(
      await api.request(`/api/v1/libraries/${libraryId}/entries/${entryId}`, json(body, 'PUT')),
    )
    reply(
      result.libraryId === libraryId &&
        result.id === entryId &&
        result.version === body.version + 1 &&
        result.name === body.name &&
        result.parentId === body.parentId,
    )
    return result
  }
  if (method === 'library.entries.delete') {
    const value = z
      .object({ ...LibraryIdentitySchema.shape, version })
      .strict()
      .parse(input)
    const result = await api.request(
      `/api/v1/libraries/${value.libraryId}/entries/${value.entryId}?version=${value.version}`,
      { method: 'DELETE', signal },
    )
    reply(result === true)
    return result
  }
  throw new ProductInternalError('Unsupported library metadata operation', 'PRODUCT_UNSUPPORTED_OPERATION')
}
