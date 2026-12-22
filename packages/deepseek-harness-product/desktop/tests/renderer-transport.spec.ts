import { afterEach, expect, it, vi } from 'vitest'
import { invokeProductOperation } from '../src/renderer-transport.ts'
afterEach(() => vi.useRealTimers())

it('cancels timed-out product requests and clears timers after successful responses', async () => {
  vi.useFakeTimers()
  const cancel = vi.fn()
  const pending = invokeProductOperation(() => new Promise(() => {}), cancel, 'read', {}, 'request-id')
  const response = expect(pending).resolves.toMatchObject({ ok: false,
    failure: { code: 'PRODUCT_REQUEST_TIMEOUT', retryable: true, resources: [] } })
  await vi.advanceTimersByTimeAsync(60_000)
  await response
  expect(cancel).toHaveBeenCalledWith('request-id')
  expect(await invokeProductOperation(async () => ({ ok: true, result: 'ready' }), cancel, 'read')).toEqual({ ok: true, result: 'ready' })
  expect(vi.getTimerCount()).toBe(0)
})

it('retains explicitly published failure codes and resources across the desktop transport', async () => {
  const failure = { code: 'RESOURCE_REVOKED', message: 'Access revoked', retryable: false, resources: [{ kind: 'fixture', id: 'resource' }] }
  await expect(invokeProductOperation(async () => ({ ok: false, failure }), vi.fn(), 'read'))
    .resolves.toEqual({ ok: false, failure })
})

it('honors an explicit bounded caller deadline and refuses invalid values before invocation', async () => {
  vi.useFakeTimers()
  const cancel = vi.fn()
  const invoke = vi.fn(() => new Promise(() => {}))
  const pending = invokeProductOperation(invoke, cancel, 'discover', {}, 'long-request', 300_000)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(cancel).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(240_000)
  expect(await pending).toMatchObject({ ok: false, failure: { code: 'PRODUCT_REQUEST_TIMEOUT' } })
  expect(cancel).toHaveBeenCalledWith('long-request')
  for (const timeout of [0, -1, Infinity, 1_800_001, 1.5]) {
    await expect(invokeProductOperation(invoke, cancel, 'discover', {}, 'invalid', timeout)).rejects.toThrow('Invalid product request timeout')
  }
  expect(invoke).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})
