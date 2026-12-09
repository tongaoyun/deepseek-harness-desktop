// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { ConnectorDetail } from '../src/client/ConnectorView.tsx'
import { AUTHORIZATION_POLL_INTERVAL_MS, items, localDetail } from '../src/client/catalog-shared.tsx'
import { en, zh } from '../src/locales.ts'

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers() })
const t = (key: keyof typeof zh) => zh[key]
const editing = { id: 'personal-mcp', version: '1.0.0' }

function transport(handler: (method: string, payload: unknown) => Promise<unknown>) {
  const invoke = vi.fn(async (_namespace: string, method: string, payload: unknown) => ({ ok: true,
    result: await handler(method, payload) }))
  const cancel = vi.fn()
  vi.stubGlobal('dshDesktop', { extensions: { invoke, cancel } })
  return { invoke, cancel }
}

it.each(['begin', 'status', 'revoke'] as const)('retains authorization feedback while retrying %s without duplicate requests', async (phase) => {
  vi.useFakeTimers()
  const pending = Promise.withResolvers<unknown>()
  const retry = Promise.withResolvers<undefined>()
  const method = `connectors.authorization.${phase}`
  let fail = true
  const api = transport(async (name) => {
    if (name === method) { if (fail) return pending.promise; await retry.promise }
    if (name.endsWith('.begin')) return { connectorId: editing.id, status: 'PENDING', authorizationUrl: 'https://auth.example.test/' }
    return { connectorId: editing.id, status: name.endsWith('.revoke') ? 'REQUIRED' : 'AUTHORIZED' }
  })
  const product = localDetail(items([{ ...editing, name: 'Company OAuth', authMode: 'oauth', visibility: 'COMPANY',
    authorizationStatus: phase === 'revoke' ? 'AUTHORIZED' : 'REQUIRED', tools: [] }])[0]!)
  const refreshed = vi.fn(async () => {})
  const view = render(<ConnectorDetail product={product} onCatalogChanged={refreshed} t={t} />)
  onTestFinished(() => { view.unmount(); retry.resolve(undefined); pending.resolve(undefined) })
  const label = phase === 'revoke' ? zh.revokeAuthorization : zh.authorize
  const button = screen.getByRole<HTMLButtonElement>('button', { name: label })
  const feedback = screen.getByText(zh.authorizationFailed)
  expect(feedback.getAttribute('aria-hidden')).toBe('true')
  expect(screen.queryByRole('alert')).toBeNull()
  button.focus()
  // Settle jsdom's selectionchange notification before measuring authorization timers.
  vi.advanceTimersByTime(0)
  act(() => { fireEvent.click(button); fireEvent.click(button) })
  if (phase === 'status') await act(async () => { await vi.advanceTimersByTimeAsync(AUTHORIZATION_POLL_INTERVAL_MS) })
  expect(api.invoke.mock.calls.filter(call => call[1] === method)).toHaveLength(1)
  await act(async () => { pending.reject(new Error('Authorization unavailable')) })
  const notice = screen.getByRole('alert')
  expect(notice).toBe(feedback)
  expect(notice.textContent).toBe(zh.authorizationFailed)
  expect(refreshed).not.toHaveBeenCalled()
  fail = false
  act(() => { fireEvent.click(button); fireEvent.click(button) })
  if (phase === 'status') await act(async () => { await vi.advanceTimersByTimeAsync(AUTHORIZATION_POLL_INTERVAL_MS) })
  expect(screen.getByRole('alert')).toBe(notice)
  expect(screen.getByRole('button', { name: phase === 'revoke' ? zh.authorizationWorking : zh.authorizationWaiting })).toBe(button)
  expect(button.disabled).toBe(false)
  expect(button.getAttribute('aria-disabled')).toBe('true')
  expect(document.activeElement).toBe(button)
  expect(button.getAttribute('aria-busy')).toBe('true')
  expect(button.classList.contains('product-control-pending')).toBe(true)
  expect(api.invoke.mock.calls.filter(call => call[1] === method)).toHaveLength(2)
  const requests = api.invoke.mock.calls.length
  view.rerender(<ConnectorDetail product={product} onCatalogChanged={refreshed} t={key => en[key]} />)
  expect(screen.getByRole('alert')).toBe(notice)
  expect(notice.textContent).toBe(en.authorizationFailed)
  expect(api.invoke).toHaveBeenCalledTimes(requests)
  expect({ button: button.querySelector('[aria-hidden="false"]')?.textContent, busy: button.getAttribute('aria-busy'), error: notice.textContent,
    focused: document.activeElement === button }).toMatchSnapshot()
  await act(async () => { retry.resolve(undefined) })
  if (phase === 'begin') await act(async () => { await vi.advanceTimersByTimeAsync(AUTHORIZATION_POLL_INTERVAL_MS) })
  expect(refreshed).toHaveBeenCalledOnce()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(feedback.isConnected).toBe(true)
  expect(feedback.getAttribute('aria-hidden')).toBe('true')
  expect(api.invoke.mock.calls.filter(call => call[1] === method)).toHaveLength(2)
  view.unmount()
  expect(vi.getTimerCount()).toBe(0)
})

it('retries a confirmed revocation refresh once without revoking again', async () => {
  const first = Promise.withResolvers<undefined>(), retry = Promise.withResolvers<undefined>()
  const api = transport(async () => ({ connectorId: editing.id, status: 'REQUIRED' }))
  const product = localDetail(items([{ ...editing, name: 'Company OAuth', authMode: 'oauth', visibility: 'COMPANY',
    authorizationStatus: 'AUTHORIZED', tools: [] }])[0]!)
  const refreshed = vi.fn<() => Promise<void>>().mockReturnValueOnce(first.promise).mockReturnValue(retry.promise)
  render(<ConnectorDetail product={product} onCatalogChanged={refreshed} t={t} />)
  fireEvent.click(screen.getByRole('button', { name: zh.revokeAuthorization }))
  await act(async () => {})
  await act(async () => { first.reject(new Error('Directory unavailable')) })
  expect(screen.getByRole('alert').textContent).toBe(zh.connectorRefreshFailed)
  const refresh = screen.getByRole('button', { name: zh.refresh })
  act(() => { fireEvent.click(refresh); fireEvent.click(refresh) })
  expect(refreshed).toHaveBeenCalledTimes(2)
  await act(async () => { retry.resolve(undefined) })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(api.invoke.mock.calls.map(call => call[1])).toEqual(['connectors.authorization.revoke'])
})
