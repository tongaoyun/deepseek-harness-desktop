// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { zh } from '../src/locales.ts'
import { LibraryTrash } from '../src/client/LibraryTrash.tsx'

const t = makeTranslate(zh, commonZh)
const libraryId = '11111111-1111-4111-8111-111111111111', entryId = '22222222-2222-4222-8222-222222222222'
const time = '2026-12-01T01:00:00Z'
const library = { id: libraryId, name: '团队', scope: 'TEAM', ownerId: 'alice', companyId: 'company', role: 'OWNER',
  canManage: true, version: 1, createdAt: time, updatedAt: time } as const
const item = { entry: { id: entryId, libraryId, parentId: null, name: '合同', kind: 'FOLDER', mediaType: null, sizeBytes: 0,
  sha256: null, version: 3, createdAt: time, updatedAt: time }, deletedBy: 'Alice', deletedAt: time, expiresAt: '2026-12-31T01:00:00Z' }
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function fixture(change: () => Promise<unknown>) {
  let data = [item]
  const read = vi.fn(async (method: string, _input: unknown): Promise<unknown> => {
    if (method === 'library.trash.list') return { data, pageIndex: 1, pageSize: 20, totalCount: data.length, totalPages: data.length }
    const result = await change()
    data = []
    return result
  })
  vi.stubGlobal('deepseekHarnessProduct', {
    invoke: async (method: string, input: unknown) => ({ ok: true, result: await read(method, input) }),
    cancel: vi.fn(), subscribe: () => () => {},
  })
  const onClose = vi.fn()
  render(<LibraryTrash library={library} t={t} onClose={onClose} />)
  return { read, onClose }
}
const close = () => screen.getAllByRole('button', { name: '关闭' }).at(-1)!

it('restores an item and tells the library page to reload', async () => {
  const { read, onClose } = fixture(async () => item.entry)
  expect((await screen.findByRole('listitem')).textContent).toContain('Alice 删除于')
  fireEvent.click(screen.getByRole('button', { name: '恢复 合同' }))
  await screen.findByText(zh.libraryTrashEmpty)
  expect(read).toHaveBeenCalledWith('library.trash.restore', { libraryId, entryId, version: 3 })
  fireEvent.click(close())
  expect(onClose).toHaveBeenCalledWith(true)
})

it('asks before deleting permanently', async () => {
  const { read, onClose } = fixture(async () => true)
  fireEvent.click(await screen.findByRole('button', { name: '彻底删除 合同' }))
  screen.getByText('确定彻底删除“合同”吗？删除后无法恢复。')
  expect(read).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: '取消' }))
  fireEvent.click(screen.getByRole('button', { name: '彻底删除 合同' }))
  fireEvent.click(screen.getByRole('button', { name: '彻底删除' }))
  await screen.findByText(zh.libraryTrashEmpty)
  expect(read).toHaveBeenCalledWith('library.trash.delete', { libraryId, entryId, version: 3 })
  fireEvent.click(close())
  expect(onClose).toHaveBeenCalledWith(false)
})

it('keeps the item when restoring fails', async () => {
  fixture(async () => { throw new Error('offline') })
  fireEvent.click(await screen.findByRole('button', { name: '恢复 合同' }))
  expect((await screen.findByRole('alert')).textContent).toContain(zh.libraryTrashFailed)
  await waitFor(() => { expect(screen.getByRole('button', { name: '恢复 合同' }).getAttribute('aria-disabled')).toBe('false') })
})
