/** File export naming, browser transfer token type, and native byte-or-resource requests. */
import mime from 'mime'
import type { Branded } from '@deepseek-ai/dsh-brand'

/** Browser transfer token type; original bytes stay with the application owner. */
export const FILE_DRAG_TOKEN_TYPE = 'application/x-dsh-file'

/** Opaque preparation identity, minted and resolved only by the desktop main process. */
export type FileDragHandle = Branded<'FileDragHandle'>

/** Caller-minted identity for cancelling a native preparation before it returns a handle. */
export type FileDragRequestId = Branded<'FileDragRequestId'>

/** Caller-supplied export naming, shared by Web and Desktop. */
export interface DragFileName {
  readonly name?: string | undefined
  readonly mediaType: string
  readonly outputExtension?: string | undefined
}

/** Native preparation copies bytes or asks the Host to authorize borrowing a resource. */
export type DesktopFileSource = DragFileName & (
  | { readonly kind: 'bytes'; readonly bytes: Uint8Array }
  | { readonly kind: 'resource'; readonly address: string; readonly sha256?: string; readonly size?: number }
)

/** Native file operations; no request accepts a raw renderer filesystem path. */
export interface DesktopFileDrag {
  /**
   * @param source - bytes or a verifiable resource.
   * @param requestId - cancellation identity.
   * @returns a handle, or undefined if the resource needs a byte copy.
   */
  prepare(this: void, source: DesktopFileSource, requestId: FileDragRequestId): Promise<FileDragHandle | undefined>
  /** Cancel unfinished preparation and release its unused resources. @param requestId - preparation identity. */
  cancel(this: void, requestId: FileDragRequestId): void
  /** @param handle - prepared file. @returns whether the OS accepted the drag. */
  start(this: void, handle: FileDragHandle): Promise<boolean>
  /** Release unused preparation; OS-delivered temporary files receive a bounded read grace period. @param handle - prepared file. */
  release(this: void, handle: FileDragHandle): void
}

/**
 * Resolve one platform-safe export filename. Explicit suffix wins; compatible suffixes survive.
 * A known conflicting suffix is replaced from MIME; unknown MIME never rejects a supplied name.
 * @param request - caller name, declared content type, and optional explicit suffix.
 * @param maxBytes - UTF-8 filename budget, including the suffix (64 to 255 bytes).
 * @returns cleaned filename, with MIME-derived suffix only when needed.
 */
export function resolveDragFileName(request: DragFileName, maxBytes = 255): string {
  if (!Number.isInteger(maxBytes) || maxBytes < 64 || maxBytes > 255) throw new RangeError('Invalid export filename byte limit')
  const { name = 'file', mediaType, outputExtension } = request
  let clean = name.replace(/[<>:"/\\|?*\x00-\x1f\x7f]/gu, '_').replace(/^[. ]+|[. ]+$/gu, '') || 'file'
  const dot = clean.lastIndexOf('.')
  const suffix = dot < 0 ? '' : clean.slice(dot + 1)
  const declared = mediaType.replace(/;.*$/su, '').trim().toLowerCase()
  const preferred = mime.getExtension(declared)
  const explicit = outputExtension?.replace(/^\./u, '').replace(/[^a-z\d_-]/giu, '')
  const compatible = mime.getAllExtensions(declared)?.has(suffix.toLowerCase()) === true
  const extension = explicit || (suffix === '' || (preferred !== null && !compatible) ? preferred : suffix)
  if (extension) clean = `${dot < 0 ? clean : clean.slice(0, dot)}.${extension}`
  const finalDot = clean.lastIndexOf('.')
  const tail = finalDot < 0 ? '' : clean.slice(finalDot)
  const encoder = new TextEncoder()
  const truncate = (value: string, bytes: number): string => {
    let result = ''
    for (const character of value) {
      const length = encoder.encode(character).length
      if (length > bytes) break
      result += character
      bytes -= length
    }
    return result
  }
  const extensionTail = truncate(tail, 32)
  const stem = finalDot < 0 ? clean : clean.slice(0, finalDot)
  const budget = maxBytes - encoder.encode(extensionTail).length
  const nameWithSuffix = (prefix: string) =>
    `${prefix}${truncate(stem, budget - prefix.length)}${extensionTail}`.replace(/[. ]+$/u, '')
  const filename = nameWithSuffix('')
  const device = /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/iu
  return device.test(filename) ? nameWithSuffix('_') : filename
}
