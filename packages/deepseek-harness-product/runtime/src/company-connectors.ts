/** Company connectors as official MCP servers, limited to the tools the company catalogue declares. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-mcp-manager'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import { createHash } from 'node:crypto'
import {
  ConnectorCatalogueSchema, type CompanyConnectorSource, type ConnectorCatalogue, type ConnectorRequirement, type ConnectorServer,
} from '@deepseek-harness/product/connectors'
import { productFailure } from '@deepseek-harness/product/errors'
import type { DeepSeekHarnessProductIpc } from './deepseek-harness-product-ipc.ts'

/** Services the connector registrations need; the MCP manager provides them all in the official Web profile. */
export const CONNECTOR_SERVICES = ['mcpManager', 'systemPrompt', 'tools'] as const

/** Connection policy of company connectors. */
export interface CompanyConnectorConfig {
  /** Interval between catalogue checks in milliseconds. */
  readonly refreshIntervalMs: number
  /** Longest wait for one tool call in milliseconds. */
  readonly toolCallTimeoutMs: number
}

interface Registered { readonly server: ConnectorServer; readonly signature: string; readonly dispose: () => void }

const SERVER_PREFIX = 'company-'
const MAX_SERVER_NAME = 32

/** Name a connector inside the MCP manager.
 * @param id - Company connector identifier.
 * @returns A stable name within the official character and length limits.
 */
export function connectorServerName(id: string): string {
  const name = `${SERVER_PREFIX}${id}`
  if (/^[A-Za-z0-9_-]+$/u.test(name) && name.length <= MAX_SERVER_NAME) return name
  const hash = createHash('sha256').update(id).digest('hex').slice(0, 8)
  return `${name.replaceAll(/[^A-Za-z0-9_-]/gu, '_').slice(0, MAX_SERVER_NAME - hash.length - 1)}-${hash}`
}

/** Match a registered tool name against one declared tool; the official MCP client appends a hash to names it rewrites. */
function isTool(registered: string, server: string, declared: string): boolean {
  const joined = `mcp__${server}__${declared}`
  const normalized = joined.replaceAll(/[^A-Za-z0-9_-]/gu, '_')
  if (normalized === joined && joined.length <= 64) return registered === joined
  return registered.length <= 64 && registered.slice(0, -13) === normalized.slice(0, 51) && /_[a-f0-9]{12}$/u.test(registered)
}

/** Keeps registered servers equal to the catalogue; a failed check leaves the current servers in place. */
export class CompanyConnectors implements CompanyConnectorSource {
  readonly #registered = new Map<string, Registered>()
  #names: ConnectorCatalogue['names'] = {}
  #refreshing: Promise<void> | undefined
  #reported: string | undefined

  /**
   * Start checking the catalogue for the lifetime of the given context.
   * @param ctx - Context holding {@link CONNECTOR_SERVICES}.
   * @param product - Main-process product transport.
   * @param config - Refresh interval and tool deadline.
   */
  constructor(private readonly ctx: Context, private readonly product: Pick<DeepSeekHarnessProductIpc, 'invoke'>,
    private readonly config: CompanyConnectorConfig) {
    const lifetime = new AbortController()
    this.#signal = lifetime.signal
    ctx.systemPrompt.section({ name: 'company-connectors', order: ctx.systemPrompt.getSectionOrder('MCP_SERVERS'),
      interpolate: false, text: () => this.#guidance() })
    ctx.on('tools/pre-execute', (exec, next) => {
      const access = this.#access(exec.name)
      if (access?.tool !== 'WRITE') return next()
      return Promise.resolve({ kind: 'ask', reason: `${exec.name} changes company data and needs the employee's approval.`, displayReason: {
        zh: `“${access.connector}”将修改公司系统中的数据，请确认。`, en: `"${access.connector}" will change data in a company system. Allow it?`,
      } })
    })
    ctx.tools.guard((exec) => {
      const access = this.#access(exec.name)
      return access !== undefined && access.tool === undefined
        ? `${exec.name} is not declared by the company connector catalogue.` : undefined
    })
    const timer = setInterval(() => { void this.refresh() }, config.refreshIntervalMs)
    timer.unref()
    ctx.effect(() => () => { clearInterval(timer); lifetime.abort() }, 'company connector checks')
    ctx.provide('companyConnectors', this)
    void this.refresh()
  }

  readonly #signal: AbortSignal

  /** Check declared connectors against the registered servers; one still making its first connection counts as ready. */
  requirements(connectors: Readonly<Record<string, readonly string[]>>): readonly ConnectorRequirement[] {
    const states = new Map(this.ctx.mcpManager.list().map(entry => [entry.name, entry.status.state]))
    return Object.entries(connectors).map(([id, tools]) => {
      const name = connectorServerName(id)
      const server = this.#registered.get(name)?.server
      const state = states.get(name)
      return { id, name: this.#names[id] ?? id, ready: server !== undefined && (state === 'connected' || state === 'connecting')
        && tools.every(tool => server.tools.some(declared => declared.name === tool)) }
    })
  }

  /** Check the catalogue once; concurrent callers share the check.
   * @returns After registrations match the catalogue, or after the failure is logged.
   */
  refresh(): Promise<void> {
    this.#refreshing ??= this.#check().finally(() => { this.#refreshing = undefined })
    return this.#refreshing
  }

  async #check(): Promise<void> {
    let catalogue: ConnectorCatalogue
    try {
      catalogue = ConnectorCatalogueSchema.parse(await this.product.invoke('runtime.connectors.list', undefined, this.#signal))
    } catch (error) {
      if (this.#signal.aborted) return
      const { code } = productFailure(error)
      if (code === 'EMPLOYEE_UNAUTHORIZED' || code === 'PRODUCT_HOST_IDENTITY_CHANGED') {
        for (const current of this.#registered.values()) current.dispose()
        this.#registered.clear()
        this.#names = {}
        if (this.#reported !== code) this.ctx.logger.warn(`Company connectors cleared (${code})`)
        this.#reported = code
        return
      }
      // An outage repeats on every check; report it once until a check succeeds.
      if (this.#reported !== code) this.ctx.logger.warn(`Company connectors could not be checked (${code}); connected ones stay available`)
      this.#reported = code
      return
    }
    if (this.#signal.aborted) return
    this.#reported = undefined
    this.#names = catalogue.names
    const wanted = new Map(catalogue.servers.map(server => [connectorServerName(server.id), server]))
    for (const [name, current] of this.#registered) {
      const next = wanted.get(name)
      if (next !== undefined && JSON.stringify(next) === current.signature) continue
      current.dispose()
      this.#registered.delete(name)
    }
    for (const [name, server] of wanted) if (!this.#registered.has(name)) this.#register(name, server)
  }

  #register(name: string, server: ConnectorServer): void {
    try {
      const dispose = this.ctx.mcpManager.register(name, { transport: 'streamable-http', url: server.url, headers: server.headers,
        toolLoading: 'on-demand', toolCallTimeoutMs: this.config.toolCallTimeoutMs })
      this.#registered.set(name, { server, signature: JSON.stringify(server), dispose })
    } catch (error) {
      this.ctx.logger.error(`Company connector ${server.id} could not be registered: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Find the connector and declared access of a tool; undefined for tools outside company connectors. */
  #access(tool: string): { readonly connector: string; readonly tool: 'READ' | 'WRITE' | undefined } | undefined {
    for (const [name, { server }] of this.#registered) {
      if (!tool.startsWith(`mcp__${name}__`)) continue
      if (tool === `mcp__${name}__load_tools`) return { connector: server.name, tool: 'READ' }
      return { connector: server.name, tool: server.tools.find(declared => isTool(tool, name, declared.name))?.access }
    }
    return undefined
  }

  #guidance(): string {
    if (this.#registered.size === 0) return ''
    return ['## Company connectors',
      'These MCP servers reach company systems as the signed-in employee. Use them instead of guessing business data or browsing internal sites.'
      + ' In replies, use the connector name below, not the server name or "MCP". Tools that change company data ask the employee for approval first.',
      [...this.#registered].map(([name, { server }]) => `- ${name}: ${server.name}${server.summary === '' ? '' : ` — ${server.summary}`}`).join('\n'),
    ].join('\n\n')
  }
}
