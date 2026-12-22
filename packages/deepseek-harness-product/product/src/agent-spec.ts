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

/** AgentSpec metadata; additional upstream fields remain intact during round trips. */
const agentSpecManifestSchema = z.looseObject({
  worker: z.looseObject({ suggested_name: agentSpecSlugSchema }),
  description: z.string().trim().min(1).max(2000),
  tags: z.array(z.string().trim().min(1).max(128)).max(64).optional(),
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

/** Compose literal expert instructions and the immutable resource location.
 * @param soul - Expert identity and responsibilities.
 * @param agents - Optional working rules.
 * @param resourceRoot - Host-local package directory used by native file tools.
 * @returns Instructions for the native subagent or teammate.
 */
export function agentSpecPrompt(soul: string, agents: string, resourceRoot: string): string {
  if (!agentSpecSoulSchema.safeParse(soul).success || !agentSpecTextSchema.safeParse(agents).success) {
    throw new ProductInternalError('专家说明无效，config/SOUL.md 不能为空', 'PRODUCT_INVALID_CONTENT')
  }
  return [soul, agents, `Expert package resource directory: ${resourceRoot}\nResolve package-relative references against this directory. Read resources with the native file tools when needed. Package metadata does not grant permissions or alter employee access to files.`].filter(Boolean).join('\n\n')
}
