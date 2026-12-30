/** Snapshot an explicitly selected native deliverable through the Session filesystem. */
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import type {} from '@deepseek-ai/dsh-fs'
import type {} from '@deepseek-ai/dsh-tool-present/types'
import { LibraryArchiveSelectionSchema } from '@deepseek-harness/product/library'
import { ProductInternalError } from '@deepseek-harness/product/errors'

const PresentedSchema = z.object({ files: z.array(z.unknown()) })
const PresentedFileSchema = z.object({ path: z.string().trim().min(1), description: z.string().optional() })

/** Resolve trusted event coordinates, never a renderer-supplied local path.
 * @param ctx Native Session query and read authority.
 * @param input Exact presented event and file index with main-owned byte cap.
 * @param signal Employee and request lifetime.
 * @returns Bounded immutable bytes for an explicit save-to-library operation.
 */
export async function readLibraryArchive(
  ctx: Context,
  input: Readonly<Record<string, unknown>>,
  signal: AbortSignal,
): Promise<{ name: string; dataBase64: string }> {
  const value = LibraryArchiveSelectionSchema.extend({
    maxBytes: z.number().int().positive().max(512 * 1024 * 1024),
  }).parse(input)
  const sessionId = brandString<SessionId>(value.sessionId),
    seq = value.seq as SessionSeq
  const { target } = await ctx.sessionQuery.readEvent({ sessionId, seq, before: 0, after: 0 }, signal)
  const presented = target.type === 'deliverables/presented' ? PresentedSchema.safeParse(target.data) : undefined
  const file = PresentedFileSchema.safeParse(presented?.data?.files[value.index]).data
  if (file === undefined) throw new ProductInternalError('The selected native result is unavailable', 'PRODUCT_UNAVAILABLE')
  const scope = await ctx.workspaceFiles.scopeOf(sessionId, signal)
  if (!scope?.roots.some(root => root.host.kind === 'local'))
    throw new ProductInternalError('Local workspace unavailable', 'PRODUCT_UNAVAILABLE')
  const location = { path: file.path }
  const before = await ctx.workspaceFiles.stat(scope, location, signal)
  if (before.bytes === undefined || before.bytes < 1)
    throw new ProductInternalError('The selected file is empty', 'PRODUCT_INVALID_CONTENT')
  if (before.bytes > value.maxBytes)
    throw new ProductInternalError('The selected file exceeds the upload policy', 'PRODUCT_LIMIT_REACHED')
  const source = await ctx.fs.resolve(before.absolutePath, { signal })
  const info = await ctx.fs.stat(source, signal)
  if (ctx.fs.processPath(source) !== before.absolutePath || info?.type !== 'file' || info.version !== before.version)
    throw new ProductInternalError('The result changed; save it again', 'PRODUCT_STALE_STATE')
  const data = await ctx.fs.readBytes(source, signal, before.bytes)
  signal.throwIfAborted()
  const after = await ctx.workspaceFiles.stat(scope, location, signal)
  if (after.absolutePath !== before.absolutePath || after.version !== before.version
    || after.bytes !== before.bytes || data.byteLength !== before.bytes)
    throw new ProductInternalError('The result changed; save it again', 'PRODUCT_STALE_STATE')
  signal.throwIfAborted()
  return { name: file.path.split(/[\\/]/u).at(-1) ?? file.path, dataBase64: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64') }
}
