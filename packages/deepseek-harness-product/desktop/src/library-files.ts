/** Employee-bound original files in private main-process storage. */
import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { chmod, copyFile, lstat, mkdir, mkdtemp, open, readdir, rm, unlink, type FileHandle } from 'node:fs/promises'
import { extname, join, parse } from 'node:path'
import { decodeCanonicalBase64, readLibraryEntry, recordLibraryAccess, waitForProductOperation, type DeepSeekHarnessApiClient } from '@deepseek-harness/product'
import { ProductInternalError, ProductError } from '@deepseek-harness/product/errors'
import { isLibraryResourceId, isLibraryTransferId, LIBRARY_FILE_CHUNK_BYTES, type LibraryFileChunk, type LibraryFileMethod, type LibraryFileTransfer, type LibraryTransferId, type ProductSession } from '@deepseek-harness/product/protocol'
import type { LibraryFilePolicy } from './library-file-policy.ts'
import { resolveDragFileName } from '@deepseek-ai/dsh-util-file-drag'
import { isOfficePreviewExtension } from '@deepseek-harness/product/library'

interface Identity { readonly libraryId: string; readonly entryId: string }
interface Source extends Identity {
  readonly filename: string
  readonly exportFilename: string
  readonly contentVersion: string
  readonly sizeBytes: number
}
interface Transfer {
  readonly id: LibraryTransferId
  readonly employeeId: string
  readonly source: Source
  readonly path: string
  readonly directory: string
  readonly handle: FileHandle
  readonly controller: AbortController
  readonly timer: ReturnType<typeof setTimeout>
  readonly limit: number
  readonly kind: 'preview' | 'rendered' | 'download'
  mediaType: string
  byteLength: number
  ready: boolean
  missingFonts?: readonly string[]
  writing: boolean
  /** Time of the latest confirmed server permission and version check. */
  authorizedAt: number
}

/** Native interactions stay in Electron main; paths never cross product IPC. */
export interface LibraryFilesOptions {
  readonly directory: string
  readonly policy: LibraryFilePolicy
  readonly getEmployeeId: () => string | undefined
  readonly renderOffice: (identity: Identity, signal: AbortSignal) => Promise<unknown>
  readonly saveDialog: (filename: string) => Promise<string | undefined>
  /** Choose the folder that receives several downloads. */
  readonly directoryDialog: () => Promise<string | undefined>
}

/** Own file transfers; originals match metadata and disk reads assemble complete ranges or fail on early EOF. */
export class LibraryFiles {
  private readonly entries = new Map<string, Transfer>()
  private readonly operations = new Set<Promise<unknown>>()
  private readonly removals = new Map<string, Promise<void>>()
  private readonly lifecycle = new AbortController()
  private initialization: Promise<void> | undefined
  private preparing = 0
  /** Latest folder chosen for several downloads; only its opaque ID leaves the main process. */
  private downloadDirectory: { readonly id: string; readonly employeeId: string; readonly path: string } | undefined

  constructor(private readonly options: LibraryFilesOptions) {}

  /** Remove abandoned owned temporary files before desktop startup completes. */
  async prepare(): Promise<void> {
    this.lifecycle.signal.throwIfAborted()
    this.initialization ??= this.initialize().catch((error: unknown) => {
      this.initialization = undefined
      throw error
    })
    await this.initialization
    this.lifecycle.signal.throwIfAborted()
  }

  /** Dispatch an allowlisted file operation after employee authentication.
   * @param method - Public operation or trusted Host-only conversion operation.
   * @param input - IDs and bounded chunk input; no arbitrary URLs or filesystem paths.
   * @param api - Main-owned authenticated API client.
   * @param session - Current authenticated employee.
   * @param signal - IPC caller cancellation.
   * @returns Credential-free descriptors, bounded bytes or native operation results.
   */
  invoke(method: LibraryFileMethod, input: Readonly<Record<string, unknown>>, api: DeepSeekHarnessApiClient,
    session: ProductSession, signal?: AbortSignal): Promise<unknown> {
    const lifetime = AbortSignal.any([this.lifecycle.signal, ...signal ? [signal] : []])
    const operation = this.dispatch(method, input, api, employee(session), lifetime)
    this.operations.add(operation)
    void operation.finally(() => this.operations.delete(operation)).catch(() => undefined)
    return operation
  }

  /** Invalidate prior transfers and join removals; report failures after every removal settles. */
  async resetIdentity(): Promise<void> {
    this.downloadDirectory = undefined
    const pending = [...this.removals.values(), ...[...this.entries.values()].map(entry => this.remove(entry))]
    const results = await Promise.allSettled(pending)
    const errors: unknown[] = []
    for (const result of results) if (result.status === 'rejected') errors.push(result.reason)
    if (errors.length > 0) throw /* plain-error: AggregateError keeps every failure of one cleanup. */ new AggregateError(errors, 'Library file cleanup failed')
  }

  /** Cancel and join owned work before reporting private-file cleanup failures. */
  async close(): Promise<void> {
    this.lifecycle.abort(new ProductInternalError('Library file transport closed', 'PRODUCT_CLOSED'))
    const [cleanup] = await Promise.allSettled([
      this.resetIdentity(),
      Promise.allSettled([...this.operations]),
      this.initialization?.catch(() => undefined),
    ])
    if (cleanup.status === 'rejected') throw cleanup.reason
  }

  private async dispatch(method: LibraryFileMethod, input: Readonly<Record<string, unknown>>, api: DeepSeekHarnessApiClient,
    employeeId: string, signal: AbortSignal): Promise<unknown> {
    signal.throwIfAborted()
    if (method === 'library.files.preview.close') {
      only(input, ['transferId'])
      const id = transferId(input.transferId)
      const entry = this.entries.get(id)
      if (entry !== undefined) {
        this.checkEmployee(entry, employeeId)
        await this.remove(entry)
      }
      return { closed: true }
    }
    if (method === 'library.files.preview.open') {
      only(input, ['libraryId', 'entryId', 'rendered', 'attachment', 'sha256'])
      if (input.rendered !== undefined && typeof input.rendered !== 'boolean') invalid()
      if (input.attachment !== undefined && typeof input.attachment !== 'boolean') invalid()
      if (input.sha256 !== undefined && (typeof input.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(input.sha256))) invalid()
      const identity = ids(input)
      const source = await this.authorize(api, identity, employeeId, signal)
      if (input.sha256 !== undefined && input.sha256 !== source.contentVersion) throw new ProductError('LIBRARY_PREVIEW_SOURCE_CHANGED', 'Selected file changed', true)
      if (input.rendered === true) {
        if (!office(source.filename)) throw new ProductError('LIBRARY_PREVIEW_UNAVAILABLE', 'Office preview requires an Office file', false)
        const result = await this.options.renderOffice(identity, signal)
        if (typeof result !== 'object' || result === null || !('transferId' in result)) invalid()
        const entry = this.lookup(transferId(result.transferId), employeeId)
        try {
          if (entry.kind !== 'rendered' || !entry.ready || entry.source.libraryId !== identity.libraryId
            || entry.source.entryId !== identity.entryId || entry.source.contentVersion !== source.contentVersion) {
            throw new ProductError('LIBRARY_PREVIEW_SOURCE_CHANGED', 'The converted file does not match the requested original', true)
          }
          await this.reauthorize(entry, api, employeeId, signal)
          signal.throwIfAborted()
          return descriptor(entry)
        }
        catch (cause) { await this.remove(entry); throw cause }
      }
      return descriptor(await this.original(api, source, employeeId, input.attachment === true, signal))
    }
    if (method === 'library.files.download.directory') {
      only(input, [])
      const path = await waitForProductOperation(() => this.options.directoryDialog(), signal)
      signal.throwIfAborted()
      this.currentEmployee(employeeId)
      if (path === undefined) return { cancelled: true }
      this.downloadDirectory = { id: randomUUID(), employeeId, path }
      return { cancelled: false, directoryId: this.downloadDirectory.id }
    }
    if (method === 'library.files.download') {
      only(input, ['libraryId', 'entryId', 'sha256', 'directoryId'])
      const directory = this.downloadDirectory
      if (input.directoryId !== undefined && (directory?.id !== input.directoryId || directory.employeeId !== employeeId)) {
        throw new ProductError('LIBRARY_DOWNLOAD_DIRECTORY_EXPIRED', 'Choose the download folder again', false)
      }
      const source = await this.authorize(api, ids(input), employeeId, signal)
      if (input.sha256 !== undefined && input.sha256 !== source.contentVersion) {
        throw new ProductError('LIBRARY_PREVIEW_SOURCE_CHANGED', 'Selected file changed', true)
      }
      const entry = await this.original(api, source, employeeId, true, signal)
      try {
        const destination = input.directoryId === undefined
          ? await waitForProductOperation(() => this.options.saveDialog(entry.source.exportFilename), signal) : undefined
        signal.throwIfAborted()
        if (input.directoryId === undefined && destination === undefined) return { cancelled: true }
        await this.reauthorize(entry, api, employeeId, signal)
        const acknowledged = await recordLibraryAccess(api, source, signal)
        signal.throwIfAborted()
        if (this.options.getEmployeeId() !== employeeId) throw new ProductError('LIBRARY_ACCESS_REVOKED', 'Employee changed', false)
        if (!acknowledged) throw new ProductError('INVALID_SERVER_RESPONSE', 'File access was not acknowledged', true)
        if (destination !== undefined) await copyFile(entry.path, destination)
        else if (directory !== undefined) await copyWithoutReplacing(entry.path, directory.path, entry.source.exportFilename)
        return { cancelled: false }
      } finally {
        await this.remove(entry)
      }
    }
    if (method === 'runtime.library.preview.write.open') {
      only(input, ['libraryId', 'entryId'])
      const source = await this.authorize(api, ids(input), employeeId, signal)
      if (!office(source.filename)) invalid()
      if (source.sizeBytes > Math.min(this.options.policy.previewMaxBytes, this.options.policy.officeInputMaxBytes)) tooLarge()
      return descriptor(await this.create(source, employeeId, this.options.policy.officeOutputMaxBytes, 'application/pdf', 'rendered', signal))
    }
    if (method === 'runtime.library.preview.write.append') only(input, ['transferId', 'offset', 'dataBase64'])
    else only(input, method === 'runtime.library.preview.write.commit' ? ['transferId', 'missingFonts'] : ['transferId', 'offset'])
    const entry = this.lookup(transferId(input.transferId), employeeId)
    const lifetime = AbortSignal.any([signal, entry.controller.signal])
    try {
      if (this.accessCheckDue(method, input.offset, entry)) await this.reauthorize(entry, api, employeeId, lifetime)
      if (method === 'runtime.library.preview.write.append') {
        const offset = position(input.offset)
        const data = decodeCanonicalBase64(input.dataBase64, LIBRARY_FILE_CHUNK_BYTES)
        if (!data?.length) invalid()
        if (entry.ready || entry.mediaType !== 'application/pdf' || entry.writing || offset !== entry.byteLength) invalid()
        if (entry.byteLength + data.length > entry.limit) tooLarge()
        entry.writing = true
        try {
          let written = 0
          while (written < data.length) {
            const result = await entry.handle.write(data, written, data.length - written, offset + written)
            if (result.bytesWritten === 0) throw new ProductError('LIBRARY_PREVIEW_FAILED', 'Temporary file could not be written', true)
            written += result.bytesWritten
          }
          entry.byteLength += data.length
        }
        finally { entry.writing = false }
        lifetime.throwIfAborted()
        return { offset: entry.byteLength }
      }
      if (method === 'runtime.library.preview.write.commit') {
        if (entry.ready || entry.writing || entry.byteLength === 0 || entry.mediaType !== 'application/pdf') invalid()
        if (input.missingFonts !== undefined && (!Array.isArray(input.missingFonts) || input.missingFonts.length > 256
          || input.missingFonts.some(font => typeof font !== 'string' || font.length > 256))) invalid()
        if (Array.isArray(input.missingFonts)) entry.missingFonts = input.missingFonts as string[]
        if (entry.byteLength < 5) throw new ProductError('LIBRARY_PREVIEW_INVALID', 'Invalid rendered PDF', false)
        const signature = await readBytes(entry.handle, 0, 5, lifetime)
        if (signature.toString('ascii') !== '%PDF-') throw new ProductError('LIBRARY_PREVIEW_INVALID', 'Invalid rendered PDF', false)
        entry.ready = true
        lifetime.throwIfAborted()
        return descriptor(entry)
      }
      if (!entry.ready) invalid()
      const offset = position(input.offset)
      if (offset > entry.byteLength) invalid()
      const bytes = await readBytes(entry.handle, offset, Math.min(LIBRARY_FILE_CHUNK_BYTES, entry.byteLength - offset), lifetime)
      lifetime.throwIfAborted()
      const data = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      const chunk: LibraryFileChunk = { data, offset, eof: offset + data.length === entry.byteLength }
      return method === 'runtime.library.preview.readChunk'
        ? { dataBase64: bytes.toString('base64'), offset: chunk.offset, eof: chunk.eof } : chunk
    } catch (cause) { await this.remove(entry); throw cause }
  }

  private previewLimit(filename: string): number {
    const { previewMaxBytes, spreadsheetMaxBytes, officeInputMaxBytes } = this.options.policy
    const ext = extname(filename).toLowerCase()
    if (ext === '.xlsx' || ext === '.xls') return Math.min(previewMaxBytes, spreadsheetMaxBytes)
    return office(filename) ? Math.min(previewMaxBytes, officeInputMaxBytes) : previewMaxBytes
  }
  private async original(api: DeepSeekHarnessApiClient, source: Source, employeeId: string,
    download: boolean, signal: AbortSignal): Promise<Transfer> {
    const maximum = download ? this.options.policy.downloadMaxBytes : this.previewLimit(source.filename)
    if (source.sizeBytes > maximum) tooLarge()
    const entry = await this.create(source, employeeId, maximum, 'application/octet-stream', download ? 'download' : 'preview', signal)
    const lifetime = AbortSignal.any([signal, entry.controller.signal])
    try {
      const digest = createHash('sha256')
      const result = await api.streamBytes(`/api/v1/libraries/${source.libraryId}/entries/${source.entryId}/content?sha256=${source.contentVersion}`,
        maximum, async (data) => { digest.update(data); await entry.handle.writeFile(data); lifetime.throwIfAborted() },
        lifetime, this.options.policy.fileRequestTimeoutMs)
      if (result.byteLength !== source.sizeBytes || digest.digest('hex') !== source.contentVersion) {
        throw new ProductError('LIBRARY_PREVIEW_SOURCE_CHANGED', 'The original file size does not match its metadata; reopen the file', true)
      }
      entry.mediaType = result.mediaType
      entry.byteLength = result.byteLength
      await this.reauthorize(entry, api, employeeId, lifetime)
      entry.ready = true
      return entry
    } catch (cause) { await this.remove(entry); throw cause }
  }

  private async authorize(api: DeepSeekHarnessApiClient, identity: Identity, employeeId: string, signal: AbortSignal): Promise<Source> {
    this.currentEmployee(employeeId)
    const metadata = await readLibraryEntry(api, identity, signal)
    signal.throwIfAborted()
    this.currentEmployee(employeeId)
    if (metadata.kind !== 'FILE' || metadata.sha256 === null) {
      throw new ProductError('INVALID_SERVER_RESPONSE', 'Invalid file identity', false)
    }
    return { ...identity, filename: metadata.name, exportFilename: resolveDragFileName({ name: metadata.name, mediaType: '' }),
      contentVersion: metadata.sha256, sizeBytes: metadata.sizeBytes }
  }

  private async reauthorize(entry: Transfer, api: DeepSeekHarnessApiClient, employeeId: string, signal: AbortSignal): Promise<void> {
    this.checkEmployee(entry, employeeId)
    const source = await this.authorize(api, entry.source, employeeId, signal)
    if (source.contentVersion !== entry.source.contentVersion || source.filename !== entry.source.filename
      || source.sizeBytes !== entry.source.sizeBytes
      || source.exportFilename !== entry.source.exportFilename) {
      throw new ProductError('LIBRARY_PREVIEW_SOURCE_CHANGED', 'The original file changed; reopen the preview', true)
    }
    const limit = entry.kind === 'download' ? this.options.policy.downloadMaxBytes : this.options.policy.previewMaxBytes
    const transferred = entry.kind === 'rendered' ? 0 : entry.byteLength
    if (Math.max(source.sizeBytes, transferred) > limit) tooLarge()
    entry.authorizedAt = Date.now()
  }
  /** Opening, completing and long transfers check the server; chunks in between rely on the local identity check. */
  private accessCheckDue(method: LibraryFileMethod, offset: unknown, entry: Transfer): boolean {
    if (method === 'runtime.library.preview.write.commit') return true
    if (Date.now() - entry.authorizedAt >= this.options.policy.accessCheckIntervalMs) return true
    return method !== 'runtime.library.preview.write.append'
      && typeof offset === 'number' && offset + LIBRARY_FILE_CHUNK_BYTES >= entry.byteLength
  }
  private currentEmployee(employeeId: string): void {
    if (this.options.getEmployeeId() !== employeeId) throw new ProductError('LIBRARY_ACCESS_DENIED', 'Employee identity changed', false)
  }
  private checkEmployee(entry: Transfer, employeeId: string): void {
    this.currentEmployee(employeeId)
    if (entry.employeeId !== employeeId) throw new ProductError('LIBRARY_ACCESS_DENIED', 'File belongs to another employee', false)
  }
  private lookup(id: LibraryTransferId, employeeId: string): Transfer {
    const entry = this.entries.get(id)
    if (entry === undefined) throw new ProductError('LIBRARY_PREVIEW_EXPIRED', 'Reopen the file preview', true)
    this.checkEmployee(entry, employeeId)
    return entry
  }
  private async create(source: Source, employeeId: string, limit: number, mediaType: string, kind: Transfer['kind'], signal: AbortSignal): Promise<Transfer> {
    await this.prepare()
    signal.throwIfAborted()
    if (this.entries.size + this.preparing >= this.options.policy.maxTransfers) throw new ProductError('LIBRARY_PREVIEW_BUSY', 'Too many files are open; close a preview and retry', true)
    this.preparing += 1
    let directory: string | undefined
    let handle: FileHandle | undefined
    try {
      directory = await mkdtemp(join(this.options.directory, 'transfer-'))
      const path = join(directory, source.exportFilename)
      handle = await open(path, 'wx+', 0o600)
      signal.throwIfAborted()
      const id = randomUUID() as LibraryTransferId
      const timer = setTimeout(() => {
        const entry = this.entries.get(id)
        if (entry !== undefined) void this.remove(entry).catch(() => undefined)
      }, this.options.policy.transferLifetimeMs)
      timer.unref()
      const entry: Transfer = { id, employeeId, source, directory, path, handle, timer, limit, mediaType, kind,
        controller: new AbortController(), byteLength: 0, ready: false, writing: false, authorizedAt: Date.now() }
      this.entries.set(id, entry)
      return entry
    } catch (cause) {
      try { await handle?.close() }
      finally { if (directory !== undefined) await rm(directory, { recursive: true, force: true }) }
      throw cause
    }
    finally { this.preparing -= 1 }
  }
  private async initialize(): Promise<void> {
    await mkdir(this.options.directory, { recursive: true, mode: 0o700 })
    const root = await lstat(this.options.directory)
    if (root.isSymbolicLink() || !root.isDirectory()) throw new ProductError('LIBRARY_PREVIEW_FAILED', 'Private file storage is unavailable', false)
    await chmod(this.options.directory, 0o700)
    for (const name of await readdir(this.options.directory)) {
      if (!/^transfer-[A-Za-z0-9]+$/u.test(name)) continue
      const path = join(this.options.directory, name)
      const info = await lstat(path)
      if (info.isSymbolicLink()) await unlink(path)
      else if (info.isDirectory()) await rm(path, { recursive: true, force: true })
    }
  }
  private remove(entry: Transfer): Promise<void> {
    if (this.entries.get(entry.id) !== entry) return this.removals.get(entry.id) ?? Promise.resolve()
    this.entries.delete(entry.id)
    clearTimeout(entry.timer)
    entry.controller.abort(new ProductInternalError('Library file handle closed', 'PRODUCT_CLOSED'))
    const pending = (async () => {
      try { await entry.handle.close() }
      finally { await rm(entry.directory, { recursive: true, force: true }) }
    })()
    this.removals.set(entry.id, pending)
    void pending.finally(() => this.removals.delete(entry.id)).catch(() => undefined)
    return pending
  }
}

/** Add a number to the filename while the folder already holds that name. */
async function copyWithoutReplacing(source: string, directory: string, filename: string): Promise<void> {
  const { name, ext } = parse(filename)
  for (let copy = 0; ; copy++) {
    try {
      await copyFile(source, join(directory, copy === 0 ? filename : `${name} (${copy})${ext}`), constants.COPYFILE_EXCL)
      return
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error
    }
  }
}

async function readBytes(handle: FileHandle, offset: number, length: number, signal: AbortSignal): Promise<Buffer> {
  const bytes = Buffer.alloc(length)
  let read = 0
  while (read < length) {
    signal.throwIfAborted()
    const result = await handle.read(bytes, read, length - read, offset + read)
    signal.throwIfAborted()
    if (result.bytesRead === 0) throw new ProductError('LIBRARY_PREVIEW_FAILED', 'Temporary file became unavailable', true)
    read += result.bytesRead
  }
  return bytes
}

function descriptor(entry: Transfer): LibraryFileTransfer {
  return { transferId: entry.id, fileName: entry.source.exportFilename, mediaType: entry.mediaType, byteLength: entry.byteLength,
    maxBytes: entry.limit, chunkSize: LIBRARY_FILE_CHUNK_BYTES,
    ...entry.missingFonts === undefined ? {} : { missingFonts: entry.missingFonts } }
}
function employee(session: ProductSession): string {
  if (!session.authenticated || !session.employeeId) throw new ProductError('LIBRARY_ACCESS_DENIED', 'Authenticated employee is required', false)
  return session.employeeId
}
function only(input: Readonly<Record<string, unknown>>, fields: readonly string[]): void {
  if (Object.keys(input).some(key => !fields.includes(key))) invalid()
}
function ids(input: Readonly<Record<string, unknown>>): Identity {
  if (!id(input.libraryId) || !id(input.entryId)) invalid()
  return { libraryId: input.libraryId, entryId: input.entryId }
}
const id = isLibraryResourceId
function transferId(value: unknown): LibraryTransferId {
  if (!isLibraryTransferId(value)) invalid()
  return value
}
function position(value: unknown): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) invalid(); return value }
function office(filename: string): boolean { return isOfficePreviewExtension(extname(filename).slice(1).toLowerCase()) }
function invalid(): never { throw new ProductError('LIBRARY_REQUEST_INVALID', 'Invalid file transfer request', false) }
function tooLarge(): never { throw new ProductError('LIBRARY_PREVIEW_TOO_LARGE', 'File exceeds the configured size limit', false) }
