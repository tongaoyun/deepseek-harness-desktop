import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished, vi } from 'vitest'
import { readLibraryArchive } from '../src/library-archive.ts'

function fixture() {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const bytes = Buffer.from('中文模板 {{literal}}\u0000')
  const target = { type: 'deliverables/presented', data: { turn: 1, callId: 'call', files: [{ path: 'exports/中文模板.bin' }] } }
  const readEvent = vi.fn(async () => ({ session: { cwd: '/workspace' }, target }))
  const stat = vi.fn(async () => ({ absolutePath: '/workspace/exports/中文模板.bin', version: 'v1', bytes: bytes.length }))
  const path = '/workspace/exports/中文模板.bin'
  const resolve = vi.fn(async () => ({ displayPath: path }))
  const fileStat = vi.fn(async () => ({ type: 'file', version: 'v1' }))
  const readBytes = vi.fn(async () => bytes)
  ctx.provide('sessionQuery', { readEvent })
  const scope = { sessionId: 'session', roots: [{ host: { kind: 'local' }, rootDir: '/workspace' }] }
  const scopeOf = vi.fn(async (): Promise<typeof scope | undefined> => scope)
  ctx.provide('workspaceFiles', { stat, scopeOf })
  ctx.provide('fs', { resolve, processPath: () => path, stat: fileStat, readBytes })
  const input = { sessionId: 'session', seq: 3, index: 0, maxBytes: 1024 }
  return { ctx, input, bytes, target, readEvent, stat, readBytes, fileStat, resolve, path, scopeOf, scope }
}

it('stops before file access without a workspace scope', async () => {
  const f = fixture()
  f.scopeOf.mockResolvedValueOnce(undefined)
  await expect(readLibraryArchive(f.ctx, f.input, new AbortController().signal)).rejects.toThrow('unavailable')
  expect(f.stat).not.toHaveBeenCalled()
})

it('archives exact native deliverable bytes using trusted event coordinates and Session file authority', async () => {
  const f = fixture(), signal = new AbortController().signal
  const result = await readLibraryArchive(f.ctx, f.input, signal)
  expect(result.name).toBe('中文模板.bin')
  expect(Buffer.from(result.dataBase64, 'base64')).toEqual(f.bytes)
  expect(f.readEvent).toHaveBeenCalledWith({ sessionId: 'session', seq: 3, before: 0, after: 0 }, signal)
  expect(f.stat).toHaveBeenCalledTimes(2)
  expect(f.scopeOf).toHaveBeenCalledWith('session', signal)
  expect(f.stat).toHaveBeenCalledWith(f.scope, { path: 'exports/中文模板.bin' }, signal)
  expect(f.resolve).toHaveBeenCalledWith(f.path, { signal })
  expect(f.readBytes).toHaveBeenCalledExactlyOnceWith({ displayPath: f.path }, signal, f.bytes.length)
})

it('rejects renderer paths, non-deliverable events and absent file indices before reading files', async () => {
  const f = fixture(), signal = new AbortController().signal
  await expect(readLibraryArchive(f.ctx, { ...f.input, path: '/private/file' }, signal)).rejects.toThrow()
  expect(f.readEvent).not.toHaveBeenCalled()
  await expect(readLibraryArchive(f.ctx, { ...f.input, index: 2 }, signal)).rejects.toThrow('unavailable')
  f.target.type = 'message'
  await expect(readLibraryArchive(f.ctx, f.input, signal)).rejects.toThrow('unavailable')
  expect(f.stat).not.toHaveBeenCalled()
})

it('rejects oversize and changing files rather than archiving a partial version', async () => {
  const f = fixture(), signal = new AbortController().signal
  await expect(readLibraryArchive(f.ctx, { ...f.input, maxBytes: 1 }, signal)).rejects.toThrow('upload policy')
  expect(f.readBytes).not.toHaveBeenCalled()
  f.stat.mockResolvedValueOnce({ absolutePath: '/workspace/exports/中文模板.bin', version: 'v1', bytes: f.bytes.length })
    .mockResolvedValueOnce({ absolutePath: '/workspace/exports/中文模板.bin', version: 'v2', bytes: f.bytes.length })
  await expect(readLibraryArchive(f.ctx, f.input, signal)).rejects.toThrow('changed')
})

it('rejects a replaced target before reading and refuses a short snapshot', async () => {
  const f = fixture(), signal = new AbortController().signal
  f.fileStat.mockResolvedValueOnce({ type: 'file', version: 'v2' })
  await expect(readLibraryArchive(f.ctx, f.input, signal)).rejects.toThrow('changed')
  expect(f.readBytes).not.toHaveBeenCalled()
  f.readBytes.mockResolvedValueOnce(f.bytes.subarray(1))
  await expect(readLibraryArchive(f.ctx, f.input, signal)).rejects.toThrow('changed')
})

it('stops reading after employee cancellation', async () => {
  const f = fixture(), owner = new AbortController()
  f.readBytes.mockImplementationOnce(async () => {
    owner.abort(new Error('employee changed'))
    return f.bytes
  })
  await expect(readLibraryArchive(f.ctx, f.input, owner.signal)).rejects.toThrow('employee changed')
  expect(f.readBytes).toHaveBeenCalledOnce()
})
