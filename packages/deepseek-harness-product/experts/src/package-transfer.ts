/** AgentSpec package import and export over native Remote. */
import { agentSpecManifest, agentSpecSlugSchema } from '@deepseek-harness/product/agent-spec'
import { validateContentFiles } from '@deepseek-harness/product/company-content'
import { readContentTree } from '@deepseek-harness/product/content-files'
import { customExpertInputSchema, type CustomExpertInput } from './expert-contract.ts'
import { expertDescriptionSummary } from './package-manifest.ts'
import { ExpertError } from './expert-error.ts'

/** Product package access, including complete reference and template files. */
export interface ExpertPackageSource {
  /** Read the selected source without mixing published versions or personal package digests.
   * @param slug - Selected expert identifier.
   * @param signal - Native request cancellation.
   * @returns Complete package files.
   */
  read(slug: string, signal: AbortSignal): Promise<{ resourceKey: string; files: Record<string, string> }>
}
/** Host-owned package source service. */
export const EXPERT_PACKAGE_SOURCE = 'agencyExpertPackages'

/** Decode the editor fields from a validated, single-expert file tree. */
export function expertPackageFields(files: Readonly<Record<string, string>>, prefix: string) {
  const relative = Object.fromEntries(Object.entries(files).map(([path, value]) => [path.slice(prefix.length), value]))
  const { 'manifest.json': manifest, 'config/SOUL.md': soul, 'config/AGENTS.md': agents, ...resources } = relative
  const decode = (encoded: string) => new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(encoded, 'base64'))
  return { manifest: decode(manifest), prompt: decode(soul), ...('config/AGENTS.md' in relative ? { agents: decode(agents) } : {}), resources }
}

/** Decode one validated AgentSpec package into editable fields.
 * @param files - Complete base64-encoded package files.
 * @returns Editable expert draft.
 */
export function importExpertPackage(files: Record<string, string>): CustomExpertInput {
  const entries = Object.keys(files).filter(path => /^experts\/[^/]+\/manifest\.json$/u.test(path))
  if (entries.length !== 1) throw new ExpertError('请选择一个完整的 AgentSpec 包', 'EXPERT_INVALID_INPUT')
  const prefix = entries[0].slice(0, -'manifest.json'.length)
  if (Object.keys(files).some(path => !path.startsWith(prefix))) throw new ExpertError('一次只能导入一个专家包', 'EXPERT_INVALID_INPUT')
  const validated = validateContentFiles(files)
  const fields = expertPackageFields(validated, prefix)
  const manifest = agentSpecManifest(fields.manifest)
  const parsed = customExpertInputSchema.safeParse({
    name: manifest.name ?? manifest.worker.suggested_name.slice(0, 40), description: expertDescriptionSummary(manifest.description),
    division: manifest.category ?? 'specialized', avatar: manifest.avatar, examples: manifest.examples, ...fields,
  })
  if (!parsed.success) throw new ExpertError('专家包字段不符合规范，请检查名称、分类及内容长度', 'EXPERT_INVALID_INPUT')
  return parsed.data
}

/** Read a complete immutable expert package without following symbolic links.
 * @param root - Exact installed package directory.
 * @param slug - Package identifier.
 * @param signal - Native request cancellation.
 * @param expectedSha256 - Digest from the catalog when this is an indexed package.
 * @returns Validated base64-encoded package files.
 */
export async function readExpertPackage(
  root: string, slug: string, signal?: AbortSignal, expectedSha256?: string,
): Promise<Record<string, string>> {
  if (!agentSpecSlugSchema.safeParse(slug).success) throw new ExpertError('专家标识无效', 'EXPERT_INVALID_INPUT')
  const { files } = await readContentTree(root, {}, signal)
  return validateContentFiles(Object.fromEntries(Object.entries(files).map(([path, value]) => [`experts/${slug}/${path}`, value])), expectedSha256)
}
