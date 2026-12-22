import { expect, it, onTestFinished } from 'vitest'
import { DeepSeekHarnessProductBridge } from '../src/bridge.ts'

const connector = { id: 'erp', name: 'ERP', summary: null, ready: true, status: 'ready', authorizationStatus: 'NOT_REQUIRED', version: '3',
  transport: 'streamable-http', url: 'https://product.test/api/v1/connectors/erp/mcp', authMode: 'employee-bearer', headers: null,
  tools: [{ name: 'tiktok_product_get', displayName: '查询商品', access: 'READ' }] }
const mail = { ...connector, id: 'mail', name: '邮箱', authMode: 'oauth', ready: false, authorizationStatus: 'REQUIRED' }

function fixture(connectors: readonly unknown[], reply?: (request: Request) => Response) {
  const requests: Request[] = []
  const bridge = new DeepSeekHarnessProductBridge({
    serverUrl: 'https://product.test', sessionToken: 'employee-session',
    initialSession: { authenticated: true, employeeId: 'employee' },
    fetch: async (input, init) => {
      const request = new Request(input, init)
      requests.push(request)
      const { pathname } = new URL(request.url)
      if (pathname !== '/api/v1/connectors' && reply) return reply(request)
      return Response.json({ success: true, data: connectors, pageIndex: 1, pageSize: 100, totalCount: connectors.length, totalPages: 1 })
    },
  })
  onTestFinished(() => bridge.dispose())
  return { bridge, requests }
}

it('shows what the employee can do without exposing endpoints', async () => {
  const { bridge } = fixture([connector, mail, { ...mail, id: 'granted', ready: true, authorizationStatus: 'AUTHORIZED' },
    { ...connector, id: 'local', transport: 'stdio' }, { ...connector, id: 'secret', headers: { 'X-Key': '${KEY}' } }])
  const views = await bridge.invoke('connectors.list', {}) as readonly Record<string, unknown>[]
  expect(views.map(view => [view.id, view.state, view.revocable])).toEqual([
    ['erp', 'ready', false], ['mail', 'authorize', false], ['granted', 'ready', true], ['local', 'unavailable', false], ['secret', 'unavailable', false]])
  expect(JSON.stringify(views)).not.toContain('https://')
})

it('rejects a catalogue that repeats a connector', async () => {
  const { bridge } = fixture([connector, connector])
  await expect(bridge.invoke('connectors.list', {})).rejects.toMatchObject({ code: 'INVALID_SERVER_RESPONSE' })
})

it('returns only a web page for authorization and revokes by identity', async () => {
  let authorizationUrl = 'https://login.example.test/authorize'
  const { bridge, requests } = fixture([], request => request.method === 'DELETE' ? new Response(null, { status: 204 })
    : Response.json({ success: true, data: { connectorId: 'mail', authorizationUrl } }))
  await expect(bridge.invoke('connectors.authorize', { id: 'mail' })).resolves.toBe(authorizationUrl)
  authorizationUrl = 'file:///etc/passwd'
  await expect(bridge.invoke('connectors.authorize', { id: 'mail' })).rejects.toThrow()
  await expect(bridge.invoke('connectors.revoke', { id: 'mail' })).resolves.toBe(true)
  await expect(bridge.invoke('connectors.revoke', { id: '../libraries' })).rejects.toThrow()
  expect(requests.map(request => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
    'POST /api/v1/connectors/mail/authorization-requests', 'POST /api/v1/connectors/mail/authorization-requests',
    'DELETE /api/v1/connectors/mail/authorization'])
})

it('forwards an MCP request with the employee session and returns error replies unread', async () => {
  const { bridge, requests } = fixture([], () => new Response('denied', { status: 403 }))
  const response = await bridge.forwardConnector({ id: 'erp', version: '3' },
    { method: 'POST', body: '{}', headers: { 'content-type': 'application/json' } }, new AbortController().signal)
  expect([response.status, await response.text()]).toEqual([403, 'denied'])
  const headers = requests[0]!.headers
  expect([headers.get('authorization'), headers.get('x-harness-connector-version')]).toEqual(['Bearer employee-session', '3'])
})
