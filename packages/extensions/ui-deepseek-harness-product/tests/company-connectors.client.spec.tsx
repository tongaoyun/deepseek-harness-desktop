// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { zh } from '../src/locales.ts'
import { CompanyConnectors } from '../src/client/CompanyConnectors.tsx'

const t = makeTranslate(zh, commonZh)
const IDS: Record<string, string> = { ERP: 'erp', 邮箱: 'mail', 旧系统: 'legacy' }
const connector = (name: string, state: string, revocable = false) => ({ id: IDS[name], name, summary: `${name} 说明`, state, revocable, tools: ['查询店铺', '创建草稿'] })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function fixture(invoke: (method: string, input: unknown) => Promise<unknown>) {
  const calls = vi.fn(async (method: string, input: unknown) => ({ ok: true,
    result: method === 'auth.getSession' ? { authenticated: true, employeeId: 'a' } : await invoke(method, input) }))
  let notify!: (event: unknown) => void
  vi.stubGlobal('deepseekHarnessProduct', { invoke: calls, cancel: vi.fn(),
    subscribe: (listener: typeof notify) => { notify = listener; return () => {} } })
  function Tab() {
    const [page, setPage] = useState<string>()
    return <CompanyConnectors t={t} page={page} openPage={setPage} />
  }
  render(<Tab />)
  return { calls, notify: (event: unknown) => { act(() => { notify(event) }) } }
}

it('shows availability and lets the employee authorize, then rereads when the window regains focus', async () => {
  let authorized = false
  const { calls } = fixture(async (method) => {
    if (method !== 'connectors.list') return true
    return [connector('ERP', 'ready'), connector('邮箱', authorized ? 'ready' : 'authorize', authorized), connector('旧系统', 'unavailable')]
  })
  const rows = within(await screen.findByRole('list', { name: zh.connectorsTitle })).getAllByRole('listitem')
  expect(rows.map(row => row.textContent)).toEqual([
    expect.stringContaining('可用'), expect.stringContaining('需授权'), expect.stringContaining('不可用')])
  expect(screen.getAllByRole('button', { name: /授权/u })).toHaveLength(1)

  fireEvent.click(screen.getByRole('button', { name: '授权 邮箱' }))
  await screen.findByText(zh.connectorAuthorizing)
  expect(calls).toHaveBeenCalledWith('connectors.authorize', { id: 'mail' }, expect.anything())
  authorized = true
  // The focus listener starts after the status is painted.
  await waitFor(() => {
    act(() => { window.dispatchEvent(new Event('focus')) })
    expect(calls.mock.calls.filter(([method]) => method === 'connectors.list')).toHaveLength(2)
  })
  fireEvent.click(await screen.findByRole('button', { name: '解除 邮箱 的授权' }))
  authorized = false
  await screen.findByRole('button', { name: '授权 邮箱' })
})

it('keeps the list and reports a failed authorization', async () => {
  fixture(async (method) => {
    if (method !== 'connectors.list') throw new Error('offline')
    return [connector('邮箱', 'authorize')]
  })
  fireEvent.click(await screen.findByRole('button', { name: '授权 邮箱' }))
  expect((await screen.findByRole('alert')).textContent).toContain(zh.connectorsFailed)
  expect(screen.getByText('邮箱')).toBeTruthy()
})

it('opens a connector page with what it can do', async () => {
  fixture(async () => [connector('ERP', 'ready')])
  fireEvent.click(await screen.findByRole('button', { name: 'ERP' }))
  expect(await screen.findByRole('heading', { name: 'ERP' })).toBeTruthy()
  expect(within(screen.getByRole('list', { name: zh.connectorTools })).getAllByRole('listitem').map(item => item.textContent))
    .toEqual(['查询店铺', '创建草稿'])
  expect(screen.queryByRole('list', { name: zh.connectorsTitle })).toBeNull()
})

it('shows nothing without an employee or connectors, and reads again for another employee', async () => {
  let list = [connector('ERP', 'ready')]
  const { calls, notify } = fixture(async () => list)
  await screen.findByRole('button', { name: 'ERP' })
  notify({ type: 'auth.required' })
  expect(screen.queryByRole('button')).toBeNull()
  list = []
  notify({ type: 'session.changed', payload: { authenticated: true, employeeId: 'b' } })
  await waitFor(() => { expect(screen.queryByRole('status')).toBeNull() })
  expect(calls.mock.calls.filter(([method]) => method === 'connectors.list')).toHaveLength(2)
  expect(document.body.textContent).toBe('')
})
