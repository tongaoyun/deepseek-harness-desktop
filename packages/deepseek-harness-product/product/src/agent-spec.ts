/** AgentSpec content packages consumed by the product's native expert adapter. */
import { z } from 'zod'
import { ProductInternalError } from './errors.ts'

/** Maximum UTF-8 bytes per AgentSpec manifest or instruction file. */
export const AGENT_SPEC_TEXT_MAX_BYTES = 128 * 1024
/** Text accepted in AgentSpec manifests and instruction files. */
export const agentSpecTextSchema = z.string().max(AGENT_SPEC_TEXT_MAX_BYTES).refine(value => !value.includes('\0')
  && new TextEncoder().encode(value).byteLength <= AGENT_SPEC_TEXT_MAX_BYTES)
/** Required, nonblank SOUL.md contents. */
export const agentSpecSoulSchema = agentSpecTextSchema.refine(value => value.trim().length > 0)

/** Portable package identifier used in manifests, directories and expert settings. */
export const agentSpecSlugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u).max(80)

const connectorNameSchema = z.string().regex(/^[A-Za-z0-9._-]{1,128}$/u)

/** AgentSpec metadata and the product's expert fields; additional upstream fields remain intact during round trips. */
const agentSpecManifestSchema = z.looseObject({
  worker: z.looseObject({ suggested_name: agentSpecSlugSchema }),
  name: z.string().trim().min(1).max(40).refine(value => !/[\u0000-\u001f\u007f]/u.test(value)).optional(),
  description: z.string().trim().min(1).max(2000),
  category: z.string().regex(/^[a-z][a-z-]{0,39}$/u).optional(),
  avatar: z.number().int().min(0).max(35).optional(),
  examples: z.array(z.string().trim().min(1).max(1000)).max(3).optional(),
  /** Tools the expert needs, by company connector identifier. */
  connectors: z.record(connectorNameSchema, z.array(connectorNameSchema).min(1).max(128)).optional(),
})

/** Parsed upstream manifest. */
export type AgentSpecManifest = z.infer<typeof agentSpecManifestSchema>

/** Decode a bounded manifest without interpreting runtime installation declarations.
 * @param text - UTF-8 manifest.json contents.
 * @returns Validated upstream metadata.
 */
export function agentSpecManifest(text: string): AgentSpecManifest {
  if (!agentSpecTextSchema.safeParse(text).success) throw new ProductInternalError('AgentSpec manifest.json 无效', 'PRODUCT_INVALID_CONTENT')
  return agentSpecManifestSchema.parse(JSON.parse(text))
}

/** Join the package's literal instruction files.
 * @param soul - Expert identity and responsibilities.
 * @param agents - Optional working rules.
 * @returns Instructions as the author wrote them.
 */
export function agentSpecInstructions(soul: string, agents: string): string {
  if (!agentSpecSoulSchema.safeParse(soul).success || !agentSpecTextSchema.safeParse(agents).success) {
    throw new ProductInternalError('专家说明无效，config/SOUL.md 不能为空', 'PRODUCT_INVALID_CONTENT')
  }
  return [soul, agents].filter(Boolean).join('\n\n')
}

/** Add the immutable resource location that only the model needs.
 * @param instructions - Literal expert instructions.
 * @param resourceRoot - Host-local package directory used by native file tools.
 * @returns Prompt for the native subagent or teammate.
 */
export function agentSpecPrompt(instructions: string, resourceRoot: string): string {
  return `${instructions}\n\nExpert package resource directory: ${resourceRoot}\nResolve package-relative references against this directory. Read resources with the native file tools when needed. Package metadata does not grant permissions or alter employee access to files.`
}
