import { describe, expect, it, vi } from 'vitest'
import { DeepSeekHarnessProductBridge } from '../src/bridge.ts'
import { DeepSeekHarnessApiClient } from '../src/http-client.ts'
import { DingTalkAuthorizationTimeoutError, ensureDingTalkSession } from '../src/dingtalk-auth.ts'
import { isProductMethod, isProductRuntimeMethod } from '../src/protocol.ts'

function requestUrl(input: Parameters<typeof fetch>[0]): URL {
  return new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
}

describe('DeepSeekHarnessProductBridge', () => {
  it('exposes session state without exposing a token', () => {
    const bridge = new DeepSeekHarnessProductBridge()
    bridge.setSession({ authenticated: true, employeeId: 'employee-1' }, 'opaque-secret')
    expect(bridge.getSession()).toEqual({ authenticated: true, employeeId: 'employee-1' })
    expect(JSON.stringify(bridge.getSession())).not.toContain('opaque-secret')
  })

  it('prepares a personal root through the public bridge and validates manual team creation', async () => {
    const library = { id: '11111111-1111-4111-8111-111111111111', name: '我的资料', scope: 'PERSONAL',
      ownerId: 'employee-1', companyId: 'company', role: 'OWNER', canManage: true, version: 1,
      createdAt: '2026-11-14T01:00:00Z', updatedAt: '2026-11-14T01:00:00Z' }
    const fetch = vi.fn(async (input: Parameters<typeof globalThis.fetch>[0], init?: RequestInit) => {
      expect(requestUrl(input).pathname).toBe('/api/v1/libraries/personal-root')
      expect(init?.method).toBe('POST')
      return Response.json({ success: true, data: library })
    })
    const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://deepseek-harness.test', fetch,
      sessionToken: 'employee-session', initialSession: { authenticated: true, employeeId: 'employee-1' } })
    try {
      await expect(bridge.invoke('library.personal.ensure', {})).resolves.toEqual(library)
      await expect(bridge.invoke('library.create', {})).rejects.toThrow()
      expect(fetch).toHaveBeenCalledOnce()
    } finally { await bridge.dispose() }
  })

  it('rejects product methods outside the allowlist', async () => {
    const bridge = new DeepSeekHarnessProductBridge()
    expect(isProductRuntimeMethod('shell.exec')).toBe(false)
    await expect(bridge.invoke('shell.exec')).rejects.toThrow('unsupported method')
    await expect(bridge.invoke('bootstrap.get')).rejects.toThrow('unsupported method')
  })

  it('does not expose the main-owned installation identity through the product bridge', async () => {
    const bridge = new DeepSeekHarnessProductBridge()
    try {
      expect(isProductMethod('native.device-identity.get')).toBe(false)
      await expect(bridge.invoke('native.device-identity.get')).rejects.toThrow('unsupported method')
    } finally { await bridge.dispose() }
  })

  it('opens DingTalk OAuth in the system browser and never creates a QR window', async () => {
    let session = { authenticated: false }
    const opened: string[] = []
    const bridge = {
      getSession: () => session,
      invoke: (method: string) => {
        if (method === 'auth.beginDingTalk') return Promise.resolve({ state: 'state-12345678', authorizationUrl: 'https://login.example.test/dingtalk' })
        if (method === 'auth.pollDingTalk') { session = { authenticated: true }; return Promise.resolve({}) }
        return Promise.resolve({})
      },
    }
    const openExternal = (url: string): Promise<void> => { opened.push(url); return Promise.resolve() }
    await expect(ensureDingTalkSession(bridge, openExternal, { pollMs: 0 }))
      .resolves.toEqual({ authenticated: true })
    expect(opened).toEqual(['https://login.example.test/dingtalk'])
  })

  it('keeps waiting when DingTalk authorization has no session yet', async () => {
    const bridge = new DeepSeekHarnessProductBridge({
      serverUrl: 'https://deepseek-harness.test',
      fetch: (input) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        if (url.endsWith('/authorization-requests')) return Promise.resolve(Response.json({ success: true,
          data: { state: 'state-12345678', authorizationUrl: 'https://login.example.test/dingtalk' } }))
        expect(url).toContain('/api/v1/dingtalk-auth/authorization-requests/state-12345678')
        return Promise.resolve(Response.json({ success: true, data: { status: 'pending', session: null } }))
      },
    })

    await bridge.invoke('auth.beginDingTalk')
    await expect(bridge.invoke('auth.pollDingTalk', { state: 'state-12345678' }))
      .resolves.toEqual({ status: 'pending', session: null })
    expect(bridge.getSession()).toEqual({ authenticated: false })
    await bridge.dispose()
  })

  it('keeps the completed DingTalk employee token outside the Renderer response', async () => {
    const expiresAt = Math.floor(Date.now() / 1_000) + 1_800
    const bridge = new DeepSeekHarnessProductBridge({
      serverUrl: 'https://deepseek-harness.test',
      fetch: async input => new Request(input).url.endsWith('/authorization-requests')
        ? Response.json({ success: true, data: { state: 'state-12345678', authorizationUrl: 'https://login.example.test/dingtalk' } })
        : Response.json({ success: true, data: {
          status: 'authorized', session: { sessionToken: 'private-employee-token', refreshToken: 'private-login', expiresAt, refreshExpiresAt: expiresAt + 2592000,
            employee: { employeeId: 'employee-1', employeeName: 'Employee', teamId: '' } }, extraSecret: 'private-employee-token',
        } }),
    })
    try {
      await bridge.invoke('auth.beginDingTalk')
      const result = await bridge.invoke('auth.pollDingTalk', { state: 'state-12345678' })
      expect(result).toEqual({ status: 'authorized', session: { authenticated: true,
        employeeId: 'employee-1', displayName: 'Employee', expiresAt: String(expiresAt), loginExpiresAt: String(expiresAt + 2592000) } })
      expect(JSON.stringify(result)).not.toContain('private-employee-token')
    } finally { await bridge.dispose() }
  })

  it.each(['expired', 'invalid'] as const)('ends an unusable DingTalk authorization when it becomes %s', async (status) => {
    const bridge = {
      getSession: () => ({ authenticated: false }),
      invoke: (method: string) => {
        if (method === 'auth.beginDingTalk') {
          return Promise.resolve({ state: 'state-12345678', authorizationUrl: 'https://login.example.test/dingtalk' })
        }
        if (method === 'auth.pollDingTalk') return Promise.resolve({ status, session: null })
        return Promise.resolve({})
      },
    }

    await expect(ensureDingTalkSession(bridge, () => Promise.resolve(), { pollMs: 0 }))
      .rejects.toBeInstanceOf(DingTalkAuthorizationTimeoutError)
  })

  it('refreshes a restored session before trusting it', async () => {
    let session = { authenticated: true }
    const calls: string[] = []
    const bridge = {
      getSession: () => session,
      invoke: (method: string) => {
        calls.push(method)
        if (method === 'auth.refresh') session = { authenticated: true }
        return Promise.resolve({})
      },
    }
    await expect(ensureDingTalkSession(bridge, () => Promise.resolve())).resolves.toEqual({ authenticated: true })
    expect(calls).toEqual(['auth.refresh'])
  })

  it.each([
    { sub2api: 'https://MODELS.example.test/' },
    { sub2api: 'https://MODELS.example.test', litellm: 'https://old.example.test/v1' },
    { sub2api: 'https://MODELS.example.test/v1' },
    { sub2api: 'https://MODELS.example.test/v1', litellm: 'https://old.example.test/v1' },
  ])('keeps inference credentials on the main-process bootstrap boundary: %j', async (endpoints) => {
    const bridge = new DeepSeekHarnessProductBridge({
      serverUrl: 'https://deepseek-harness.test',
      sessionToken: 'employee-session',
      fetch: () => Promise.resolve(Response.json({ success: true, data: {
        modelApiKey: 'virtual-key', endpoints, models: ['deepseek-v4-pro'],
      } })),
    })
    await expect(bridge.loadRuntimeBootstrap()).resolves.toEqual({
      modelApiKey: 'virtual-key', modelBaseURL: 'https://models.example.test/v1', models: ['deepseek-v4-pro'],
    })
    await bridge.dispose()
  })

  it('requests only the published build when checking for updates', async () => {
    const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://deepseek-harness.test', sessionToken: 'employee-session',
      fetch: async (input) => {
        expect(String(input)).toBe('https://deepseek-harness.test/api/v1/bootstrap/build')
        return Response.json({ success: true, data: 2026121505 })
      } })
    try { await expect(bridge.loadMacBuild()).resolves.toBe(2026121505) }
    finally { await bridge.dispose() }
  })

  it('reports missing model access separately from invalid configuration', async () => {
    const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://deepseek-harness.test', sessionToken: 'employee-session',
      fetch: () => Promise.resolve(Response.json({ success: true, data: {
        modelApiKey: '', endpoints: { sub2api: 'https://models.example.test/v1' }, models: ['chat'],
      } })),
    })
    await expect(bridge.loadRuntimeBootstrap()).rejects.toThrow('当前账号未开通模型访问')
    await bridge.dispose()
  })

  it.each([{ endpoints: { litellm: 'https://old.example.test/v1' } }, { endpoints: { sub2api: null } },
    { models: [] }, { models: [''] }, { models: ['duplicate', 'duplicate'] },
    { models: ['model\nforged'] }, { models: [' model'] }, { models: ['model\u00a0'] },
    { modelApiKey: 'key\nforged' }])('rejects malformed inference configuration: %j', async (input) => {
    const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://deepseek-harness.test', sessionToken: 'employee-session',
      fetch: () => Promise.resolve(Response.json({ success: true, data: {
        modelApiKey: 'virtual-key', endpoints: { sub2api: 'https://models.example.test/v1' }, models: ['deepseek-v4-pro'], ...input,
      } })),
    })
    await expect(bridge.loadRuntimeBootstrap()).rejects.toThrow('invalid runtime bootstrap')
    await bridge.dispose()
  })

  it.each(['file:///private/model', 'https://user:secret@models.example.test/v1',
    'https://models.example.test/v1?key=secret', 'https://models.example.test/v1#private'])(
    'rejects an inference endpoint outside the company URL policy: %s', async (sub2api) => {
      const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://deepseek-harness.test', sessionToken: 'employee-session',
        fetch: () => Promise.resolve(Response.json({ success: true, data: {
          modelApiKey: 'virtual-key', endpoints: { sub2api }, models: ['deepseek-v4-pro'],
        } })),
      })
      try { await expect(bridge.loadRuntimeBootstrap()).rejects.toThrow('invalid inference endpoint') }
      finally { await bridge.dispose() }
    },
  )

  it('requests the selected catalog page and size', async () => {
    const client = new DeepSeekHarnessApiClient({
      baseUrl: 'https://deepseek-harness.test',
      getSessionToken: () => undefined,
      fetch: async (input) => {
        expect(input instanceof Request ? input.url : input.toString()).toBe('https://deepseek-harness.test/api/v1/libraries?page=2&size=1')
        return Response.json({ success: true, data: [{ id: 'two' }], pageIndex: 2, pageSize: 1, totalCount: 2, totalPages: 2 })
      },
    })
    await expect(client.list<{ id: string }>('/api/v1/libraries', 2, 1)).resolves.toMatchObject({ data: [{ id: 'two' }], pageIndex: 2, pageSize: 1 })
  })

  it('fails when a catalog page omits pagination metadata', async () => {
    const client = new DeepSeekHarnessApiClient({
      baseUrl: 'https://deepseek-harness.test',
      getSessionToken: () => undefined,
      fetch: () => Promise.resolve(new Response(JSON.stringify({ success: true, data: [{ id: 'one' }] }), { status: 200 })),
    })
    await expect(client.list('/api/v1/libraries')).rejects.toMatchObject({ code: 'INVALID_PAGE_RESPONSE', status: 502 })
  })

  it('binds authenticated requests to the employee and CSRF-protects writes', async () => {
    const requests: Request[] = []
    const client = new DeepSeekHarnessApiClient({
      baseUrl: 'https://deepseek-harness.test',
      getSessionToken: () => 'employee-session',
      getEmployeeId: () => 'employee-1',
      fetch: (input, init) => {
        requests.push(new Request(input, init))
        return Promise.resolve(Response.json({ success: true, data: { sessionToken: 'rotated' } }))
      },
    })
    await client.refreshSession('remembered-login')
    expect(requests).toHaveLength(1)
    const request = requests[0]
    if (request === undefined) throw new Error('expected one authenticated request')
    expect(request.headers.get('authorization')).toBe('Bearer employee-session')
    expect(request.headers.get('x-deepseek-harness-employee-id')).toBe('employee-1')
    expect(request.headers.get('x-requested-with')).toBe('XMLHttpRequest')
  })

})
