/** Bounded reads and atomic installation of immutable content files. */
import { constants, promises as fs, type Stats } from 'node:fs'
import { randomUUID } from 'node:crypto'
import * as treeFs from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { COMPANY_CONTENT_MAX_BYTES, COMPANY_CONTENT_MAX_FILES, COMPANY_CONTENT_MAX_PATH_LENGTH } from './content-paths.ts'
import { ProductInternalError } from './errors.ts'

/** Resource read failures whose codes are localized by the receiving content module. */
export class ContentFileReadError extends HarnessError {
  /** Stable failure code, without local filesystem paths. */
  declare readonly code: 'error.contentFile.invalid' | 'error.contentFile.tooLarge' | 'error.contentFile.changed'

  constructor(reason: 'invalid' | 'tooLarge' | 'changed') {
    super({
      invalid: 'Select a regular resource file.',
      tooLarge: 'The resource file exceeds the size limit.',
      changed: 'The resource file changed during reading. Try again.',
    }[reason], `error.contentFile.${reason}`)
  }
}

/** Read one regular file without following a final symbolic link or buffering subsequent growth.
 * @param path Local resource path already selected by the content module.
 * @param maxBytes Inclusive limit for the complete file.
 * @param signal Checked before and after opening, applied to the stream and checked before returning.
 * @param selected File identity and timestamps captured by a previous selection.
 * @returns Complete bytes; replaced files, changed size, modification or change times,
 * invalid files and size limits reject with ContentFileReadError.
 * All outcomes close the handle.
 */
export async function readContentFile(path: string, maxBytes: number, signal?: AbortSignal,
  selected?: Pick<Stats, 'dev' | 'ino' | 'size' | 'mtimeMs' | 'ctimeMs'>): Promise<Buffer> {
  signal?.throwIfAborted()
  const entry = await fs.lstat(path)
  signal?.throwIfAborted()
  if (!entry.isFile() || entry.isSymbolicLink()) throw new ContentFileReadError('invalid')
  const handle = await fs.open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    signal?.throwIfAborted()
    const info = await handle.stat()
    signal?.throwIfAborted()
    if (!info.isFile()) throw new ContentFileReadError('invalid')
    if (info.dev !== entry.dev || info.ino !== entry.ino) throw new ContentFileReadError('changed')
    if (selected && (info.dev !== selected.dev || info.ino !== selected.ino || info.size !== selected.size
      || info.mtimeMs !== selected.mtimeMs || info.ctimeMs !== selected.ctimeMs)) throw new ContentFileReadError('changed')
    if (info.size > maxBytes) throw new ContentFileReadError('tooLarge')
    // The inclusive end allows one probe byte beyond the initial size.
    const stream = handle.createReadStream({ start: 0, end: info.size, autoClose: false, ...signal ? { signal } : {} })
    const chunks: Buffer[] = []
    let length = 0
    for await (const chunk of stream as AsyncIterable<Buffer>) {
      signal?.throwIfAborted()
      length += chunk.byteLength
      if (length > info.size) throw new ContentFileReadError('changed')
      chunks.push(chunk)
    }
    signal?.throwIfAborted()
    if (length !== info.size) throw new ContentFileReadError('changed')
    const after = await handle.stat()
    signal?.throwIfAborted()
    if (after.size !== info.size || after.mtimeMs !== info.mtimeMs || after.ctimeMs !== info.ctimeMs)
      throw new ContentFileReadError('changed')
    return Buffer.concat(chunks, length)
  } finally { await handle.close() }
}

/** Match a filesystem error against a system code.
 * @param error Filesystem failure.
 * @param code Expected system error code.
 * @returns Whether the code matches.
 */
export function hasFileCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code
}

/** Check an owned directory before accessing cached content.
 * @param path Owned content directory.
 * @param create Create the directory if missing.
 */
export async function contentDirectory(path: string, create = false): Promise<void> {
  if (create) {
    try { await treeFs.mkdir(path, { mode: 0o700 }) }
    catch (error) { if (!hasFileCode(error, 'EEXIST')) throw error }
  }
  const info = await treeFs.lstat(path)
  if (!info.isDirectory() || info.isSymbolicLink()) throw new ProductInternalError('内容缓存路径不安全', 'PRODUCT_INVALID_CONTENT')
}

/** Check for a version directory entry.
 * @param path Version directory.
 * @returns Whether the entry exists, including invalid entries.
 */
export async function contentExists(path: string): Promise<boolean> {
  try { await treeFs.lstat(path); return true }
  catch (error) { if (hasFileCode(error, 'ENOENT')) return false; throw error }
}

/** Describe files and metadata relative to a content version directory. */
interface ContentTree {
  readonly metadata?: string
  readonly directories?: readonly string[]
}

/**
 * Publish one complete immutable directory and verify any existing winner.
 * @param target Destination under an owned directory.
 * @param input Validated relative file paths and encoded data, with optional cache metadata.
 * @param verify Validates the existing version before reuse.
 * @param signal Optional cancellation of staging operations.
 */
export async function installContentTree(target: string, input: {
  readonly files: Readonly<Record<string, string>>
  readonly directories?: readonly string[]
} & ({ metadata: string; document: string } | { metadata?: never; document?: never }),
verify: () => Promise<unknown>, signal?: AbortSignal): Promise<void> {
  signal?.throwIfAborted()
  if (await contentExists(target)) { await verify(); return }
  const staging = join(dirname(target), `.staging-${randomUUID()}`)
  await treeFs.mkdir(staging, { mode: 0o700 })
  try {
    for (const directory of input.directories ?? []) await treeFs.mkdir(join(staging, directory), { mode: 0o700 })
    for (const [relative, encoded] of Object.entries(input.files)) {
      signal?.throwIfAborted()
      const path = join(staging, relative)
      await treeFs.mkdir(dirname(path), { recursive: true, mode: 0o700 })
      await treeFs.writeFile(path, Buffer.from(encoded, 'base64'), { flag: 'wx', mode: 0o600, signal })
    }
    if (input.metadata !== undefined) await treeFs.writeFile(join(staging, input.metadata), input.document, { flag: 'wx', mode: 0o600, signal })
    signal?.throwIfAborted()
    try {
      await treeFs.rename(staging, target)
      return
    }
    catch (error) {
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].some(code => hasFileCode(error, code)) || !await contentExists(target)) throw error
      await verify()
    }
  } catch (error) {
    try { await treeFs.rm(staging, { recursive: true, force: true }) }
    catch (cleanup) { throw /* plain-error: AggregateError keeps every failure of one cleanup. */ new AggregateError([error, cleanup], '内容写入失败，且暂存目录未清理', { cause: error }) }
    throw error
  }
  await treeFs.rm(staging, { recursive: true, force: true })
}

/**
 * Inspect a bounded immutable tree and return its inventory for digest validation.
 * @param root Owned version directory.
 * @param tree For installed caches, verify declared directories and read the separate metadata file.
 * @param signal Optional cancellation.
 * @returns Exactly the inventoried regular files and the metadata document.
 */
export async function readContentTree(root: string, tree?: ContentTree, signal?: AbortSignal): Promise<{
  files: Record<string, string>
  metadata: unknown
}> {
  const paths = ['']
  const directories = new Set<string>()
  const files = Object.create(null) as Record<string, string>
  let bytes = 0, count = 0
  let metadata: unknown
  const maxEntries = COMPANY_CONTENT_MAX_FILES * Math.ceil(COMPANY_CONTENT_MAX_PATH_LENGTH / 2) + 3
  const visit = async (relative: string): Promise<void> => {
    signal?.throwIfAborted()
    if (relative.length > COMPANY_CONTENT_MAX_PATH_LENGTH) throw new ProductInternalError('内容缓存路径过长', 'PRODUCT_LIMIT_REACHED')
    const path = join(root, relative)
    const info = await treeFs.lstat(path)
    if (info.isSymbolicLink()) throw new ProductInternalError('内容缓存路径不安全', 'PRODUCT_INVALID_CONTENT')
    if (info.isDirectory() && relative !== tree?.metadata) {
      if (tree) directories.add(relative)
      for (const child of await treeFs.readdir(path)) {
        if (paths.length >= maxEntries) throw new ProductInternalError('内容缓存条目过多', 'PRODUCT_LIMIT_REACHED')
        paths.push(relative ? `${relative}/${child}` : child)
      }
      return
    }
    if (!info.isFile() || !relative) throw new ProductInternalError('内容缓存文件损坏', 'PRODUCT_INVALID_CONTENT')
    if (relative === tree?.metadata) {
      metadata = JSON.parse((await readContentFile(path, 512 * 1024, signal)).toString('utf8'))
      return
    }
    bytes += info.size
    if (++count > COMPANY_CONTENT_MAX_FILES || bytes > COMPANY_CONTENT_MAX_BYTES) throw new ProductInternalError('内容缓存文件超限', 'PRODUCT_LIMIT_REACHED')
    const data = await readContentFile(path, info.size, signal, info)
    files[relative] = data.toString('base64')
  }
  for (let index = 0; index < paths.length;) {
    const batch = paths.slice(index, index + 8)
    index += batch.length
    const results = await Promise.allSettled(batch.map(visit))
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }
  signal?.throwIfAborted()
  if (!tree) return { files, metadata }
  const expected = new Set(['', ...(tree.directories ?? [])])
  for (const path of Object.keys(files)) {
    const parts = path.split('/')
    for (let index = 1; index < parts.length; index++) expected.add(parts.slice(0, index).join('/'))
  }
  if (directories.size !== expected.size || [...directories].some(path => !expected.has(path))) {
    throw new ProductInternalError('内容缓存已损坏，包含未知或缺失目录', 'PRODUCT_INVALID_CONTENT')
  }
  return { files, metadata }
}
