// @vitest-environment jsdom
/** Several selected entries settle one by one and only failed ones are retried. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { ProductError } from '@deepseek-harness/product/errors'
import type { FileTreeInput } from '@deepseek-ai/dsh-client-ui-sidebar-files/src/client/FileTree.tsx'
import { LibraryHome } from '../src/client/LibraryHome.tsx'
import { zh } from '../src/locales.ts'

// Load the shared select from source, as the product bundle does.
vi.mock('@deepseek-harness/product-experts/client', () =>
  vi.importActual('../../../deepseek-harness-product/experts/src/client/category-select.tsx'))
vi.mock('../src/client/LibrarySidebar.tsx', () => ({
  LibrarySidebar: (props: { onView: (view: 'mine') => void }) => <button onClick={() => { props.onView('mine') }}>打开我的资料</button>,
}))

const t = makeTranslate(zh, commonZh)
const now = '2026-12-20T01:00:00Z', directoryId = '99999999-9999-4999-8999-999999999999'
const library = { id: '11111111-1111-4111-8111-111111111111', name: '个人资料', scope: 'PERSONAL', ownerId: 'alice', companyId: 'company',
  role: 'OWNER', canManage: true, version: 1, createdAt: now, updatedAt: now }
const entry = (digit: string, name: string, kind = 'FILE', libraryId = library.id) => ({
  id: `${digit.repeat(8)}-2222-4222-8222-222222222222`, libraryId, parentId: null, name, kind,
  sha256: kind === 'FILE' ? digit.repeat(64) : null, mediaType: kind === 'FILE' ? 'text/markdown' : null,
  sizeBytes: kind === 'FILE' ? 12 : 0, version: 3, createdAt: now, updatedAt: now })
const folder = entry('a', '归档', 'FOLDER'), first = entry('b', '一.md'), second = entry('c', '二.md')
const page = (data: readonly unknown[]) => ({ data, pageIndex: 1, pageSize: 20, totalCount: data.length, totalPages: data.length ? 1 : 0 })
const recent = (value: typeof first, canManage = true) =>
  ({ entry: value, libraryName: '资料库', canManage, lastAccessedAt: now, sourceKind: 'UPLOAD', sourceSessionId: null })
/** Stand in for the official folder tree. */
const folderTree: React.ComponentProps<typeof LibraryHome>['renderFactorySlot'] = (_name, props) => {
  const { entries, onToggle } = props as FileTreeInput
  return entries?.map(row => <button key={row.path} onClick={() => { onToggle(row, true) }}>{row.name}</button>)
}
type Input = Record<string, unknown>
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
function fixture(
  files: readonly unknown[] = [recent(first), recent(second)],
  write: (method: string, input: Input) => Promise<unknown> = async () => true,
) {
  const calls: [string, Input][] = []
  vi.stubGlobal('deepseekHarnessProduct', {
    invoke: async (method: string, input: Input) => {
      calls.push([method, input])
      const read = async () => {
        if (method === 'library.get' || method === 'library.personal.ensure') return library
        if (method === 'library.files.list') return page(input.category === 'media' ? [] : files)
        if (method === 'library.entries.list') return page(input.view === 'folders' ? [folder] : [folder, first, second])
        if (method === 'library.files.download.directory') return { cancelled: false, directoryId }
        return write(method, input)
      }
      return { ok: true, result: await read() }
    },
    cancel: vi.fn(), subscribe: () => () => {},
  })
  render(<LibraryHome t={t} renderFactorySlot={folderTree} startLibraryCreation={() => {}} />)
  return { calls, of: (method: string) => calls.filter(([name]) => name === method).map(([, input]) => input) }
}
const pick = async (name: string) => { fireEvent.click(await screen.findByRole('checkbox', { name: `${zh.libraryChoose}: ${name}` })) }
const actions = () => within(screen.getByRole('group', { name: zh.libraryBatchActions }))

it('deletes files before folders, keeps a failed item with its reason and retries it alone', async () => {
  let blocked = true
  const f = fixture(undefined, async (method, input) => {
    if (method === 'library.entries.delete' && input.entryId === second.id && blocked) throw new ProductError('LIBRARY_CONFLICT', 'Changed', true)
    return true
  })
  fireEvent.click(screen.getByRole('button', { name: '打开我的资料' }))
  await pick('归档')
  fireEvent.click(screen.getByRole('checkbox', { name: zh.librarySelectionCount.replace('{count}', '1') }))
  fireEvent.click(actions().getByRole('button', { name: zh.deleteResource }))
  const dialog = await screen.findByRole('dialog')
  expect(dialog.textContent).toContain('确定删除所选的 3 项吗？删除后无法恢复。')
  expect(f.of('library.entries.delete')).toEqual([])
  fireEvent.click(within(dialog).getByRole('button', { name: zh.deleteResource }))
  await within(dialog).findByRole('alert')
  expect(f.of('library.entries.delete').map(input => input.entryId)).toEqual([first.id, second.id, folder.id])
  expect(within(dialog).getAllByRole('listitem').map(item => item.textContent)).toEqual([expect.stringContaining('二.md')])
  const lists = f.of('library.entries.list').length
  blocked = false
  await waitFor(() => { expect(within(dialog).getByRole('button', { name: zh.deleteResource }).getAttribute('aria-disabled')).toBe('false') })
  fireEvent.click(within(dialog).getByRole('button', { name: zh.deleteResource }))
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  expect(f.of('library.entries.delete')).toHaveLength(4)
  expect(f.of('library.entries.delete').at(-1)).toEqual({ libraryId: library.id, entryId: second.id, version: 3 })
  await waitFor(() => { expect(f.of('library.entries.list').length).toBeGreaterThan(lists) })
  expect(screen.queryByRole('group', { name: zh.libraryBatchActions })).toBeNull()
})

it('moves the selection into a chosen folder', async () => {
  const f = fixture()
  await pick('一.md'); await pick('二.md')
  fireEvent.click(actions().getByRole('button', { name: zh.libraryMove }))
  const dialog = await screen.findByRole('dialog')
  const move = within(dialog).getByRole('button', { name: zh.libraryMove })
  await within(dialog).findByRole('button', { name: '归档' })
  expect(move.getAttribute('aria-disabled')).toBe('true')
  fireEvent.click(within(dialog).getByRole('button', { name: '归档' }))
  await waitFor(() => { expect(move.getAttribute('aria-disabled')).toBe('false') })
  fireEvent.click(move)
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  expect(f.of('library.entries.update')).toEqual([first, second].map(value =>
    ({ libraryId: library.id, entryId: value.id, name: value.name, parentId: folder.id, version: 3 })))
})

it('downloads files into one folder chosen once and stops when cancelled', async () => {
  const gate = Promise.withResolvers<unknown>()
  const f = fixture(undefined, async (method, input) =>
    method === 'library.files.download' && input.entryId === second.id ? gate.promise : { cancelled: false })
  await pick('一.md'); await pick('二.md')
  fireEvent.click(actions().getByRole('button', { name: zh.libraryBatchDownload }))
  const dialog = await screen.findByRole('dialog')
  fireEvent.click(within(dialog).getByRole('button', { name: zh.libraryDownloadChoose }))
  await waitFor(() => { expect(f.of('library.files.download')).toHaveLength(2) })
  expect(f.of('library.files.download.directory')).toHaveLength(1)
  expect(f.of('library.files.download').map(input => input.directoryId)).toEqual([directoryId, directoryId])
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: t('cancel') })) })
  expect(within(dialog).getAllByRole('listitem').map(item => item.textContent)).toEqual(['二.md'])
  expect(within(dialog).queryByRole('alert')).toBeNull()
  gate.resolve({ cancelled: false })
})

it('explains why items of other libraries or without permission cannot be moved or deleted', async () => {
  fixture([recent(first), recent({ ...second, libraryId: '77777777-7777-4777-8777-777777777777' }), recent(entry('d', '只读.md'), false)])
  await pick('一.md'); await pick('二.md')
  const move = actions().getByRole('button', { name: zh.libraryMove })
  expect([move.getAttribute('aria-disabled'), move.title]).toEqual(['true', zh.libraryBatchMoveOneLibrary])
  await pick('二.md'); await pick('只读.md')
  const remove = actions().getByRole('button', { name: zh.deleteResource })
  expect([remove.getAttribute('aria-disabled'), remove.title]).toEqual(['true', zh.libraryBatchForbidden])
  fireEvent.click(remove)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('filters and sorts recent files, keeping the filters when nothing matches and dropping the selection', async () => {
  const f = fixture()
  await pick('一.md')
  fireEvent.click(screen.getByRole('button', { name: zh.libraryClearSelection }))
  fireEvent.click(screen.getByRole('button', { name: zh.librarySort }))
  fireEvent.click(screen.getByRole('menuitem', { name: /名称/ }))
  await waitFor(() => { expect(f.of('library.files.list').at(-1)).toMatchObject({ sort: 'name', direction: 'asc', category: 'all' }) })
  fireEvent.click(screen.getByRole('button', { name: zh.libraryType }))
  fireEvent.click(screen.getByRole('menuitem', { name: zh.libraryTypeMedia }))
  await screen.findByText(zh.libraryNoMatches)
  expect(f.of('library.files.list').at(-1)).toMatchObject({ sort: 'name', category: 'media' })
  expect(screen.getByRole('button', { name: zh.libraryType })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: '打开我的资料' }))
  await screen.findByRole('checkbox', { name: /归档/ })
  expect(screen.queryByRole('button', { name: zh.librarySort })).toBeNull()
})
