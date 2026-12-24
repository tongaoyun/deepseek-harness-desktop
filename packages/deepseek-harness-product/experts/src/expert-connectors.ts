/** Company connectors an expert declares, checked against the product Host when it is present. */
import type { Context } from '@deepseek-ai/cordis'
import type { CompanyConnectorSource, ConnectorRequirement } from '@deepseek-harness/product/connectors'

/** Describe an expert's declared connectors.
 * @param ctx - Host context; without the product Host no company connector is available.
 * @param connectors - Tool names by connector identifier.
 * @returns One entry per declared connector.
 */
export function connectorRequirements(
  ctx: Context, connectors: Readonly<Record<string, readonly string[]>>,
): readonly ConnectorRequirement[] {
  const source = ctx.get('companyConnectors') as CompanyConnectorSource | undefined
  return source?.requirements(connectors) ?? Object.keys(connectors).map(id => ({ id, name: id, ready: false }))
}
