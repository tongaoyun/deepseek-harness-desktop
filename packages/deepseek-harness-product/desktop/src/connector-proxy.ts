/** Loopback endpoint through which the Host reaches company connectors without receiving the employee session. */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream } from 'node:stream/web'
import { connectorState, type CatalogueConnector, type ConnectorServer } from '@deepseek-harness/product/connectors'
import { productFailure } from '@deepseek-harness/product/errors'

/** The server rejects larger MCP requests. */
const MAX_REQUEST_BYTES = 4 * 1024 * 1024
const REQUEST_HEADERS = ['accept', 'content-type', 'mcp-protocol-version', 'mcp-session-id', 'last-event-id'] as const
const RESPONSE_HEADERS = ['content-type', 'cache-control', 'mcp-session-id', 'retry'] as const

/** Sends one connector request as the signed-in employee. */
export type ForwardConnector = (connector: { readonly id: string; readonly version: string }, init: RequestInit,
  signal: AbortSignal) => Promise<Response>

/** Serves only connectors of the latest catalogue, to callers holding this launch's local key. */
export class ConnectorProxy {
  readonly #key = randomBytes(32).toString('base64url')
  readonly #requests = new Set<AbortController>()
  #connectors = new Map<string, CatalogueConnector>()
  #listening: Promise<{ readonly server: Server; readonly origin: string }> | undefined
  #closed = false

  /** @param forward - Authenticated transport owned by the product bridge. */
  constructor(private readonly forward: ForwardConnector) {}

  /** Replace the served catalogue and describe its usable servers for the Host.
   * @param connectors - Complete catalogue visible to the employee.
   * @returns Direct endpoints for connectors without company authentication, loopback endpoints for the others.
   */
  async publish(connectors: readonly CatalogueConnector[]): Promise<readonly ConnectorServer[]> {
    const usable = connectors.filter(connector => connectorState(connector) === 'ready')
    const proxied = usable.filter(connector => connector.authMode !== 'none')
    const origin = proxied.length === 0 ? '' : (await this.#listen()).origin
    this.#connectors = new Map(proxied.map(connector => [connector.id, connector]))
    return usable.map(connector => ({
      id: connector.id, name: connector.name, summary: connector.summary,
      tools: connector.tools.map(({ name, access }) => ({ name, access })),
      // The version in the path makes the Host reconnect when the catalogue changes.
      ...connector.authMode === 'none' ? { url: connector.url, headers: {} } : {
        url: `${origin}/${encodeURIComponent(connector.id)}/${encodeURIComponent(connector.version)}`,
        headers: { authorization: `Bearer ${this.#key}` },
      },
    }))
  }

  /** Clear published connectors and abort in-flight requests on sign-out. */
  clear(): void {
    this.#connectors.clear()
    for (const request of this.#requests) request.abort()
  }

  /** Stop accepting requests and end active streams. */
  async close(): Promise<void> {
    this.#closed = true
    this.#connectors.clear()
    for (const request of this.#requests) request.abort()
    const listening = await this.#listening?.catch(() => undefined)
    if (listening === undefined) return
    const { promise, resolve } = Promise.withResolvers<undefined>()
    listening.server.close(() => { resolve(undefined) })
    listening.server.closeAllConnections()
    await promise
  }

  #listen(): Promise<{ readonly server: Server; readonly origin: string }> {
    this.#listening ??= new Promise<{ server: Server; origin: string }>((resolve, reject) => {
      const server = createServer((request, response) => { void this.#serve(request, response) })
      // MCP streams stay open while a tool runs; the company server bounds idle time.
      server.requestTimeout = 0
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        resolve({ server, origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}` })
      })
    }).catch((error: unknown) => { this.#listening = undefined; throw error })
    return this.#listening
  }

  async #serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const controller = new AbortController()
    this.#requests.add(controller)
    response.once('close', () => { controller.abort() })
    try {
      if (this.#closed || !this.#authorized(request.headers.authorization)) { refuse(response, 401, 'CONNECTOR_REQUEST_REFUSED'); return }
      const [id, version, ...rest] = (request.url ?? '').slice(1).split('/').map(decodeURIComponent)
      const connector = id === undefined ? undefined : this.#connectors.get(id)
      if (connector === undefined || connector.version !== version || rest.length > 0) { refuse(response, 404, 'CONNECTOR_NOT_FOUND'); return }
      const { method = 'GET' } = request
      if (!['GET', 'POST', 'DELETE'].includes(method)) { refuse(response, 405, 'METHOD_NOT_ALLOWED'); return }
      const body = await readBody(request)
      if (body === undefined) { refuse(response, 413, 'CONNECTOR_REQUEST_TOO_LARGE'); return }
      const headers = new Headers()
      for (const name of REQUEST_HEADERS) {
        const value = request.headers[name]
        if (typeof value === 'string') headers.set(name, value)
      }
      const upstream = await this.forward({ id: connector.id, version: connector.version },
        { method, headers, ...body.length === 0 ? {} : { body } }, controller.signal)
      for (const name of RESPONSE_HEADERS) {
        const value = upstream.headers.get(name)
        if (value !== null) response.setHeader(name, value)
      }
      response.writeHead(upstream.status)
      if (upstream.body === null) response.end()
      else await pipeline(Readable.fromWeb(upstream.body as ReadableStream), response)
    } catch (error) {
      if (response.headersSent) response.destroy()
      else refuse(response, 502, productFailure(error).code)
    } finally { this.#requests.delete(controller) }
  }

  #authorized(header: string | undefined): boolean {
    const expected = Buffer.from(`Bearer ${this.#key}`)
    const actual = Buffer.from(header ?? '')
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  }
}

async function readBody(request: IncomingMessage): Promise<Buffer<ArrayBuffer> | undefined> {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    length += chunk.length
    if (length > MAX_REQUEST_BYTES) return undefined
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function refuse(response: ServerResponse, status: number, code: string): void {
  if (response.destroyed) return
  response.writeHead(status, { 'content-type': 'application/json' })
  response.end(JSON.stringify({ error: code }))
}
