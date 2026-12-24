/** AgentSpec persona adapter; package installation declarations are never executed. */
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { COMPANY_CONTENT_MAX_BYTES } from '@deepseek-harness/product/content-paths'
import { agentSpecSlugSchema, AGENT_SPEC_TEXT_MAX_BYTES, agentSpecInstructions, agentSpecManifest, agentSpecPrompt, type AgentSpecManifest } from '@deepseek-harness/product/agent-spec'
import { hasFileCode, readContentFile } from '@deepseek-harness/product/content-files'
import type { ExpertSummary } from './expert-contract.ts'
import { z } from 'zod'
import { ZH_DIVISION } from './names.ts'
import { ExpertError } from './expert-error.ts'

/** Everything one expert package says about how to work, read from a single immutable version. */
export interface ExpertPersona {
  /** Instructions for the native subagent, including the package's resource directory. */
  readonly prompt: string
  /** The author's instructions, as shown to employees. */
  readonly instructions: string
  readonly examples: readonly string[]
  /** Tools the expert needs, by company connector identifier. */
  readonly connectors: Readonly<Record<string, readonly string[]>>
}

/** Combine the files of one package into its persona.
 * @param manifest - Validated package metadata.
 * @param soul - Expert identity and responsibilities.
 * @param agents - Optional working rules.
 * @param root - Fixed package directory exposed to native file tools.
 * @returns Persona for display and for the native subagent.
 */
export function expertPersona(manifest: AgentSpecManifest, soul: string, agents: string, root: string): ExpertPersona {
  const instructions = agentSpecInstructions(soul, agents)
  return { prompt: agentSpecPrompt(instructions, root), instructions,
    examples: manifest.examples ?? [], connectors: manifest.connectors ?? {} }
}

/** Read one installed package's persona.
 * @param root - Fixed package directory.
 * @param signal - Persona request lifetime.
 * @returns Persona whose literal instructions are unchanged.
 */
export async function readPackagePersona(root: string, signal?: AbortSignal): Promise<ExpertPersona> {
  const text = async (relative: string, optional = false) => {
    try {
      const bytes = await readContentFile(join(root, relative), AGENT_SPEC_TEXT_MAX_BYTES, signal)
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch (error) { if (optional && hasFileCode(error, 'ENOENT')) return ''; throw error }
  }
  return expertPersona(agentSpecManifest(await text('manifest.json')), await text('config/SOUL.md'), await text('config/AGENTS.md', true), root)
}
const installedVersionSchema = z.object({ resourceKey: z.string(), version: z.string(), sha256: z.string() })

/** Discover one manifest per expert package; all reference and template files remain available.
 * @param root - Installed expert catalog directory.
 * @returns Metadata indexed by package identifier.
 */
export async function readPackageCatalog(root: string): Promise<Map<string, ExpertSummary>> {
  const experts = new Map<string, ExpertSummary>()
  let versions: z.infer<typeof installedVersionSchema>[] = []
  try {
    const bytes = await readContentFile(join(root, '..', 'catalog.json'), COMPANY_CONTENT_MAX_BYTES)
    versions = z.object({ resources: z.array(installedVersionSchema) }).parse(JSON.parse(bytes.toString('utf8'))).resources
  } catch (error) { if (!hasFileCode(error, 'ENOENT')) throw error }
  for (const entry of (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !agentSpecSlugSchema.safeParse(entry.name).success) throw new ExpertError('专家包目录无效', 'EXPERT_INVALID_CONTENT')
    const bytes = await readContentFile(join(root, entry.name, 'manifest.json'), AGENT_SPEC_TEXT_MAX_BYTES)
    const manifest = agentSpecManifest(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (manifest.worker.suggested_name !== entry.name) throw new ExpertError('AgentSpec 标识与目录不一致', 'EXPERT_INVALID_CONTENT')
    const ref = versions.find(item => item.resourceKey === 'experts/' + entry.name)
    const division = manifest.category ?? 'specialized'
    experts.set(entry.name, {
      slug: entry.name, name: manifest.name ?? entry.name, description: manifest.description,
      ...(ref ? { packageVersion: ref.version, packageSha256: ref.sha256 } : {}),
      division, divisionZh: ZH_DIVISION[division] ?? division, avatar: manifest.avatar ?? 0, custom: false,
    })
  }
  return experts
}
