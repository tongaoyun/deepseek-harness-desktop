// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { bindSnapshotSelector, makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import type { PluginDetailShellProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { createConnectorsSectionSource } from '@deepseek-ai/dsh-client-ui-connectors/src/client/connectors-section-source.ts'
import { zh } from '../src/locales.ts'
import { CompanyConnectors } from '../src/client/CompanyConnectors.tsx'
import { createCompanyConnectors } from '../src/client/company-connectors.ts'

const t = makeTranslate(zh, commonZh)
const IDS: Record<string, string> = { ERP: 'erp', 邮箱: 'mail', 旧系统: 'legacy' }
const connector = (name: string, state: string, revocable = false) => ({ id: IDS[name], name, summary: `${name} 说明`, state, revocable, tools: ['查询店铺', '创建草稿'] })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

/** The official detail shell, reduced to the text and commands it receives. */
function shell(props: PluginDetailShellProps) {
  return <div>
    {props.notice && <p role="alert">{props.notice.message}<button type="button" onClick={props.notice.onAction}>{props.notice.actionLabel}</button></p>}
    <h3>{props.title}</h3><span>{props.statusTag}</span><p>{props.description}</p>
    {props.primaryAction && <button type="button" aria-label={props.primaryAction.ariaLabel} onClick={props.primaryAction.onClick}>{props.primaryAction.label}</button>}
  </div>
}

function fixture(entryId: string, invoke: (method: string, input: unknown) => Promise<unknown>) {
  const calls = vi.fn(async (method: string, input: unknown) => ({ ok: true,
    result: method === 'auth.getSession' ? { authenticated: true, employeeId: 'a' } : await invoke(method, input) }))
  let notify!: (event: unknown) => void
  vi.stubGlobal('deepseekHarnessProduct', { invoke: calls, cancel: vi.fn(),
    subscribe: (listener: typeof notify) => { notify = listener; return () => {} } })
  const { source, face } = createCompanyConnectors(t, { subscribe: () => () => {} })
  const useCompanyConnectors = bindSnapshotSelector(face.hooks.companyConnectors)
  const renderFactorySlot = ((_name: string, input: PluginDetailShellProps) => shell(input)) as Parameters<typeof CompanyConnectors>[0]['renderFactorySlot']
  const subscribe = (listener: () => void) => source.subscribe(listener)
  const getSnapshot = () => source.getSnapshot()
  function Page() {
    const list = useSyncExternalStore(subscribe, getSnapshot)
    return <>
      <nav>{list.map(entry => <a key={entry.id} data-on={entry.enabled}>{entry.label}</a>)}</nav>
      <CompanyConnectors entryId={entryId} reload={face.reload} change={face.change} t={t}
        useCompanyConnectors={useCompanyConnectors} renderFactorySlot={renderFactorySlot} />
    </>
  }
  const view = render(<Page />)
  const entries = () => [...screen.getByRole('navigation').children].map(node => [node.textContent, node.getAttribute('data-on')])
  const reads = () => calls.mock.calls.filter(([method]) => method === 'connectors.list').length
  return { calls, view, entries, reads, notify: (event: unknown) => { act(() => { notify(event) }) } }
}

it('shows availability and lets the employee authorize, then rereads when the window regains focus', async () => {
  let authorized = false
  const { calls, entries, reads } = fixture('mail', async (method) => {
    if (method !== 'connectors.list') return true
    return [connector('ERP', 'ready'), connector('邮箱', authorized ? 'ready' : 'authorize', authorized), connector('旧系统', 'unavailable')]
  })
  fireEvent.click(await screen.findByRole('button', { name: '授权 邮箱' }))
  expect(entries()).toEqual([['ERP', 'true'], ['邮箱', 'false'], ['旧系统', 'false']])
  await screen.findByText(zh.connectorAuthorizing)
  expect(calls).toHaveBeenCalledWith('connectors.authorize', { id: 'mail' }, expect.anything())
  authorized = true
  act(() => { window.dispatchEvent(new Event('focus')) })
  fireEvent.click(await screen.findByRole('button', { name: '解除 邮箱 的授权' }))
  expect(reads()).toBe(2)
  authorized = false
  await screen.findByRole('button', { name: '授权 邮箱' })
  act(() => { window.dispatchEvent(new Event('focus')) })
  expect(reads()).toBe(3)
})

it('keeps the list and reports a failed authorization', async () => {
  const { entries } = fixture('mail', async (method) => {
    if (method !== 'connectors.list') throw new Error('offline')
    return [connector('邮箱', 'authorize')]
  })
  fireEvent.click(await screen.findByRole('button', { name: '授权 邮箱' }))
  expect((await screen.findByRole('alert')).textContent).toContain(zh.connectorsFailed)
  expect(entries()).toEqual([['邮箱', 'false']])
})

it('shows what a connector can do and reports one that is gone', async () => {
  let list = [connector('ERP', 'ready')]
  const { notify } = fixture('erp', async () => list)
  expect(await screen.findByRole('heading', { name: 'ERP' })).toBeTruthy()
  expect(within(screen.getByRole('list', { name: zh.connectorTools })).getAllByRole('listitem').map(item => item.textContent))
    .toEqual(['查询店铺', '创建草稿'])
  expect(screen.queryByRole('button')).toBeNull()
  list = []
  notify({ type: 'session.changed', payload: { authenticated: true, employeeId: 'a' } })
  expect((await screen.findByRole('alert')).textContent).toBe(zh.connectorGone)
})

it('offers a retry when the first read fails', async () => {
  let online = false
  const { entries } = fixture('failed', async () => {
    if (!online) throw new Error('offline')
    return [connector('ERP', 'ready')]
  })
  const alert = await screen.findByRole('alert')
  expect(entries()).toEqual([[zh.connectorsUnread, 'false']])
  online = true
  fireEvent.click(within(alert).getByRole('button'))
  await waitFor(() => { expect(entries()).toEqual([['ERP', 'true']]) })
  expect(screen.queryByRole('alert')).toBeNull()
})

it('lists nothing without an employee, reads again for another one, and stops with the page', async () => {
  const { entries, reads, notify, view } = fixture('erp', async () => [connector('ERP', 'ready')])
  await screen.findByRole('heading', { name: 'ERP' })
  notify({ type: 'auth.required' })
  expect(entries()).toEqual([])
  expect(screen.queryByRole('heading')).toBeNull()
  notify({ type: 'session.changed', payload: { authenticated: true, employeeId: 'b' } })
  await screen.findByRole('heading', { name: 'ERP' })
  expect(reads()).toBe(2)
  view.unmount()
  window.dispatchEvent(new Event('focus'))
  expect(reads()).toBe(2)
})

it('is listed first in the official section and is followed only while the page is open', () => {
  const quiet = { subscribe: () => () => {} }
  const official = createConnectorsSectionSource({ locale: quiet } as never, key => key,
    { store: { ...quiet, getSnapshot: () => ({ connectors: {} }) }, face: () => ({ ensure: () => {} }) } as never)
  let entries = [{ id: 'erp', label: 'ERP' }]
  const listeners = new Set<() => void>()
  const remove = official.addEntries({ getSnapshot: () => entries,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } })
  const ids = () => official.observable.getSnapshot().entries.map(entry => entry.id)
  expect(listeners.size).toBe(0)
  const changed = vi.fn()
  const close = official.observable.subscribe(changed)
  expect(ids().slice(0, 2)).toEqual(['added:erp', 'official:feishu'])
  entries = []
  for (const listener of listeners) listener()
  expect(changed).toHaveBeenCalledOnce()
  expect(ids()[0]).toBe('official:feishu')
  close()
  expect(listeners.size).toBe(0)
  entries = [{ id: 'erp', label: 'ERP' }]
  remove()
  expect(ids()[0]).toBe('official:feishu')
})
