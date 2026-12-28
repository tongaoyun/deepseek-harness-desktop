import { expect, it, vi } from 'vitest'
import { DeepSeekHarnessProductBridge } from '../src/bridge.ts'
import { parseDingTalkAuthorization, DingTalkAuthorizationInvalidError, ensureDingTalkSession, DingTalkAuthorizationTimeoutError } from '../src/dingtalk-auth.ts'

function sessionReceipt(employeeId: string, sessionToken: string, refreshToken = 'remembered-a') {
  return { sessionToken, refreshToken, expiresAt: Math.floor(Date.now() / 1000) + 1800,
    refreshExpiresAt: Math.floor(Date.now() / 1000) + 2592000,
    employee: { employeeId, employeeName: 'Employee', teamId: '' } }
}

function refreshed(employeeId: string, sessionToken: string, refreshToken = 'remembered-a') {
  return Response.json({ success: true, data: sessionReceipt(employeeId, sessionToken, refreshToken) })
}

function authorization(state = 'state-1234567890') {
  return Response.json({ success: true, data: { state, authorizationUrl: 'https://login.dingtalk.com/dingtalk' } })
}

function authorized() {
  return Response.json({ success: true, data: { status: 'completed', session: sessionReceipt('employee-a', 'token-a') } })
}

it.each(['expired', 'invalid'])('retires a %s authorization before a late successful poll can sign in', async (status) => {
  const late = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<undefined>()
  const fetch = vi.fn().mockResolvedValueOnce(authorization())
    .mockImplementationOnce(() => { started.resolve(undefined); return late.promise })
    .mockResolvedValueOnce(Response.json({ success: true, data: { status, session: sessionReceipt('employee-a', 'token-a') } }))
    .mockResolvedValueOnce(authorization('replacement-state')).mockResolvedValueOnce(authorized())
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', fetch })
  const poll = () => bridge.invoke('auth.pollDingTalk', { state: 'state-1234567890' })
  try {
    await bridge.invoke('auth.beginDingTalk')
    const rejected = expect(poll()).rejects.toThrow('no longer current')
    await started.promise
    await expect(poll()).resolves.toEqual({ status, session: null })
    await expect(poll()).rejects.toThrow('no longer current')
    expect(fetch).toHaveBeenCalledTimes(3)
    await bridge.invoke('auth.beginDingTalk')
    late.resolve(authorized())
    await rejected
    expect(bridge.getSession().authenticated).toBe(false)
    await expect(bridge.invoke('auth.pollDingTalk', { state: 'replacement-state' })).resolves.toMatchObject({ status: 'completed' })
  } finally {
    late.resolve(authorized())
    await bridge.dispose()
  }
})

it.each(['pending', 'unknown', undefined])('never accepts credentials in a %s poll before sign-out', async (status) => {
  const fetch = vi.fn().mockResolvedValueOnce(authorization())
    .mockResolvedValueOnce(Response.json({ success: true, data: { status, session: sessionReceipt('employee-a', 'token-a') } }))
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', fetch })
  const poll = () => bridge.invoke('auth.pollDingTalk', { state: 'state-1234567890' })
  try {
    await bridge.invoke('auth.beginDingTalk')
    await expect(poll()).resolves.toEqual({ status, session: null })
    expect(bridge.getSession().authenticated).toBe(false)
    await bridge.invoke('auth.signOut')
    await expect(poll()).rejects.toThrow('no longer current')
    expect(fetch).toHaveBeenCalledTimes(2)
  } finally { await bridge.dispose() }
})

it('preserves a live authorization when a replacement was already cancelled', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(authorization()).mockResolvedValueOnce(authorized())
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', fetch })
  try {
    await bridge.invoke('auth.beginDingTalk')
    const reason = new Error('View closed')
    await expect(bridge.invoke('auth.beginDingTalk', undefined, AbortSignal.abort(reason))).rejects.toBe(reason)
    await expect(bridge.invoke('auth.pollDingTalk', { state: 'state-1234567890' })).resolves.toMatchObject({ status: 'completed' })
    expect(fetch).toHaveBeenCalledTimes(2)
  } finally { await bridge.dispose() }
})

it('does not activate a state returned with an invalid browser URL', async () => {
  const state = 'state-1234567890'
  const fetch = vi.fn().mockResolvedValueOnce(Response.json({ success: true, data: { state, authorizationUrl: 'file:///invalid' } }))
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', fetch })
  try {
    await expect(bridge.invoke('auth.beginDingTalk')).rejects.toThrow('invalid authorization URL')
    await expect(bridge.invoke('auth.pollDingTalk', { state })).rejects.toThrow('no longer current')
    expect(fetch).toHaveBeenCalledOnce()
  } finally { await bridge.dispose() }
})

it('continues browser sign-in after the shared refresh rejects a stored session', async () => {
  let refreshes = 0
  const opened = vi.fn(async (_url: string) => {})
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test',
    sessionToken: 'expired-token', refreshToken: 'remembered-a', initialSession: { authenticated: true, employeeId: 'employee-a',
      expiresAt: String(Date.now() / 1000 + 10) },
    fetch: async (input) => {
      const url = new Request(input).url
      if (url.endsWith('/session/refresh')) {
        refreshes++
        return Response.json({ success: false, errCode: 'EMPLOYEE_UNAUTHORIZED', errMessage: 'Expired session' }, { status: 401 })
      }
      if (url.endsWith('/authorization-requests')) return authorization()
      if (url.includes('/authorization-requests/')) return authorized()
      return Response.json({ success: true, data: [], pageIndex: 1, pageSize: 20, totalCount: 0, totalPages: 0 })
    } })
  try {
    await expect(ensureDingTalkSession(bridge, opened, { pollMs: 0 })).resolves.toMatchObject({ authenticated: true, employeeId: 'employee-a' })
    expect(refreshes).toBe(1)
    expect(opened).toHaveBeenCalledExactlyOnceWith('https://login.dingtalk.com/dingtalk', expect.any(AbortSignal))
  } finally { await bridge.dispose() }
})

it.each(['employee-changed', 'superseded', 'cancelled'] as const)('rejects an obsolete OAuth poll after %s', async (reason) => {
  const started = Promise.withResolvers<boolean>()
  const response = Promise.withResolvers<Response>()
  let begins = 0
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', fetch: async (input) => {
    const url = new Request(input).url
    if (url.endsWith('/authorization-requests')) return authorization(++begins === 1 ? 'state-1234567890' : 'state-2222222222')
    if (url.includes('/authorization-requests/')) { started.resolve(true); return response.promise }
    return Response.json({ success: true, data: [], pageIndex: 1, pageSize: 20, totalCount: 0, totalPages: 0 })
  } })
  const controller = new AbortController()
  try {
    await bridge.invoke('auth.beginDingTalk')
    const pending = bridge.invoke('auth.pollDingTalk', { state: 'state-1234567890' }, controller.signal)
    const rejected = expect(pending).rejects.toThrow()
    await started.promise
    if (reason === 'employee-changed') bridge.setSession({ authenticated: true, employeeId: 'employee-b' }, 'token-b', 'remembered-b')
    if (reason === 'superseded') await bridge.invoke('auth.beginDingTalk')
    if (reason === 'cancelled') controller.abort(new Error('Caller cancelled login'))
    response.resolve(authorized())
    await rejected
    expect(bridge.getSession()).toEqual(reason === 'employee-changed'
      ? { authenticated: true, employeeId: 'employee-b' } : { authenticated: false })
    await expect(bridge.invoke('auth.pollDingTalk', { state: 'unrelated-state' })).rejects.toThrow('no longer current')
  } finally { response.resolve(authorized()); await bridge.dispose() }
})

it.each(['refresh', 'begin', 'poll'] as const)('propagates cancelled sign-in through the %s request', async (stage) => {
  const started = Promise.withResolvers<boolean>()
  const response = Promise.withResolvers<Response>()
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test',
    ...stage === 'refresh' ? { sessionToken: 'old-token', refreshToken: 'remembered-a', initialSession: { authenticated: true, employeeId: 'employee-a' } } : {},
    fetch: async (input) => {
      const url = new Request(input).url
      if (stage === 'refresh' && url.endsWith('/session/refresh')
        || stage === 'begin' && url.endsWith('/authorization-requests')
        || stage === 'poll' && url.includes('/authorization-requests/')) { started.resolve(true); return response.promise }
      return authorization()
    } })
  const controller = new AbortController()
  try {
    const pending = ensureDingTalkSession(bridge, async () => {}, { pollMs: 0, signal: controller.signal })
    const rejected = expect(pending).rejects.toThrow('Caller cancelled login')
    await started.promise
    controller.abort(new Error('Caller cancelled login'))
    const valueForStage = () => {
      if (stage === 'refresh') return refreshed('employee-a', 'new-token')
      if (stage === 'begin') return authorization()
      return authorized()
    }
    response.resolve(valueForStage())
    await rejected
    expect(bridge.getSession().authenticated).toBe(stage === 'refresh')
  } finally { response.resolve(authorized()); await bridge.dispose() }
})

it('expires a stalled browser launch before polling and invalidates its opener', async () => {
  const navigation = Promise.withResolvers<undefined>()
  const invoke = vi.fn(async (method: string) => method === 'auth.beginDingTalk'
    ? { state: 'state-12345678', authorizationUrl: 'https://login.dingtalk.com/' } : undefined)
  let lifetime: AbortSignal | undefined
  try {
    const login = ensureDingTalkSession({ getSession: () => ({ authenticated: false }), invoke }, (_, signal) => {
      lifetime = signal
      return navigation.promise
    }, { timeoutMs: 20 })
    await expect(login).rejects.toBeInstanceOf(DingTalkAuthorizationTimeoutError)
    expect(lifetime?.aborted).toBe(true)
    expect(invoke.mock.calls.map(([method]) => method)).toEqual(['auth.refresh', 'auth.beginDingTalk'])
  } finally { navigation.resolve(undefined) }
})

it('times out a sign-in while waiting for an authorization response', async () => {
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', fetch: async (_input, init) => {
    return new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new Error('Authorization cancelled', { cause: init.signal?.reason }))
      }, { once: true })
    })
  } })
  try {
    await expect(ensureDingTalkSession(bridge, async () => {}, { timeoutMs: 20 })).rejects.toBeInstanceOf(DingTalkAuthorizationTimeoutError)
    expect(bridge.getSession()).toEqual({ authenticated: false })
  } finally { await bridge.dispose() }
})

it.each(['success', 'unauthorized'] as const)('discards a previous employee refresh %s after another employee signs in', async (outcome) => {
  const started = Promise.withResolvers<boolean>()
  const response = Promise.withResolvers<Response>()
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test',
    sessionToken: 'token-a', refreshToken: 'remembered-a', initialSession: { authenticated: true, employeeId: 'employee-a' },
    fetch: async (input, init) => {
      const request = new Request(input, init)
      if (request.url.endsWith('/session/refresh')) {
        if (request.headers.get('authorization') === 'Bearer token-b') return refreshed('employee-b', 'new-b', 'remembered-b')
        started.resolve(true); return response.promise
      }
      return Response.json({ success: true, data: [], pageIndex: 1, pageSize: 20, totalCount: 0, totalPages: 0 })
    } })
  try {
    const pending = bridge.invoke('auth.refresh')
    const rejected = expect(pending).rejects.toThrow('Product employee identity changed')
    await started.promise
    bridge.setSession({ authenticated: true, employeeId: 'employee-b' }, 'token-b', 'remembered-b')
    await bridge.invoke('auth.refresh')
    response.resolve(outcome === 'success' ? refreshed('employee-a', 'new-a') : Response.json({
      success: false, errCode: 'EMPLOYEE_UNAUTHORIZED', errMessage: 'Old session expired',
    }, { status: 401 }))
    await rejected
    expect(bridge.getSession()).toMatchObject({ authenticated: true, employeeId: 'employee-b' })
  } finally { await bridge.dispose() }
})

it.each(['library.list', 'bootstrap'] as const)('cancels an old %s failure without signing out the new employee', async (method) => {
  const started = Promise.withResolvers<boolean>()
  const response = Promise.withResolvers<Response>()
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test',
    sessionToken: 'token-a', refreshToken: 'remembered-a', initialSession: { authenticated: true, employeeId: 'employee-a' },
    fetch: async (input) => {
      if (new URL(new Request(input).url).pathname.endsWith(method === 'bootstrap' ? '/bootstrap' : '/libraries')) {
        started.resolve(true); return response.promise
      }
      return Response.json({ success: true, data: [], pageIndex: 1, pageSize: 20, totalCount: 0, totalPages: 0 })
    } })
  try {
    const pending = method === 'bootstrap' ? bridge.loadRuntimeBootstrap() : bridge.invoke(method)
    const rejected = expect(pending).rejects.toThrow('Product employee identity changed')
    await started.promise
    bridge.setSession({ authenticated: true, employeeId: 'employee-b' }, 'token-b', 'remembered-b')
    response.resolve(Response.json({ success: false, errCode: 'EMPLOYEE_UNAUTHORIZED', errMessage: 'Old session expired' }, { status: 401 }))
    await rejected
    expect(bridge.getSession()).toMatchObject({ authenticated: true, employeeId: 'employee-b' })
  } finally { await bridge.dispose() }
})

it('does not sign out a renewed session when an older token returns unauthorized', async () => {
  const started = Promise.withResolvers<boolean>()
  const response = Promise.withResolvers<Response>()
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test',
    sessionToken: 'old-token', refreshToken: 'remembered-a', initialSession: { authenticated: true, employeeId: 'employee-a' },
    fetch: async (input) => {
      const url = new Request(input).url
      if (new URL(url).pathname === '/api/v1/libraries') { started.resolve(true); return response.promise }
      if (url.endsWith('/session/refresh')) return refreshed('employee-a', 'new-token')
      return Response.json({ success: true, data: [], pageIndex: 1, pageSize: 20, totalCount: 0, totalPages: 0 })
    } })
  try {
    const pending = bridge.invoke('library.list')
    const rejected = expect(pending).rejects.toMatchObject({ code: 'EMPLOYEE_UNAUTHORIZED' })
    await started.promise
    await bridge.invoke('auth.refresh')
    response.resolve(Response.json({ success: false, errCode: 'EMPLOYEE_UNAUTHORIZED', errMessage: 'Old token expired' }, { status: 401 }))
    await rejected
    expect(bridge.getSession()).toMatchObject({ authenticated: true, employeeId: 'employee-a' })
  } finally { await bridge.dispose() }
})

it.each(['success', 'failure'] as const)('cancels one waiter without cancelling a shared session refresh that ends in %s', async (outcome) => {
  const started = Promise.withResolvers<boolean>()
  const response = Promise.withResolvers<Response>()
  let refreshes = 0
  let refreshSignal: AbortSignal | null | undefined
  let requests = 0
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test',
    sessionToken: 'old-token', refreshToken: 'remembered-a', initialSession: { authenticated: true, employeeId: 'employee-a',
      expiresAt: String(Date.now() / 1000 + 120) },
    fetch: async (input, init) => {
      const url = new Request(input).url
      if (url.endsWith('/session/refresh')) {
        refreshes++
        refreshSignal = init?.signal
        started.resolve(true)
        return response.promise
      }
      if (new URL(url).pathname === '/api/v1/libraries') {
        requests++
        return Response.json({ success: true, data: [], pageIndex: 1, pageSize: 20, totalCount: 0, totalPages: 0 })
      }
      return Response.json({ success: true, data: [], pageIndex: 1, pageSize: 20, totalCount: 0, totalPages: 0 })
    } })
  const controller = new AbortController()
  const reason = new Error('Cancel only this employee request')
  let cancelledReason: unknown
  let liveSettled = false
  const cancelled = bridge.invoke('library.list', {}, controller.signal).catch((error: unknown) => {
    cancelledReason = error
  })
  const live = bridge.invoke('library.list', {}).finally(() => { liveSettled = true })
  const liveResult = outcome === 'success' ? expect(live).resolves.toMatchObject({ data: [], totalCount: 0 })
    : expect(live).rejects.toMatchObject({ code: 'ORGANIZATION_UNAVAILABLE' })
  try {
    await started.promise
    controller.abort(reason)
    await expect.poll(() => cancelledReason).toBe(reason)
    expect(refreshSignal?.aborted).toBe(false)
    expect(liveSettled).toBe(false)
    expect(requests).toBe(0)
    response.resolve(outcome === 'success' ? refreshed('employee-a', 'new-token') : Response.json({
      success: false, errCode: 'ORGANIZATION_UNAVAILABLE', errMessage: 'Organization temporarily unavailable',
    }, { status: 503 }))
    await Promise.all([cancelled, liveResult])
    expect(refreshes).toBe(1)
    expect(requests).toBe(outcome === 'success' ? 1 : 0)
  } finally {
    response.resolve(refreshed('employee-a', 'new-token'))
    await Promise.allSettled([cancelled, liveResult])
    await bridge.dispose()
  }
})

it.each(['employee-change', 'disposal'] as const)('releases session refresh waiters on %s while draining the owned refresh', async (event) => {
  const started = Promise.withResolvers<boolean>()
  const response = Promise.withResolvers<Response>()
  let refreshSignal: AbortSignal | null | undefined
  let requests = 0
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test',
    sessionToken: 'token-a', refreshToken: 'remembered-a', initialSession: { authenticated: true, employeeId: 'employee-a',
      expiresAt: String(Date.now() / 1000 + 120) },
    fetch: async (input, init) => {
      const url = new Request(input).url
      if (url.endsWith('/session/refresh')) {
        refreshSignal = init?.signal
        started.resolve(true)
        return response.promise
      }
      if (new URL(url).pathname === '/api/v1/libraries') requests++
      return Response.json({ success: true, data: [], pageIndex: 1, pageSize: 20, totalCount: 0, totalPages: 0 })
    } })
  let reason: unknown
  let disposed = false
  let disposal: Promise<void> | undefined
  const pending = bridge.invoke('library.list', {}).catch((error: unknown) => { reason = error })
  try {
    await started.promise
    if (event === 'employee-change') bridge.setSession({ authenticated: true, employeeId: 'employee-b' }, 'token-b', 'remembered-b')
    else disposal = bridge.dispose().then(() => { disposed = true })
    await expect.poll(() => reason).toMatchObject({ message: event === 'employee-change'
      ? 'Product employee identity changed' : 'Product bridge closed' })
    expect(refreshSignal?.aborted).toBe(true)
    expect(disposed).toBe(false)
    response.resolve(refreshed('employee-a', 'late-token-a'))
    await Promise.all([pending, disposal])
    expect(requests).toBe(0)
    if (event === 'employee-change') expect(bridge.getSession()).toEqual({ authenticated: true, employeeId: 'employee-b' })
    else expect(disposed).toBe(true)
  } finally {
    response.resolve(refreshed('employee-a', 'late-token-a'))
    await Promise.allSettled([pending, disposal])
    await bridge.dispose()
  }
})

it.each(['http://login.dingtalk.com/', 'https://dingtalk.com.example.org/', 'https://user@login.dingtalk.com/'])('rejects %s', (authorizationUrl) => {
  expect(() => parseDingTalkAuthorization({ state: 'state-12345678', authorizationUrl })).toThrow()
})

it('distinguishes invalid authorization from timeout', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(authorization())
    .mockResolvedValueOnce(Response.json({ success: true, data: { status: 'invalid' } }))
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', fetch })
  try {
    await expect(ensureDingTalkSession(bridge, async () => {}, { pollMs: 0 })).rejects.toBeInstanceOf(DingTalkAuthorizationInvalidError)
  } finally { await bridge.dispose() }
})
