import { expect, it, vi } from 'vitest'
import { readLibraryTransfer } from '../src/library.ts'

const descriptor = { transferId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', fileName: 'note.txt', mediaType: 'text/plain',
  byteLength: 3, chunkSize: 2, maxBytes: 10 }
const fixture = () => ({
  read: vi.fn(async (_id: string, offset: number) => offset === 0
    ? { data: new Uint8Array([1, 2]), offset, eof: false }
    : { data: new Uint8Array([3]), offset, eof: true }),
  decode: ({ data }: Record<string, unknown>) => data instanceof Uint8Array ? data : undefined,
  close: vi.fn(async (_id: string) => {}),
})

it('validates ordered chunks and closes the handle before returning bytes', async () => {
  const transport = fixture()
  const signal = new AbortController().signal
  await expect(readLibraryTransfer(descriptor, transport, signal))
    .resolves.toEqual({ data: new Uint8Array([1, 2, 3]), mediaType: 'text/plain' })
  expect(transport.read.mock.calls.map(([, offset]) => offset)).toEqual([0, 2])
  expect(transport.close).toHaveBeenCalledExactlyOnceWith(descriptor.transferId)
})

it.each([{ byteLength: -1 }, { byteLength: 11 }, { chunkSize: 256 * 1024 + 1 }])(
  'closes a valid handle when its descriptor is invalid (%o)', async (extra) => {
    const transport = fixture()
    await expect(readLibraryTransfer({ ...descriptor, ...extra }, transport, new AbortController().signal))
      .rejects.toMatchObject({ code: 'INVALID_SERVER_RESPONSE' })
    expect(transport.read).not.toHaveBeenCalled()
    expect(transport.close).toHaveBeenCalledExactlyOnceWith(descriptor.transferId)
  },
)

it('rejects the original before allocation when the caller has a smaller reservation', async () => {
  const transport = fixture()
  await expect(readLibraryTransfer(descriptor, transport, new AbortController().signal, 2))
    .rejects.toMatchObject({ code: 'LIBRARY_PREVIEW_TOO_LARGE' })
  expect(transport.read).not.toHaveBeenCalled()
  expect(transport.close).toHaveBeenCalledExactlyOnceWith(descriptor.transferId)
})

it('stops reading on cancellation and awaits independent cleanup', async () => {
  const controller = new AbortController()
  const transport = fixture()
  transport.read.mockImplementationOnce(async () => {
    controller.abort()
    return { data: new Uint8Array([1, 2]), offset: 0, eof: false }
  })
  await expect(readLibraryTransfer(descriptor, transport, controller.signal)).rejects.toHaveProperty('name', 'AbortError')
  expect(transport.read).toHaveBeenCalledOnce()
  expect(transport.close).toHaveBeenCalledExactlyOnceWith(descriptor.transferId)
})

it('reports both bad progress and failed cleanup', async () => {
  const transport = fixture()
  const cleanup = new Error('close failed')
  transport.read.mockResolvedValueOnce({ data: new Uint8Array([1, 2]), offset: 0, eof: true })
  transport.close.mockRejectedValueOnce(cleanup)
  await expect(readLibraryTransfer(descriptor, transport, new AbortController().signal)).rejects.toMatchObject({
    code: 'LIBRARY_PREVIEW_CLEANUP_FAILED',
    cause: { errors: [expect.objectContaining({ code: 'INVALID_SERVER_RESPONSE' }), cleanup] },
  })
})
