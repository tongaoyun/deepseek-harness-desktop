/** Company connector catalogue and personal authorization; upstream credentials stay on the server. */
import { z } from 'zod'
import type { DeepSeekHarnessApiClient } from './http-client.ts'
import { ProductError } from './errors.ts'

const id = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/u)
const PAGE_SIZE = 100
/** Upper bound on catalogue pages; a larger catalogue is a server fault, not something to truncate silently. */
const MAX_PAGES = 10

const catalogueConnectorSchema = z.object({
  id, name: z.string().min(1), summary: z.string().nullable().transform(value => value ?? ''),
  ready: z.boolean(), status: z.string(), authorizationStatus: z.string(), version: z.string().min(1).max(128),
  transport: z.enum(['streamable-http', 'stdio']), url: z.string(), authMode: z.enum(['none', 'employee-bearer', 'oauth']),
  headers: z.record(z.string(), z.string()).nullable().transform(value => value ?? {}),
  tools: z.array(z.object({ name: z.string().min(1).max(128), displayName: z.string(), access: z.enum(['READ', 'WRITE']) })).readonly(),
})

/** One connector the employee may use, as the server catalogue describes it. */
export type CatalogueConnector = z.infer<typeof catalogueConnectorSchema>

/** What the employee can do with a connector now. */
export type ConnectorState = 'ready' | 'authorize' | 'unavailable'

/** Connector fields shown to the employee. */
export const ConnectorViewSchema = z.object({
  id, name: z.string().min(1), summary: z.string(), state: z.enum(['ready', 'authorize', 'unavailable']),
  revocable: z.boolean(), tools: z.array(z.string()).readonly(),
}).readonly()
/** Connector as the connector dialog receives it. */
export type ConnectorView = z.infer<typeof ConnectorViewSchema>

/** One connected server as the Host registers it with the official MCP manager. */
export const ConnectorServerSchema = z.object({
  id, name: z.string().min(1), summary: z.string(), url: z.url(), headers: z.record(z.string(), z.string()),
  tools: z.array(z.object({ name: z.string().min(1), access: z.enum(['READ', 'WRITE']) })).readonly(),
}).readonly()
/** Endpoint and declared tools of one usable connector. */
export type ConnectorServer = z.infer<typeof ConnectorServerSchema>

/** Usable connectors, and the names of every connector the employee can see. */
export const ConnectorCatalogueSchema = z.object({
  servers: z.array(ConnectorServerSchema).readonly(), names: z.record(z.string(), z.string()),
}).readonly()
/** Connector catalogue as the Host receives it. */
export type ConnectorCatalogue = z.infer<typeof ConnectorCatalogueSchema>

/** One connector an expert declares, and whether its tools can be called now. */
export interface ConnectorRequirement {
  readonly id: string
  readonly name: string
  readonly ready: boolean
}

/** Connector state supplied by the product Host to preinstalled plugins. */
export interface CompanyConnectorSource {
  /** Check declared connectors against the registered ones.
   * @param connectors - Tool names by connector identifier.
   * @returns One entry per declared connector.
   */
  requirements(connectors: Readonly<Record<string, readonly string[]>>): readonly ConnectorRequirement[]
}

/** Read the complete catalogue visible to the employee.
 * @param api - Employee-authenticated client.
 * @param signal - Request lifetime.
 * @returns Every visible connector in server order.
 */
export async function readConnectors(api: DeepSeekHarnessApiClient, signal: AbortSignal): Promise<readonly CatalogueConnector[]> {
  const connectors: CatalogueConnector[] = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const result = await api.list('/api/v1/connectors', page, PAGE_SIZE, signal)
    connectors.push(...z.array(catalogueConnectorSchema).parse(result.data))
    if (page >= result.totalPages) {
      if (new Set(connectors.map(connector => connector.id)).size !== connectors.length) break
      return connectors
    }
  }
  throw new ProductError('INVALID_SERVER_RESPONSE', 'Connector catalogue is inconsistent', true)
}

/** Decide whether the desktop can run a connector now.
 * @param connector - Catalogue entry.
 * @returns `authorize` when only the employee's authorization is missing; entries needing local commands or secrets are unavailable.
 */
export function connectorState(connector: CatalogueConnector): ConnectorState {
  if (connector.status !== 'ready' || connector.transport !== 'streamable-http' || connector.tools.length === 0
    || Object.keys(connector.headers).length > 0) return 'unavailable'
  if (connector.ready) return 'ready'
  return connector.authMode === 'oauth' ? 'authorize' : 'unavailable'
}

/** Project a catalogue entry for the connector dialog.
 * @param connector - Catalogue entry.
 * @returns Employee-visible fields without endpoints or versions.
 */
export function connectorView(connector: CatalogueConnector): ConnectorView {
  return { id: connector.id, name: connector.name, summary: connector.summary, state: connectorState(connector),
    revocable: connector.authMode === 'oauth' && connector.authorizationStatus === 'AUTHORIZED',
    tools: connector.tools.map(tool => tool.displayName || tool.name) }
}

/** Start the employee's authorization in the provider's page.
 * @param api - Employee-authenticated client.
 * @param connectorId - Connector to authorize.
 * @param signal - Request lifetime.
 * @returns Provider page to open in the system browser.
 */
export async function beginConnectorAuthorization(api: DeepSeekHarnessApiClient, connectorId: unknown,
  signal: AbortSignal): Promise<string> {
  const connector = id.parse(connectorId)
  const launch = z.object({ connectorId: z.literal(connector), authorizationUrl: z.url({ protocol: /^https?$/u }) })
    .parse(await api.request(`/api/v1/connectors/${encodeURIComponent(connector)}/authorization-requests`, { method: 'POST', signal }))
  return launch.authorizationUrl
}

/** Delete the employee's authorization.
 * @param api - Employee-authenticated client.
 * @param connectorId - Connector to disconnect.
 * @param signal - Request lifetime.
 */
export async function revokeConnectorAuthorization(api: DeepSeekHarnessApiClient, connectorId: unknown,
  signal: AbortSignal): Promise<void> {
  await api.requestNoContent(`/api/v1/connectors/${encodeURIComponent(id.parse(connectorId))}/authorization`, { method: 'DELETE', signal })
}
