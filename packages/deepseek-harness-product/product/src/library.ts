/** File-library wire values contain no storage paths, URLs or credentials. */
import { z } from 'zod'
export { libraryTransferCleanupError, libraryTransferHandle, parseLibraryTransfer, readLibraryTransfer } from './library-transfer.ts'
const id = z.uuid()
const timestamp = z.iso.datetime({ offset: true })
/** Limits for one library-file selection admitted into the native composer. */
export const LIBRARY_ATTACHMENT_LIMITS = { files: 20, bytes: 100 * 1024 * 1024 } as const
/** Bounds for a complete native upload selection, independent of conversation attachments. */
export const LIBRARY_UPLOAD_LIMITS = { files: 1000, folders: 100, depth: 16, bytes: 100 * 1024 * 1024 } as const
/** Authorized library metadata returned by the server. */
export const LibrarySchema = z
  .object({
    id,
    name: z.string().min(1).max(180),
    scope: z.enum(['PERSONAL', 'TEAM']),
    ownerId: z.string().min(1),
    companyId: z.string().min(1),
    role: z.enum(['OWNER', 'EDITOR', 'VIEWER']),
    canManage: z.boolean(),
    version: z.number().int().positive(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .readonly()
/** Private personal files or a team library governed by explicit membership. */
export type Library = z.infer<typeof LibrarySchema>
/** File or folder metadata; file bytes are transferred separately. */
export const LibraryEntrySchema = z
  .object({
    id,
    libraryId: id,
    parentId: id.nullable(),
    name: z.string().min(1).max(180),
    kind: z.enum(['FILE', 'FOLDER']),
    sha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .nullable(),
    mediaType: z.string().min(3).max(120).nullable(),
    sizeBytes: z.number().int().nonnegative(),
    version: z.number().int().positive(),
    createdAt: timestamp,
    updatedAt: timestamp,
  })
  .refine(value =>
    value.kind === 'FILE'
      ? value.sha256 !== null && value.mediaType !== null && value.sizeBytes > 0
      : value.sha256 === null && value.mediaType === null && value.sizeBytes === 0,
  )
  .readonly()
/** A versioned file or folder in a library. */
export type LibraryEntry = z.infer<typeof LibraryEntrySchema>
/** Bounded server page of authorized libraries. */
export const LibraryPageSchema = z.object({
  data: z.array(LibrarySchema).readonly(),
  pageIndex: z.number().int().positive(),
  pageSize: z.number().int().positive().max(100),
  totalCount: z.number().int().nonnegative(),
  totalPages: z.number().int().nonnegative(),
})
/** Bounded server page of files and folders. */
export const LibraryEntryPageSchema = LibraryPageSchema.extend({ data: z.array(LibraryEntrySchema).readonly() })
/** One file or folder name the library accepts. */
export const librarySelectionName = z.string().min(1).max(180).refine(name => name.trim().length > 0
  && name.trim() !== '.' && name.trim() !== '..' && !/[\\/\x00-\x1f\x7f-\x9f]/u.test(name))
/** Issued upload handle, including empty directories and paths below the chosen destination. */
export const LibrarySelectionSchema = z
  .object({ selectionId: id, name: librarySelectionName,
    folders: z.array(librarySelectionName).max(LIBRARY_UPLOAD_LIMITS.depth).readonly().optional() })
  .and(z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('FILE'), sizeBytes: z.number().int().positive() }),
    z.object({ kind: z.literal('FOLDER'), sizeBytes: z.literal(0) }),
  ]))
  .readonly()
/** Selected upload metadata without exposing a local path. */
export type LibrarySelection = z.infer<typeof LibrarySelectionSchema>
/** A chosen file that cannot be uploaded; the other chosen files keep their handles. */
export const LibrarySkippedFileSchema = z.object({
  kind: z.literal('SKIPPED'),
  path: z.string().min(1),
  reason: z.enum(['EMPTY', 'TOO_LARGE', 'NOT_FILE', 'NAME']),
}).readonly()
/** Path below the selected folder and the reason the file was left out. */
export type LibrarySkippedFile = z.infer<typeof LibrarySkippedFileSchema>
/** Issued handles followed by the files left out of the selection. */
export const LibrarySelectionResultSchema = z.array(z.union([LibrarySelectionSchema, LibrarySkippedFileSchema])).readonly()
/** Resource identity accepted at the product IPC boundary. */
export const LibraryIdentitySchema = z.object({ libraryId: id, entryId: id }).strict()

/** Session event coordinates of a presented file selected for archiving. */
export const LibraryArchiveSelectionSchema = z.object({
  sessionId: z.string().min(1).max(180),
  seq: z.number().int().nonnegative(),
  index: z.number().int().nonnegative(),
}).strict()

/** Cross-library file row; source sessions remain subject to native session access. */
const LibraryFileSchema = z.object({
  entry: LibraryEntrySchema.refine(value => value.kind === 'FILE'),
  libraryName: z.string().min(1).max(180),
  canManage: z.boolean(),
  lastAccessedAt: timestamp.nullable(),
  sourceKind: z.enum(['UPLOAD', 'CONVERSATION']),
  sourceSessionId: z.string().min(1).max(180).nullable(),
}).readonly()
/** Employee-authorized global file projection. */
export type LibraryFile = z.infer<typeof LibraryFileSchema>
/** Filters applied before server pagination. */
export const LibraryFileQuerySchema = z.object({
  query: z.string().max(180).default(''),
  view: z.enum(['recent', 'mine']).default('recent'),
  category: z.enum(['all', 'document', 'media', 'html', 'other']).default('all'),
  sort: z.enum(['accessed', 'name', 'size', 'updated']).default('accessed'),
  direction: z.enum(['asc', 'desc']).default('desc'),
})
/** Global file page without storage addresses. */
export const LibraryFilePageSchema = LibraryPageSchema.extend({ data: z.array(LibraryFileSchema).readonly() })

/** One search result; the snippet surrounds a match inside the document text. */
export const LibrarySearchPageSchema = LibraryPageSchema.extend({ data: z.array(z.object({
  entry: LibraryEntrySchema.refine(value => value.kind === 'FILE'),
  libraryName: z.string().min(1).max(180),
  snippet: z.string().max(400).nullable(),
}).readonly()).readonly() })

/** One part of a document's extracted text. */
export const LibraryTextSchema = z.object({
  entryId: id, name: z.string().min(1).max(180),
  status: z.enum(['PENDING', 'READY', 'UNSUPPORTED', 'FAILED']),
  text: z.string(), offset: z.number().int().nonnegative(), nextOffset: z.number().int().positive().nullable(),
  totalCharacters: z.number().int().nonnegative(), truncated: z.boolean(),
}).readonly()

/** One deleted item the employee can restore until it expires. */
const LibraryTrashSchema = z.object({
  entry: LibraryEntrySchema, deletedBy: z.string().min(1), deletedAt: timestamp, expiresAt: timestamp,
}).readonly()
/** Deleted file or folder kept in the recycle bin. */
export type LibraryTrashItem = z.infer<typeof LibraryTrashSchema>
/** Server-paginated recycle bin. */
export const LibraryTrashPageSchema = LibraryPageSchema.extend({ data: z.array(LibraryTrashSchema).readonly() })

/** One employee or organization group with access to a team library. */
const LibraryMemberSchema = z.object({
  subjectType: z.enum(['EMPLOYEE', 'DEPARTMENT', 'COMPANY']),
  subjectId: z.string().min(1).max(128),
  name: z.string().min(1).max(180),
  role: z.enum(['OWNER', 'EDITOR', 'VIEWER']),
}).readonly()
/** A paginated member or organization grant. */
export type LibraryMember = z.infer<typeof LibraryMemberSchema>
/** Server-paginated membership list. */
export const LibraryMemberPageSchema = LibraryPageSchema.extend({ data: z.array(LibraryMemberSchema).readonly() })
/** Employee or department selected from the current enterprise directory. */
export const LibraryCandidateSchema = z.object({ id: z.string().min(1).max(128), name: z.string().min(1).max(180) }).readonly()
/** Server-paginated employee directory. */
export const LibraryCandidatePageSchema = LibraryPageSchema.extend({ data: z.array(LibraryCandidateSchema).readonly() })

const OFFICE_PREVIEW_EXTENSIONS = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'] as const

/** Match a library file against the formats the official Office viewer opens.
 * @param extension Lowercase file suffix without the leading dot.
 * @returns Whether the official viewer accepts the format.
 */
export function isOfficePreviewExtension(extension: string): extension is typeof OFFICE_PREVIEW_EXTENSIONS[number] {
  return (OFFICE_PREVIEW_EXTENSIONS as readonly string[]).includes(extension)
}
