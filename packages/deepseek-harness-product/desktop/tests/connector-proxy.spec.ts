/** Loopback connector endpoint over real HTTP. */
import type { CatalogueConnector } from '@deepseek-harness/product/connectors'
import { ProductError } from '@deepseek-harness/product/errors'
import { expect, it, onTestFinished, vi } from 'vitest'
import { ConnectorProxy, type ForwardConnector } from '../src/connector-proxy.ts'

const entry: CatalogueConnector = { id: 'erp-mcp', name: 'ERP', summary: '', ready: true, status: 'ready', authorizationStatus: 'NOT_REQUIRED',
  version: 'v 1', transport: 'streamable-http', url: '/api/v1/connectors/erp-mcp/mcp', authMode: 'employee-bearer', headers: {},
  tools: [{ name: 'shop', displayName: '店铺', access: 'READ' }] }

function proxy(forward: ForwardConnector) {
  const service = new ConnectorProxy(forward)
  onTestFinished(() => service.close())
  return service
}

it('forwards only MCP headers and keeps the local key away from the company server', async () => {
  const forward = vi.fn<ForwardConnector>(async () => new Response('event: message\n\n', { status: 200,
    headers: { 'content-type': 'text/event-stream', 'mcp-session-id': 's1', 'set-cookie': 'secret=1' } }))
  const [server] = await proxy(forward).publish([entry])
  const response = await fetch(server!.url, { method: 'POST', body: '{"id":1}',
    headers: { ...server!.headers, 'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18', cookie: 'x=1' } })
  expect(await response.text()).toBe('event: message\n\n')
  expect(response.headers.get('mcp-session-id')).toBe('s1')
  expect(response.headers.get('set-cookie')).toBeNull()
  const [connector, init] = forward.mock.calls[0]!
  expect(connector).toEqual({ id: 'erp-mcp', version: 'v 1' })
  const headers = new Headers(init.headers)
  expect([headers.get('mcp-protocol-version'), headers.get('authorization'), headers.get('cookie')]).toEqual(['2025-06-18', null, null])
  expect(init.body).toEqual(Buffer.from('{"id":1}'))
})

it('refuses callers without the key, outdated versions, unknown connectors and oversized requests', async () => {
  const forward = vi.fn<ForwardConnector>()
  const service = proxy(forward)
  const [server] = await service.publish([entry])
  const { origin } = new URL(server!.url)
  const { headers } = server!
  expect((await fetch(server!.url, { method: 'POST', body: '{}' })).status).toBe(401)
  expect((await fetch(`${origin}/erp-mcp/old`, { headers })).status).toBe(404)
  expect((await fetch(`${origin}/other/v1`, { headers })).status).toBe(404)
  expect((await fetch(server!.url, { method: 'PUT', headers, body: '{}' })).status).toBe(405)
  expect((await fetch(server!.url, { method: 'POST', headers, body: 'x'.repeat(4 * 1024 * 1024 + 1) })).status).toBe(413)
  await service.publish([])
  expect((await fetch(server!.url, { headers })).status).toBe(404)
  expect(forward).not.toHaveBeenCalled()
})

it('reports a transport failure by code and ends active streams on close', async () => {
  const signals: AbortSignal[] = []
  const service = proxy(async (_connector, _init, signal) => {
    signals.push(signal)
    if (signals.length === 1) throw new ProductError('PRODUCT_NETWORK_UNAVAILABLE', 'Offline', true)
    return new Response(new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('open')) } }))
  })
  const [server] = await service.publish([entry])
  const failed = await fetch(server!.url, { headers: server!.headers })
  expect([failed.status, await failed.json()]).toEqual([502, { error: 'PRODUCT_NETWORK_UNAVAILABLE' }])
  const streaming = await fetch(server!.url, { headers: server!.headers })
  const body = streaming.text().catch((error: unknown) => error)
  await service.close()
  expect(await body).toBeInstanceOf(Error)
  expect(signals[1]?.aborted).toBe(true)
})

it('publishes only usable connectors and connects open ones directly', async () => {
  const servers = await proxy(vi.fn<ForwardConnector>()).publish([
    { ...entry, id: 'open', authMode: 'none', url: 'http://erp.test/mcp' }, { ...entry, id: 'mail', authMode: 'oauth', ready: false },
    { ...entry, id: 'local', transport: 'stdio' }, { ...entry, id: 'keyed', headers: { 'x-key': 'NAME' } },
  ])
  expect(servers).toEqual([{ id: 'open', name: 'ERP', summary: '', url: 'http://erp.test/mcp', headers: {}, tools: [{ name: 'shop', access: 'READ' }] }])
})
