// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { zh } from '../src/locales.ts'
import { CompanySubmissions } from '../src/client/CompanySubmissions.tsx'

const t = makeTranslate(zh, commonZh)
const item = (id: string, status: string, reviewNote = '') => ({ id, name: `内容 ${id}`, resourceKey: `experts/${id}`, status, reviewNote,
  submittedAt: '2026-12-20T01:00:00Z', reviewedAt: null, files: null, catalog: {} })
const page = (data: readonly unknown[], pageIndex = 1, totalCount = data.length) =>
  ({ data, pageIndex, pageSize: 20, totalCount, totalPages: Math.ceil(totalCount / 20) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
function fixture(read: (page: number) => Promise<unknown>) {
  let notify: ((event: unknown) => void) | undefined, open = () => {}
  vi.stubGlobal('deepseekHarnessProduct', {
    invoke: async (method: string, input: { page: number }) => ({ ok: true,
      result: method === 'auth.getSession' ? { authenticated: true, employeeId: 'alice' } : await read(input.page) }),
    cancel: vi.fn(), subscribe: (next: typeof notify) => { notify = next; return () => {} },
  })
  render(<CompanySubmissions t={t} subscribeSubmissions={(listener) => { open = listener; return () => {} }} />)
  return { open: () => { act(() => { open() }) }, notify: (event: unknown) => { act(() => { notify?.(event) }) } }
}

it('shows each review result with its note and moves between pages', async () => {
  const f = fixture(async index => index === 1
    ? page([item('a', 'SUBMITTED'), item('b', 'PUBLISHED'), item('c', 'REJECTED', '请补充说明')], 1, 21)
    : page([item('d', 'PUBLISHED')], 2, 21))
  expect(screen.queryByRole('dialog')).toBeNull()
  f.open()
  const rows = within(await screen.findByRole('list', { name: zh.submissionsTitle })).getAllByRole('listitem')
  expect(rows.map(row => row.textContent)).toEqual([
    expect.stringContaining(zh.submissionPending), expect.stringContaining(zh.submissionPublished),
    expect.stringMatching(/未通过.*审核意见：请补充说明/),
  ])
  fireEvent.click(screen.getByRole('button', { name: zh.libraryNext }))
  await screen.findByText('内容 d')
})

it('retries a failed read and closes when the employee changes', async () => {
  let failed = true
  const f = fixture(async () => { if (failed) throw new Error('offline'); return page([]) })
  f.open()
  await screen.findByRole('alert')
  failed = false
  fireEvent.click(screen.getByRole('button', { name: zh.retry }))
  await screen.findByText(zh.submissionsEmpty)
  await waitFor(() => { expect(screen.queryByRole('alert')).toBeNull() })
  f.notify({ type: 'session.changed', payload: { authenticated: true, employeeId: 'bob' } })
  expect(screen.queryByRole('dialog')).toBeNull()
})
