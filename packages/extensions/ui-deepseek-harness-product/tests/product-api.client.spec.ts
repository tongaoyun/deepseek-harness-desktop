import { afterEach, expect, it, vi } from 'vitest'
import { invokeProduct, observeEmployeeSession, productApi, type ProductApi } from '../src/client/product-api.ts'

afterEach(() => vi.unstubAllGlobals())

it('restores public failures after plain structured replies cross the isolated-world bridge', async () => {
  const failure = { code: 'ORGANIZATION_EMPLOYEE_UNMAPPED', message: 'Employee mapping is missing',
    retryable: false, resources: [{ kind: 'library', id: 'policy' }] }
  const invoke = vi.fn(async () => structuredClone({ ok: false, failure }))
  vi.stubGlobal('dshDesktop', { extensions: { invoke } })
  await expect(productApi()!.invoke('library.list', undefined, 'request-id')).rejects.toMatchObject(failure)
  expect(invoke).toHaveBeenCalledWith('product', 'library.list', undefined, 'request-id')
})

it('unwraps replies and reads the public authentication status and employee identity', async () => {
  const invoke = vi.fn(async (_namespace: string, method: string) => ({ ok: true,
    result: method === 'auth.getSession' ? { authenticated: true, employeeId: 'employee', sessionToken: 'private' } : ['policy'] }))
  const cancel = vi.fn()
  vi.stubGlobal('dshDesktop', { extensions: { invoke, cancel } })
  const api = productApi()!
  await expect(api.getSession()).resolves.toEqual({ authenticated: true, employeeId: 'employee' })
  await expect(api.invoke('library.list')).resolves.toEqual(['policy'])
  api.cancel('request-id')
  expect(cancel).toHaveBeenCalledWith('product', 'request-id')
})

it.each([null, { ok: true }, { ok: false, failure: { message: 'private diagnostic' } }])(
  'rejects incomplete desktop replies without showing private diagnostics', async (response) => {
    vi.stubGlobal('dshDesktop', { extensions: { invoke: async () => response } })
    await expect(productApi()!.invoke('library.list')).rejects.toThrow('Invalid product transport response')
  },
)

it('keeps a login requirement authoritative over an older employee read', async () => {
  const initial = Promise.withResolvers<Awaited<ReturnType<ProductApi['getSession']>>>()
  const subscribe = vi.fn<ProductApi['subscribe']>().mockReturnValue(() => {})
  const update = vi.fn()
  const dispose = observeEmployeeSession({ invoke: vi.fn(), cancel: vi.fn(), subscribe, getSession: () => initial.promise }, update)
  const [notify] = subscribe.mock.calls[0]!
  notify({ type: 'auth.required' })
  initial.resolve({ authenticated: true, employeeId: 'old' })
  await initial.promise
  expect(update).toHaveBeenCalledExactlyOnceWith({ authenticated: false }, true, false)
  notify({ type: 'session.changed', payload: { authenticated: true, employeeId: 'new' } })
  notify({ type: 'session.changed', payload: { authenticated: true, employeeId: 'new', displayName: 'New' } })
  expect(update.mock.calls.map(([, changed]) => changed)).toEqual([true, true, false])
  dispose()
  notify({ type: 'auth.required' })
  expect(update).toHaveBeenCalledTimes(3)
})

it('cancels a shared product request immediately and releases the abort listener', async () => {
  const pending = Promise.withResolvers<unknown>()
  const invoke = vi.fn(() => pending.promise)
  const cancel = vi.fn()
  vi.stubGlobal('dshDesktop', { extensions: { invoke, cancel } })
  const api = productApi()!
  const controller = new AbortController()
  const request = invokeProduct(api, 'library.list', undefined, controller.signal)
  controller.abort(new Error('view closed'))
  await expect(request).rejects.toThrow('view closed')
  expect(cancel).toHaveBeenCalledOnce()
  pending.resolve({ ok: true, result: [] })
})
