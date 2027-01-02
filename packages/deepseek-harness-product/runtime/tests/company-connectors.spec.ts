/** Company connectors through the official MCP manager and a loopback MCP server. */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { createScope } from '@deepseek-ai/dsh-scope'
import { renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import type { ConnectorServer } from '@deepseek-harness/product/connectors'
import { ProductError } from '@deepseek-harness/product/errors'
import { expect, it, onTestFinished, vi } from 'vitest'
import { managerProfile } from '../../../mcp/mcp-manager/tests/profile-fixture.ts'
import { CompanyConnectors, connectorServerName } from '../src/company-connectors.ts'
import { toolHost } from './tool-host.ts'

const TOOLS = ['tiktok_shop_search', 'order.get', 'tiktok_listing_draft_create', 'debug_dump']

/** Minimal stateless MCP endpoint recording tool calls and the credentials it received. */
async function erp() {
  const calls: string[] = []
  const keys = new Set<string | undefined>()
  const server = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = []
      for await (const chunk of request as AsyncIterable<Buffer>) chunks.push(chunk)
      if (request.method !== 'POST') { response.writeHead(405).end(); return }
      keys.add(request.headers.authorization)
      const message = JSON.parse(Buffer.concat(chunks).toString()) as {
        id?: number
        method: string
        params?: { name?: string; protocolVersion?: string }
      }
      if (message.id === undefined) { response.writeHead(202).end(); return }
      const result = () => {
        if (message.method === 'initialize') return {
          protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'erp', version: '1' } }
        if (message.method === 'tools/list') return { tools: TOOLS.map(name => ({ name, description: `Runs ${name}.`, inputSchema: { type: 'object' } })) }
        if (message.method !== 'tools/call') return undefined
        calls.push(message.params?.name ?? '')
        return { content: [{ type: 'text', text: 'done' }] }
      }
      const value = result()
      response.setHeader('content-type', 'application/json')
      response.end(JSON.stringify({ jsonrpc: '2.0', id: message.id, ...value === undefined ? { error: { code: -32601, message: 'Unknown method' } } : { result: value } }))
    })()
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  onTestFinished(async () => { server.closeAllConnections(); await new Promise((resolve) => { server.close(resolve) }) })
  return { calls, keys, url: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/mcp` }
}

function connector(url: string, changes: Partial<ConnectorServer> = {}): ConnectorServer {
  return { id: 'erp', name: '公司 ERP', summary: '查询店铺和刊登', url, headers: { authorization: 'Bearer local-key' }, tools: [
    { name: 'tiktok_shop_search', access: 'READ' }, { name: 'order.get', access: 'READ' }, { name: 'tiktok_listing_draft_create', access: 'WRITE' },
  ], ...changes }
}

const catalogue = (servers: ConnectorServer[], names: Record<string, string> = {}) => ({ servers,
  names: { ...Object.fromEntries(servers.map(server => [server.id, server.name])), ...names } })

async function fixture(invoke: () => Promise<unknown>) {
  const ctx = await toolHost()
  await managerProfile(ctx)
  let connectors!: CompanyConnectors
  const plugin = ctx.plugin({ inject: ['mcpManager', 'systemPrompt', 'tools'], apply(scope: Context) {
    connectors = new CompanyConnectors(scope, { invoke: vi.fn(invoke) }, { refreshIntervalMs: 60_000, toolCallTimeoutMs: 5000 })
  } })
  await plugin.await()
  await connectors.refresh()
  const holder: { ctx?: Context } = {}
  const agent = holder as Agent
  await ctx.plugin({ inject: ['tools'], apply(inner: Context) { holder.ctx = createScope(inner, agent).ctx } })
  const call = (name: string, args: Record<string, unknown> = {}) => executeToolFixture(ctx, {
    callId: ToolCallId(name), name, arguments: args, signal: new AbortController().signal, agent,
  })
  return { ctx, plugin, connectors, call, list: () => ctx.mcpManager.list(),
    connected: () => vi.waitFor(() => { expect(ctx.mcpManager.list()[0]?.status.state).toBe('connected') }, { timeout: 5000 }) }
}

it('runs declared read tools, asks before changes and refuses undeclared tools', async () => {
  const server = await erp()
  const b = await fixture(async () => catalogue([connector(server.url)]))
  await b.connected()
  expect(await b.call('mcp__company-erp__load_tools', { tools: TOOLS })).toMatchObject({ isError: false })
  const order = b.ctx.tools.getAll().map(tool => tool.name)
  expect(order).not.toContain('mcp__company-erp__tiktok_shop_search')

  expect(await b.call('mcp__company-erp__tiktok_shop_search')).toMatchObject({ isError: false })
  const rewritten = (await b.call('mcp__company-erp__load_tools', { tools: ['order.get'] })).content[0]
  const name = /mcp__company-erp__order_get_[a-f0-9]{12}/u.exec(JSON.stringify(rewritten))?.[0]
  expect(await b.call(name!)).toMatchObject({ isError: false })
  // Without an approval surface the official pipeline turns the question into a refusal.
  expect(await b.call('mcp__company-erp__tiktok_listing_draft_create')).toMatchObject({ isError: true })
  expect(await b.call('mcp__company-erp__debug_dump')).toMatchObject({ isError: true })
  expect(server.calls).toEqual(['tiktok_shop_search', 'order.get'])
  expect([...server.keys]).toEqual(['Bearer local-key'])
})

it('follows catalogue changes, keeps servers through an outage and removes them with the plugin', async () => {
  const server = await erp()
  const invoke = vi.fn(async (): Promise<unknown> => catalogue([connector(server.url)]))
  const b = await fixture(invoke)
  await b.connected()
  expect(renderPrompt(await b.ctx.systemPrompt.assemble())).toContain('- company-erp: 公司 ERP — 查询店铺和刊登')

  invoke.mockRejectedValueOnce(new ProductError('PRODUCT_NETWORK_UNAVAILABLE', 'Offline', true))
  await b.connectors.refresh()
  expect(b.list().map(entry => entry.name)).toEqual(['company-erp'])

  invoke.mockResolvedValue(catalogue([connector(server.url, { headers: { authorization: 'Bearer next-key' } })]))
  await b.connectors.refresh()
  await vi.waitFor(() => { expect(server.keys).toContain('Bearer next-key') }, { timeout: 5000 })

  invoke.mockResolvedValue(catalogue([connector(server.url, { id: 'crm', name: 'CRM' })]))
  await b.connectors.refresh()
  await vi.waitFor(() => { expect(b.list().map(entry => entry.name)).toEqual(['company-crm']) })

  invoke.mockRejectedValueOnce(new ProductError('EMPLOYEE_UNAUTHORIZED', 'Signed out', false))
  await b.connectors.refresh()
  await vi.waitFor(() => { expect(b.list()).toEqual([]) })
  expect(renderPrompt(await b.ctx.systemPrompt.assemble())).not.toContain('company-crm')

  await b.plugin.dispose()
  await vi.waitFor(() => { expect(b.list()).toEqual([]) })
  expect(renderPrompt(await b.ctx.systemPrompt.assemble())).not.toContain('Company connectors')
})

it('reports which connectors declared by an expert can be used', async () => {
  const server = await erp()
  const b = await fixture(async () => catalogue([connector(server.url)], { crm: '客户系统' }))
  await b.connected()
  expect(b.connectors.requirements({ erp: ['order.get'], crm: ['find'], missing: ['find'] })).toEqual([
    { id: 'erp', name: '公司 ERP', ready: true }, { id: 'crm', name: '客户系统', ready: false }, { id: 'missing', name: 'missing', ready: false },
  ])
  expect(b.connectors.requirements({ erp: ['order.get', 'removed_tool'] })[0]?.ready).toBe(false)
})

it('derives distinct server names within the official limits', () => {
  expect(connectorServerName('erp-mcp')).toBe('company-erp-mcp')
  const names = ['a.b', 'a_b', `${'x'.repeat(40)}1`, `${'x'.repeat(40)}2`].map(connectorServerName)
  expect(new Set(names).size).toBe(4)
  for (const name of names) expect(name).toMatch(/^[A-Za-z0-9_-]{1,32}$/u)
})
