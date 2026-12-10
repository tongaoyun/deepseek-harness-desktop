/** Snapshot an explicitly selected native deliverable through the Session filesystem. */
import type { Context } from '@deepseek-ai/cordis'
import { z } from 'zod'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-api-workspace-files'
import type {} from '@deepseek-ai/dsh-fs'
import { LibraryArchiveSelectionSchema } from '@deepseek-harness/product/library'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import { isPresentedData, isPresentedFile, basename } from '@deepseek-ai/dsh-client-ui-deliverables/src/presented.ts'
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
  const { target, session } = await ctx.sessionQuery.readEvent({ sessionId, seq, before: 0, after: 0 }, signal)
  const file =
    target.type === 'deliverables/presented' && isPresentedData(target.data)
      ? target.data.files[value.index]
      : undefined
  if (!isPresentedFile(file)) throw new Error('The selected native result is unavailable')
  const scope = { sessionId, workspaceRoot: session.cwd ?? ctx.sandboxPolicy.workspaceRoot }
  const before = await ctx.workspaceFiles.stat(scope, file.path, signal)
  if (before.bytes === undefined || before.bytes < 1 || before.bytes > value.maxBytes)
    throw new Error('The selected file exceeds the upload policy')
  const source = await ctx.fs.resolve(before.absolutePath, { signal })
  const info = await ctx.fs.stat(source, signal)
  if (ctx.fs.processPath(source) !== before.absolutePath || info?.type !== 'file' || info.version !== before.version)
    throw new Error('The result changed; save it again')
  const data = await ctx.fs.readBytes(source, signal, before.bytes)
  signal.throwIfAborted()
  const after = await ctx.workspaceFiles.stat(scope, file.path, signal)
  if (after.absolutePath !== before.absolutePath || after.version !== before.version
    || after.bytes !== before.bytes || data.byteLength !== before.bytes)
    throw new Error('The result changed; save it again')
  signal.throwIfAborted()
  return { name: basename(file.path), dataBase64: Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString('base64') }
}
