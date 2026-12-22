import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { DeepSeekHarnessApiClient } from '@deepseek-harness/product'
import { LIBRARY_FILE_CHUNK_BYTES, type LibraryFileChunk, type LibraryFileTransfer } from '@deepseek-harness/product/protocol'
import { LibraryFiles } from '../src/library-files.ts'
import { libraryFilePolicySchema, type LibraryFilePolicy } from '../src/library-file-policy.ts'
const libraryId = '11111111-1111-4111-8111-111111111111'
const entryId = '22222222-2222-4222-8222-222222222222'
const bytes = Buffer.from('中文资料 {{literal}}')
const sha256 = createHash('sha256').update(bytes).digest('hex')
async function fixture(policy: Partial<LibraryFilePolicy> = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'library-files-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  let employee = 'alice'
  let destination: string | undefined, folder: string | undefined
  let accessed = 0, checked = 0
  let content: Buffer = bytes
  const metadata = { id: entryId, libraryId, parentId: null, name: '中文资料.md', kind: 'FILE', sha256,
    mediaType: 'text/markdown', sizeBytes: bytes.length, version: 1,
    createdAt: '2026-11-13T01:00:00Z', updatedAt: '2026-11-13T01:00:00Z' }
  const api = new DeepSeekHarnessApiClient({ baseUrl: 'https://product.test', getSessionToken: () => 'token', fetch: async (input) => {
    if ((input instanceof Request ? input.url : String(input)).endsWith('/access')) { accessed++; return Response.json({ success: true, data: true }) }
    if ((input instanceof Request ? input.url : String(input)).includes('/content?')) return new Response(Uint8Array.from(content), { headers: { 'Content-Type': 'text/markdown' } })
    checked++
    return Response.json({ success: true, data: metadata })
  } })
  onTestFinished(() =>{  api.close() })
  const files = new LibraryFiles({ directory,
    policy: libraryFilePolicySchema.parse({ previewMaxBytes: 4, downloadMaxBytes: 1024, ...policy }),
    getEmployeeId: () => employee, renderOffice: async () => { throw new Error('Not Office') },
    saveDialog: async () => destination, directoryDialog: async () => folder })
  onTestFinished(() => files.close())
  const invoke = (method: Parameters<LibraryFiles['invoke']>[0], input = {}) => files.invoke(method, input, api,
    { authenticated: true, employeeId: 'alice' })
  return { directory, files, invoke, metadata, get accessed() { return accessed }, get checked() { return checked }, downloadTo: (value: string) => { destination = value }, downloadInto: (value: string) => { folder = value }, replace: (value: Buffer) => { content = value }, switchEmployee: () => { employee = 'bob' } }
}
it('retries a failed private directory setup without reinitializing a closed transport', async () => {
  const { files, directory } = await fixture()
  await rm(directory, { recursive: true })
  await writeFile(directory, 'unavailable')
  const attempts = await Promise.allSettled([files.prepare(), files.prepare()])
  expect(attempts.map(result => result.status)).toEqual(['rejected', 'rejected'])
  await rm(directory)
  await files.prepare()
  expect(await readdir(directory)).toEqual([])
  await files.close()
  await expect(files.prepare()).rejects.toThrow('Library file transport closed')
})

it('admits a complete attachment under its download policy and closes its private transfer', async () => {
  const f = await fixture()
  await expect(f.invoke('library.files.preview.open', { libraryId, entryId })).rejects.toMatchObject({ code: 'LIBRARY_PREVIEW_TOO_LARGE' })
  const transfer = await f.invoke('library.files.preview.open', { libraryId, entryId, attachment: true, sha256 }) as LibraryFileTransfer
  const chunk = await f.invoke('library.files.preview.read', { transferId: transfer.transferId, offset: 0 }) as LibraryFileChunk
  expect(Buffer.from(chunk.data)).toEqual(bytes)
  expect(chunk.eof).toBe(true)
  await f.invoke('library.files.preview.close', { transferId: transfer.transferId })
  expect(await readdir(f.directory)).toEqual([])
})
it.each(['digest', 'length'] as const)('rejects a mismatched %s and removes incomplete bytes', async (mismatch) => {
  const f = await fixture()
  f.replace(mismatch === 'digest' ? Buffer.alloc(bytes.length, 65) : bytes.subarray(1))
  await expect(f.invoke('library.files.preview.open', { libraryId, entryId, attachment: true, sha256 }))
    .rejects.toMatchObject({ code: 'LIBRARY_PREVIEW_SOURCE_CHANGED' })
  expect(await readdir(f.directory)).toEqual([])
})
it('revokes an open transfer when the employee changes or its exact source changes', async () => {
  const f = await fixture()
  const transfer = await f.invoke('library.files.preview.open', { libraryId, entryId, attachment: true, sha256 }) as LibraryFileTransfer
  f.metadata.sha256 = 'b'.repeat(64)
  await expect(f.invoke('library.files.preview.read', { transferId: transfer.transferId, offset: 0 }))
    .rejects.toMatchObject({ code: 'LIBRARY_PREVIEW_SOURCE_CHANGED' })
  expect(await readdir(f.directory)).toEqual([])
  f.metadata.sha256 = sha256
  const next = await f.invoke('library.files.preview.open', { libraryId, entryId, attachment: true, sha256 }) as LibraryFileTransfer
  f.switchEmployee()
  await expect(f.invoke('library.files.preview.read', { transferId: next.transferId, offset: 0 }))
    .rejects.toMatchObject({ code: 'LIBRARY_ACCESS_DENIED' })
  await f.files.resetIdentity()
  expect(await readdir(f.directory)).toEqual([])
})

it.each([[60_000, 3], [1, 7]])('checks a multi-chunk file when opening, after %i ms and at its end', async (accessCheckIntervalMs, expected) => {
  const f = await fixture({ downloadMaxBytes: 2 * 1024 * 1024, accessCheckIntervalMs })
  const large = Buffer.alloc(LIBRARY_FILE_CHUNK_BYTES * 5, 1), digest = createHash('sha256').update(large).digest('hex')
  f.replace(large); f.metadata.sha256 = digest; f.metadata.sizeBytes = large.length
  const transfer = await f.invoke('library.files.preview.open', { libraryId, entryId, attachment: true, sha256: digest }) as LibraryFileTransfer
  for (let offset = 0; offset < large.length;) {
    await new Promise(resolve => setTimeout(resolve, 3))
    const chunk = await f.invoke('library.files.preview.read', { transferId: transfer.transferId, offset }) as LibraryFileChunk
    offset += chunk.data.length
  }
  expect(f.checked).toBe(expected)
})

it('stops a transfer at the next chunk after the employee changes', async () => {
  const f = await fixture({ downloadMaxBytes: 2 * 1024 * 1024 })
  const large = Buffer.alloc(LIBRARY_FILE_CHUNK_BYTES * 3, 1), digest = createHash('sha256').update(large).digest('hex')
  f.replace(large); f.metadata.sha256 = digest; f.metadata.sizeBytes = large.length
  const transfer = await f.invoke('library.files.preview.open', { libraryId, entryId, attachment: true, sha256: digest }) as LibraryFileTransfer
  await f.invoke('library.files.preview.read', { transferId: transfer.transferId, offset: 0 })
  f.switchEmployee()
  await expect(f.invoke('library.files.preview.read', { transferId: transfer.transferId, offset: LIBRARY_FILE_CHUNK_BYTES }))
    .rejects.toMatchObject({ code: 'LIBRARY_ACCESS_DENIED' })
})

it('checks the selected version, clears cancelled downloads, and records access only for an accepted save', async () => {
  const f = await fixture()
  await expect(f.invoke('library.files.download', { libraryId, entryId, sha256: 'b'.repeat(64) }))
    .rejects.toMatchObject({ code: 'LIBRARY_PREVIEW_SOURCE_CHANGED' })
  await expect(f.invoke('library.files.download', { libraryId, entryId, sha256 })).resolves.toEqual({ cancelled: true })
  expect(await readdir(f.directory)).toEqual([])
  expect(f.accessed).toBe(0)
  const destination = join(f.directory, 'saved.md')
  f.downloadTo(destination)
  await expect(f.invoke('library.files.download', { libraryId, entryId, sha256 })).resolves.toEqual({ cancelled: false })
  expect(await readFile(destination)).toEqual(bytes)
  expect(f.accessed).toBe(1)
})

it('saves several downloads into one chosen folder without replacing files or exposing its path', async () => {
  const f = await fixture()
  await expect(f.invoke('library.files.download.directory')).resolves.toEqual({ cancelled: true })
  const folder = await mkdtemp(join(tmpdir(), 'library-downloads-'))
  onTestFinished(() => rm(folder, { recursive: true, force: true }))
  await writeFile(join(folder, '中文资料.md'), 'existing')
  f.downloadInto(folder)
  const chosen = await f.invoke('library.files.download.directory') as { directoryId: string }
  expect(JSON.stringify(chosen)).not.toContain(folder)
  const input = { libraryId, entryId, sha256, directoryId: chosen.directoryId }
  await expect(f.invoke('library.files.download', input)).resolves.toEqual({ cancelled: false })
  await expect(f.invoke('library.files.download', input)).resolves.toEqual({ cancelled: false })
  expect((await readdir(folder)).sort()).toEqual(['中文资料 (1).md', '中文资料 (2).md', '中文资料.md'])
  expect(await readFile(join(folder, '中文资料.md'), 'utf8')).toBe('existing')
  expect(await readFile(join(folder, '中文资料 (2).md'))).toEqual(bytes)
  await f.files.resetIdentity()
  await expect(f.invoke('library.files.download', input)).rejects.toMatchObject({ code: 'LIBRARY_DOWNLOAD_DIRECTORY_EXPIRED' })
})
