import { expect, it, vi } from 'vitest'
import { DeepSeekHarnessProductBridge } from '../src/bridge.ts'
import { companyResourceRevision, contentDigest } from '../src/company-content.ts'

import { expertFiles } from './content-fixtures.ts'

const files = expertFiles('orders', 'Use approved tools.')
const input = { resourceKey: 'experts/orders', files }
it('looks up the exact display revision while keeping the package digest unchanged', async () => {
  const sha256 = contentDigest(files)
  const catalog = { name: '订单核对', division: 'business', avatar: '2' }
  const revision = companyResourceRevision(sha256, catalog)
  const requests: URL[] = []
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', sessionToken: 'secret',
    initialSession: { authenticated: true, employeeId: 'alice' }, fetch: async (url) => {
      const request = new URL(url instanceof Request ? url.url : url)
      requests.push(request)
      return Response.json({ success: true, data: request.searchParams.get('revision') === sha256
        ? { status: 'PUBLISHED', reviewNote: '' } : null })
    } })
  try {
    expect(await bridge.invoke('content.submissions.inspect', input)).toMatchObject({ status: { status: 'PUBLISHED' } })
    expect(await bridge.invoke('content.submissions.inspect', { ...input, catalog })).toMatchObject({ status: null })
    expect(requests.map(url => url.searchParams.get('sha256'))).toEqual([sha256, sha256])
    expect(requests.map(url => url.searchParams.get('revision'))).toEqual([sha256, revision])
    expect(companyResourceRevision(sha256, { avatar: '2', division: 'business', name: '订单核对' })).toBe(revision)
    expect(companyResourceRevision(sha256, { name: undefined })).toBe(sha256)
  } finally { await bridge.dispose() }
})

it.each([{ name: ' ' }, { avatar: '36' }, { division: 'business\n' }, { credentials: 'private' }])(
  'rejects invalid display metadata before querying or submitting company content: %j', async (catalog) => {
    const fetch = vi.fn<typeof globalThis.fetch>()
    const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', sessionToken: 'secret',
      initialSession: { authenticated: true, employeeId: 'alice' }, fetch })
    try {
      await expect(bridge.invoke('content.submissions.inspect', { ...input, catalog })).rejects.toThrow()
      await expect(bridge.invoke('content.submissions.submit', { ...input, catalog })).rejects.toThrow()
      expect(fetch).not.toHaveBeenCalled()
    } finally { await bridge.dispose() }
  },
)
it('validates native content, uploads one resource and keeps employee credentials in main', async () => {
  const requests: { path: string; body: unknown; authorization: string | null }[] = []
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', sessionToken: 'main-only-secret',
    initialSession: { authenticated: true, employeeId: 'alice' }, fetch: async (url, init) => {
      const path = new URL(url instanceof Request ? url.url : url).pathname
      if (path.startsWith('/api/v1/company-content/')) {
        const text = typeof init?.body === 'string' ? init.body : 'null'
        requests.push({ path, body: JSON.parse(text), authorization: new Headers(init?.headers).get('authorization') })
        return Response.json({ success: true, data: path.endsWith('submission-status') ? null : { status: 'SUBMITTED', reviewNote: '' } })
      }
      return Response.json({ success: true, data: [], pageIndex: 1, pageSize: 100, totalCount: 0, totalPages: 0 })
    } })
  try {
    expect(await bridge.invoke('content.submissions.inspect', input)).toEqual({ sha256: contentDigest(files), fileCount: 2, status: null })
    const result = await bridge.invoke('content.submissions.submit', input)
    expect(result).toEqual({ status: 'SUBMITTED', reviewNote: '' })
    expect(requests.at(-1)?.body).toEqual({ ...input, sha256: contentDigest(files) })
    expect(requests.at(-1)?.authorization).toBe('Bearer main-only-secret')
    expect(JSON.stringify(result)).not.toContain('main-only-secret')
    await expect(bridge.invoke('content.submissions.submit', { ...input, ownerEmployeeId: 'bob' })).rejects.toThrow()
    await expect(bridge.invoke('content.submissions.submit', { ...input, resourceKey: 'experts/other' })).rejects.toThrow()
    await expect(bridge.invoke('content.submissions.submit', { ...input, files: { ...files, '../secret': 'YQ==' } })).rejects.toThrow()
    expect(requests.filter(item => item.path.endsWith('/submissions'))).toHaveLength(1)
  } finally { await bridge.dispose() }
})
it('requires a real employee identity and cancels status requests with the caller', async () => {
  const unauthenticated = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test' })
  try { await expect(unauthenticated.invoke('content.submissions.submit', input)).rejects.toThrow('authentication') }
  finally { await unauthenticated.dispose() }
  const reached = Promise.withResolvers<undefined>()
  let signal: AbortSignal | undefined
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', sessionToken: 'secret',
    initialSession: { authenticated: true, employeeId: 'alice' }, fetch: vi.fn<typeof fetch>(async (_url, init) => {
      signal = init?.signal ?? undefined; reached.resolve(undefined)
      return new Promise<Response>((_resolve, reject) => signal?.addEventListener('abort', () => { reject(new Error('Request cancelled')) }, { once: true }))
    }) })
  try {
    const caller = new AbortController()
    const pending = bridge.invoke('content.submissions.inspect', input, caller.signal)
    const rejected = expect(pending).rejects.toThrow()
    await reached.promise; caller.abort(); await rejected
    expect(signal?.aborted).toBe(true)
  } finally { await bridge.dispose() }
})

it('lists the signed-in employee submissions page by page', async () => {
  const paths: string[] = []
  const bridge = new DeepSeekHarnessProductBridge({ serverUrl: 'https://product.test', sessionToken: 'secret',
    initialSession: { authenticated: true, employeeId: 'alice' }, fetch: async (url) => {
      const request = new URL(url instanceof Request ? url.url : url)
      paths.push(request.pathname + request.search)
      return Response.json({ success: true, data: [], pageIndex: 2, pageSize: 20, totalCount: 21, totalPages: 2 })
    } })
  try {
    expect(await bridge.invoke('content.submissions.list', { page: 2 })).toMatchObject({ pageIndex: 2, totalPages: 2 })
    expect(paths).toContain('/api/v1/company-content/submissions?page=2&size=20')
    await expect(bridge.invoke('content.submissions.list', { page: 1, employeeId: 'bob' })).rejects.toThrow()
  } finally { await bridge.dispose() }
})
