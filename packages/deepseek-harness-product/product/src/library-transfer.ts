/** Reader shared by the renderer and Host for main-owned library transfers. */
import { z } from 'zod'
import { ProductError } from './errors.ts'
import { isLibraryTransferId, LIBRARY_FILE_CHUNK_BYTES, type LibraryFileTransfer, type LibraryTransferId } from './protocol.ts'

const transferIdSchema = z.custom<LibraryTransferId>(isLibraryTransferId)
const transferSchema = z.object({
  transferId: transferIdSchema,
  fileName: z.string(),
  mediaType: z.string(),
  byteLength: z.number().int().nonnegative(),
  maxBytes: z.number().int().positive(),
  chunkSize: z.number().int().min(1).max(LIBRARY_FILE_CHUNK_BYTES),
  missingFonts: z.array(z.string()).optional(),
}).refine(value => value.byteLength <= value.maxBytes)

function invalidTransfer(message: string): ProductError {
  return new ProductError('INVALID_SERVER_RESPONSE', message)
}

/**
 * Extract a handle before validating the full descriptor, so malformed metadata still permits cleanup.
 * @param value Main response.
 * @returns The issued transfer id.
 */
export function libraryTransferHandle(value: unknown): LibraryTransferId {
  if (typeof value === 'object' && value !== null && 'transferId' in value && isLibraryTransferId(value.transferId)) {
    return value.transferId
  }
  throw invalidTransfer('Invalid library transfer handle')
}

/** Validate a file descriptor before reading chunks.
 * @param value Response from the main process.
 * @returns The bounded descriptor for the issued file.
 */
export function parseLibraryTransfer(value: unknown): LibraryFileTransfer {
  const result = transferSchema.safeParse(value)
  if (!result.success) throw invalidTransfer('Invalid library transfer descriptor')
  const { missingFonts, ...descriptor } = result.data
  return missingFonts === undefined ? descriptor : { ...descriptor, missingFonts }
}

interface LibraryTransferReader {
  read(id: LibraryTransferId, offset: number, signal: AbortSignal): Promise<unknown>
  decode(chunk: Record<string, unknown>, chunkSize: number): Uint8Array | undefined
  close(id: LibraryTransferId): Promise<unknown>
}

/** Report a failed close, preserving both errors when the transfer also failed.
 * @param cleanup Close failure.
 * @param failure Failure of the operation that owned the handle.
 * @returns The diagnostic reported to the preview caller.
 */
export function libraryTransferCleanupError(cleanup: unknown, failure?: { cause: unknown }): ProductError {
  return new ProductError('LIBRARY_PREVIEW_CLEANUP_FAILED',
    'Temporary preview file cleanup could not be confirmed. Restart the desktop app before retrying.', false, [],
    { cause: failure === undefined ? cleanup : /* plain-error: AggregateError keeps every failure of one cleanup. */ new AggregateError([failure.cause, cleanup], 'Preview operation and private-file cleanup failed') })
}

/**
 * Consume and release one main-issued read handle, including on cancellation or an invalid response.
 * @param value Raw descriptor from the open request.
 * @param transport Read, decode and close operations for this caller's IPC channel.
 * @param signal The read lifetime. Close has a separate lifetime.
 * @param maxBytes Optional smaller allowance reserved by the caller.
 * @returns Validated file bytes and renderer metadata.
 */
export async function readLibraryTransfer(value: unknown, transport: LibraryTransferReader,
  signal: AbortSignal, maxBytes?: number): Promise<{ data: Uint8Array<ArrayBuffer>; mediaType: string; missingFonts?: readonly string[] }> {
  const id = libraryTransferHandle(value)
  let failure: { cause: unknown } | undefined
  try {
    signal.throwIfAborted()
    const { byteLength, chunkSize, mediaType, missingFonts } = parseLibraryTransfer(value)
    if (maxBytes !== undefined && byteLength > maxBytes) {
      throw new ProductError('LIBRARY_PREVIEW_TOO_LARGE', 'Original file exceeds the reserved preview capacity')
    }
    const data = new Uint8Array(byteLength)
    for (let offset = 0; offset < byteLength;) {
      signal.throwIfAborted()
      const value = await transport.read(id, offset, signal)
      signal.throwIfAborted()
      const chunk = asRecord(value)
      if (chunk === undefined || chunk.offset !== offset) throw invalidTransfer('Invalid library transfer chunk')
      const bytes = transport.decode(chunk, chunkSize)
      if (bytes === undefined || bytes.byteLength === 0 || bytes.byteLength > chunkSize
        || offset + bytes.byteLength > byteLength || chunk.eof !== (offset + bytes.byteLength === byteLength)) {
        throw invalidTransfer('Invalid library transfer progress')
      }
      data.set(bytes, offset)
      offset += bytes.byteLength
    }
    return { data, mediaType, ...(missingFonts === undefined ? {} : { missingFonts }) }
  } catch (cause) {
    failure = { cause }
    throw cause
  } finally {
    try { await transport.close(id) }
    catch (cleanup) {
      throw libraryTransferCleanupError(cleanup, failure)
    }
    if (failure === undefined) signal.throwIfAborted()
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
