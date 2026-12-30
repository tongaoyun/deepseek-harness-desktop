/** Native picker and declared-result snapshots remain owned by the authenticated employee. */
import { createHash, randomUUID } from 'node:crypto'
import { lstat, readdir } from 'node:fs/promises'
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { z } from 'zod'
import { LIBRARY_UPLOAD_LIMITS, LibraryArchiveSelectionSchema, LibraryEntrySchema, LibrarySelectionSchema, librarySelectionName, type LibraryEntry, type LibrarySkippedFile } from '@deepseek-harness/product/library'
import { decodeCanonicalBase64, readLibraryUploadLimit, type DeepSeekHarnessApiClient } from '@deepseek-harness/product'
import { readContentFile, ContentFileReadError } from '@deepseek-harness/product/content-files'
import { ProductInternalError, ProductError } from '@deepseek-harness/product/errors'
/** Files the operating system writes into folders; employees never select them on purpose. */
const SYSTEM_FILES: ReadonlySet<string> = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

interface Selection {
  readonly kind: 'FILE' | 'FOLDER'
  readonly name: string
  readonly sizeBytes: number
  readonly folders?: readonly string[]
  readonly employee: string
  readonly sourceSessionId?: string
  readonly source:
    | { readonly path: string; readonly mtimeMs: number; readonly ctimeMs: number; readonly dev: number; readonly ino: number }
    | { readonly bytes: Uint8Array }
    | { readonly directory: true }
  touchedAt: number
  pending: boolean
  discardAfterPending?: boolean
  fingerprint?: string
  sha256?: string
  receipt?: LibraryEntry
}
/** Main owns file snapshots; native dropped paths are validated before issuing employee-owned handles. */
export class LibraryUploads {
  private readonly selections = new Map<string, Selection>()
  private picking = false
  constructor(
    private readonly getEmployee: () => string | undefined,
    private readonly pick: (signal: AbortSignal, mode?: 'files' | 'folder') => Promise<readonly string[] | undefined>,
    private readonly maxBytes: number,
    private readonly lifetimeMs: number,
    private readonly readArchive?: (
      input: z.infer<typeof LibraryArchiveSelectionSchema> & { maxBytes: number },
      signal: AbortSignal,
    ) => Promise<unknown>,
  ) {}
  resetIdentity(): void {
    this.selections.clear()
  }
  close(): void {
    this.resetIdentity()
  }
  /** Resolve one native selection, upload receipt, or explicitly discarded selection.
   * @param method Allowlisted operation.
   * @param input Renderer IDs or Session event coordinates.
   * @param api Employee-authenticated client.
   * @param employee Captured employee.
   * @param signal Request and employee lifetime.
   * @returns Credential-free metadata; retries retain the same receipt and immutable bytes.
   */
  async invoke(
    method: string,
    input: Readonly<Record<string, unknown>>,
    api: DeepSeekHarnessApiClient,
    employee: string,
    signal: AbortSignal,
  ): Promise<unknown> {
    const check = () => {
      signal.throwIfAborted()
      if (this.getEmployee() !== employee) throw new ProductError('LIBRARY_ACCESS_REVOKED', 'Employee changed', false)
    }
    check()
    for (const [id, selection] of this.selections) {
      if (!selection.pending && Date.now() - selection.touchedAt > this.lifetimeMs) this.selections.delete(id)
    }
    if (method === 'library.files.upload.select' || method === 'library.files.archive.select') {
      const needsDialog = method === 'library.files.upload.select' && !('paths' in input)
      if (needsDialog) {
        if (this.picking) throw new ProductError('LIBRARY_PREVIEW_BUSY', 'File selection already open', true)
        this.picking = true
      }
      try {
        const limit = Math.min(this.maxBytes, await readLibraryUploadLimit(api, signal))
        const prepared: Selection[] = []
        const skipped: LibrarySkippedFile[] = []
        if (method === 'library.files.archive.select') {
          const value = LibraryArchiveSelectionSchema.parse(input)
          if (!this.readArchive) throw new ProductInternalError('Native result reading unavailable', 'PRODUCT_UNAVAILABLE')
          const rawArchive = await this.readArchive({ ...value, maxBytes: limit }, signal)
          const parsedArchive = z.object({ name: z.string().min(1).max(180), dataBase64: z.string() }).strict().safeParse(rawArchive)
          if (!parsedArchive.success) throw new ProductError('LIBRARY_FILE_INVALID', 'File name exceeds upload policy', false)
          const result = parsedArchive.data
          check()
          const bytes = decodeCanonicalBase64(result.dataBase64, limit)
          if (!bytes?.length) throw new ProductInternalError('Invalid native file snapshot', 'PRODUCT_INVALID_CONTENT')
          prepared.push({
            kind: 'FILE',
            name: basename(result.name),
            sizeBytes: bytes.byteLength,
            employee,
            source: { bytes },
            sourceSessionId: value.sessionId,
            pending: false,
            touchedAt: Date.now(),
          })
        } else {
          const selection = z.union([
            z.object({ mode: z.enum(['files', 'folder']).optional() }).strict(),
            z.object({ paths: z.array(z.string().min(1).refine(isAbsolute)).min(1) }).strict(),
          ]).parse(input)
          const paths = 'paths' in selection ? selection.paths : await this.pick(signal, selection.mode)
          check()
          if (paths === undefined) return []
          if (paths.length > LIBRARY_UPLOAD_LIMITS.files) throw new ProductError('LIBRARY_UPLOAD_TOO_MANY_FILES', 'Too many selected files', false)
          let directories = 0, files = 0
          const collect = async (path: string, folders: readonly string[] = []): Promise<void> => {
            check()
            const name = basename(path)
            if (SYSTEM_FILES.has(name)) return
            const info = await lstat(path)
            check()
            const skip = (reason: LibrarySkippedFile['reason']): void => {
              skipped.push({ kind: 'SKIPPED', path: [...folders, name].join('/'), reason })
            }
            if (!librarySelectionName.safeParse(name).success) { skip('NAME'); return }
            if (info.isDirectory()) {
              if (++directories > LIBRARY_UPLOAD_LIMITS.folders) throw new ProductError('LIBRARY_UPLOAD_TOO_MANY_FOLDERS', 'Too many selected folders', false)
              if (folders.length >= LIBRARY_UPLOAD_LIMITS.depth) throw new ProductError('LIBRARY_UPLOAD_TOO_DEEP', 'Folder nesting exceeds upload policy', false)
              prepared.push({ kind: 'FOLDER', name, sizeBytes: 0, employee,
                ...(folders.length ? { folders } : {}), source: { directory: true }, pending: false, touchedAt: Date.now() })
              for (const child of (await readdir(path)).sort()) await collect(join(path, child), [...folders, name])
              return
            }
            if (!info.isFile()) { skip('NOT_FILE'); return }
            if (info.size < 1) { skip('EMPTY'); return }
            if (info.size > limit) { skip('TOO_LARGE'); return }
            if (++files > LIBRARY_UPLOAD_LIMITS.files) throw new ProductError('LIBRARY_UPLOAD_TOO_MANY_FILES', 'Too many selected files', false)
            prepared.push({
              kind: 'FILE', name, sizeBytes: info.size, employee,
              ...(folders.length ? { folders } : {}),
              source: { path, mtimeMs: info.mtimeMs, ctimeMs: info.ctimeMs, dev: info.dev, ino: info.ino },
              pending: false, touchedAt: Date.now(),
            })
          }
          const roots = [...new Set(paths.map(path => resolve(path)))].filter((path, _index, all) => !all.some((root) => {
            if (root === path) return false
            const child = relative(root, path)
            return child !== '..' && !child.startsWith(`..${sep}`) && !isAbsolute(child)
          }))
          for (const path of roots) await collect(path)
        }
        check()
        const names = new Set<string>()
        for (const selection of prepared) {
          LibrarySelectionSchema.parse({ ...selection, selectionId: randomUUID() })
          const path = JSON.stringify([...selection.folders ?? [], selection.name].map(name => name.trim()))
          if (names.has(path)) throw new ProductError('LIBRARY_SELECTION_CONFLICT', 'Selected paths have the same destination', false)
          names.add(path)
        }
        const total = [...this.selections.values(), ...prepared].reduce((size, item) => size + item.sizeBytes, 0)
        if (this.selections.size + prepared.length > LIBRARY_UPLOAD_LIMITS.files + LIBRARY_UPLOAD_LIMITS.folders)
          throw new ProductError('LIBRARY_UPLOAD_TOO_MANY_FILES', 'Too many selected files', false)
        if (total > Math.min(this.maxBytes * 2, LIBRARY_UPLOAD_LIMITS.bytes))
          throw new ProductError('LIBRARY_UPLOAD_TOTAL_TOO_LARGE', 'Selection exceeds the total upload size', false)
        const issued = prepared.map((selection) => {
          const selectionId = randomUUID()
          this.selections.set(selectionId, selection)
          return { selectionId, kind: selection.kind, name: selection.name, sizeBytes: selection.sizeBytes,
            ...(selection.folders ? { folders: selection.folders } : {}) }
        })
        return [...issued, ...skipped]
      } finally {
        if (needsDialog) this.picking = false
      }
    }
    const selectionId = z.uuid().parse(input.selectionId),
      selection = this.selections.get(selectionId)
    if (!selection || selection.employee !== employee)
      throw new ProductError('LIBRARY_FILE_INVALID', 'File selection expired', false)
    selection.touchedAt = Date.now()
    if (method === 'library.files.upload.discard') {
      z.object({ selectionId: z.uuid() }).strict().parse(input)
      if (selection.pending) {
        selection.discardAfterPending = true
        return true
      }
      this.selections.delete(selectionId)
      return true
    }
    if (method !== 'library.files.upload') throw new ProductInternalError('Unsupported upload operation', 'PRODUCT_UNSUPPORTED_OPERATION')
    if ('directory' in selection.source) throw new ProductError('LIBRARY_FILE_INVALID', 'Directories use folder creation', false)
    const value = z
      .object({
        selectionId: z.uuid(),
        libraryId: z.uuid(),
        parentId: z.uuid().nullable(),
        key: z.string().regex(/^[A-Za-z0-9._~-]{16,128}$/u),
      })
      .strict()
      .parse(input)
    if (selection.pending) throw new ProductInternalError('Upload in progress', 'PRODUCT_CONFLICT')
    const fingerprint = JSON.stringify([value.libraryId, value.parentId, value.key])
    if (selection.fingerprint && selection.fingerprint !== fingerprint)
      throw new ProductError('IDEMPOTENCY_KEY_REUSED', 'Retry must keep the original destination', false)
    selection.fingerprint = fingerprint
    if (selection.receipt) return selection.receipt
    selection.pending = true
    try {
      const limit = Math.min(this.maxBytes, await readLibraryUploadLimit(api, signal))
      check()
      if (selection.sizeBytes > limit)
        throw new ProductError('LIBRARY_FILE_INVALID', 'File exceeds upload policy', false)
      let bytes: Uint8Array
      if ('bytes' in selection.source) bytes = selection.source.bytes
      else {
        const source = selection.source
        try {
          bytes = await readContentFile(source.path, limit, signal, { ...source, size: selection.sizeBytes })
        } catch (cause) {
          if (!(cause instanceof ContentFileReadError)) throw cause
          throw new ProductError('LIBRARY_FILE_INVALID', 'Selected file changed; select it again', false, [], { cause })
        }
        check()
      }
      const sha256 = createHash('sha256').update(bytes).digest('hex')
      if (selection.sha256 && selection.sha256 !== sha256)
        throw new ProductError('LIBRARY_FILE_INVALID', 'Selected file changed; select it again', false)
      selection.sha256 = sha256
      const form = new FormData()
      form.append('file', new Blob([bytes as Uint8Array<ArrayBuffer>]), selection.name)
      form.append('sha256', sha256)
      if (selection.sourceSessionId) form.append('sourceSessionId', selection.sourceSessionId)
      if (value.parentId !== null) form.append('parentId', value.parentId)
      const result = LibraryEntrySchema.parse(
        await api.request(`/api/v1/libraries/${value.libraryId}/files`, {
          method: 'POST',
          headers: { 'Idempotency-Key': value.key },
          body: form,
          signal,
        }),
      )
      check()
      if (
        this.selections.get(selectionId) !== selection ||
        result.libraryId !== value.libraryId ||
        result.sha256 !== sha256 ||
        result.parentId !== value.parentId ||
        result.sizeBytes !== bytes.byteLength ||
        result.name !== selection.name.trim()
      ) {
        throw new ProductError('INVALID_SERVER_RESPONSE', 'Upload receipt does not match the selected file', false)
      }
      selection.receipt = result
      return result
    } finally {
      selection.pending = false
      selection.touchedAt = Date.now()
      if (selection.discardAfterPending) this.selections.delete(selectionId)
    }
  }
}
