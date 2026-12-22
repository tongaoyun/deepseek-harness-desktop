/* oxlint-disable -- Imported community source keeps its upstream style. */
/** AgentSpec persona adapter; package installation declarations are never executed. */
import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { COMPANY_CONTENT_MAX_BYTES } from '@deepseek-harness/product/content-paths'
import { companyResourceVersionSchema } from '@deepseek-harness/product/company-content'
import { agentSpecSlugSchema, AGENT_SPEC_TEXT_MAX_BYTES, agentSpecManifest, agentSpecPrompt } from '@deepseek-harness/product/agent-spec'
import { hasFileCode, readContentFile } from '@deepseek-harness/product/content-files'
import type { ExpertSummary } from './expert-contract.ts'
import { z } from 'zod'
import { ZH_DIVISION } from './names.ts'
import { ExpertError } from './expert-error.ts'

/** Read literal instructions with the immutable package directory exposed to native file tools.
 * @param root - Fixed package directory.
 * @param signal - Persona request lifetime.
 * @returns Native persona instructions.
 */
export async function readPackagePrompt(root: string, signal?: AbortSignal): Promise<{ prompt: string }> {
  const text = async (relative: string, optional = false) => {
    try {
      const bytes = await readContentFile(join(root, relative), AGENT_SPEC_TEXT_MAX_BYTES, signal)
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch (error) { if (optional && hasFileCode(error, 'ENOENT')) return ''; throw error }
  }
  return { prompt: agentSpecPrompt(await text('config/SOUL.md'), await text('config/AGENTS.md', true), root) }
}
/** Discover one manifest per expert package; all reference and template files remain available.
 * @param root - Installed expert catalog directory.
 * @returns Metadata indexed by package identifier.
 */
export async function readPackageCatalog(root: string): Promise<Map<string, ExpertSummary>> {
  const experts = new Map<string, ExpertSummary>()
  let metadata: z.infer<typeof companyResourceVersionSchema>[] = []
  try {
    const bytes = await readContentFile(join(root, '..', 'catalog.json'), COMPANY_CONTENT_MAX_BYTES)
    const index = z.object({ resources: z.array(companyResourceVersionSchema), dependencies: z.array(companyResourceVersionSchema) }).parse(JSON.parse(bytes.toString('utf8')))
    metadata = [...index.resources, ...index.dependencies]
  } catch (error) { if (!hasFileCode(error, 'ENOENT')) throw error }
  for (const entry of (await readdir(root, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory() || !agentSpecSlugSchema.safeParse(entry.name).success) throw new ExpertError('专家包目录无效', 'EXPERT_INVALID_CONTENT')
    const bytes = await readContentFile(join(root, entry.name, 'manifest.json'), AGENT_SPEC_TEXT_MAX_BYTES)
    const manifest = agentSpecManifest(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    if (manifest.worker.suggested_name !== entry.name) throw new ExpertError('AgentSpec 标识与目录不一致', 'EXPERT_INVALID_CONTENT')
    const ref = metadata.find(item => item.resourceKey === 'experts/' + entry.name)
    experts.set(entry.name, { slug: entry.name, name: ref?.name ?? entry.name, nameEn: ref?.name ?? entry.name, description: manifest.description,
      descriptionEn: '', ...(ref ? { packageVersion: ref.version, packageSha256: ref.sha256 } : {}), emoji: '🧩', division: ref?.catalog.division ?? 'specialized', divisionZh: ZH_DIVISION[ref?.catalog.division ?? 'specialized'] ?? 'specialized', avatar: Number(ref?.catalog.avatar ?? 0), custom: false })
  }
  return experts
}
