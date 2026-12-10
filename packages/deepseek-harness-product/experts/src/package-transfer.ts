/** AgentSpec package import and export over native Remote. */
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { agentSpecManifest, companyContentRelease, contentDigest, COMPANY_CONTENT_MAX_BYTES, COMPANY_CONTENT_MAX_FILES } from '@deepseek-harness/product/company-content'
import { readContentFile } from '@deepseek-harness/product/content-files'
import { CUSTOM_EXPERT_SLUG, customExpertInputSchema, type CustomExpertInput } from './expert-contract.ts'
import { expertDescriptionSummary } from './package-manifest.ts'

/** Product package access, including complete reference and template files. */
export interface ExpertPackageSource {
  /** Read the selected source without mixing published versions or personal package digests.
   * @param slug - Selected expert identifier.
   * @param signal - Native request cancellation.
   * @returns Complete package files and catalog display metadata.
   */
  read(slug: string, signal: AbortSignal): Promise<{ resourceKey: string; files: Record<string, string>; catalog: Record<string, string> }>
}
/** Host-owned package source service. */
export const EXPERT_PACKAGE_SOURCE = 'agencyExpertPackages'

/** Decode the editor fields from a validated, single-expert file tree. */
export function expertPackageFields(files: Readonly<Record<string, string>>, prefix: string) {
  const relative = Object.fromEntries(Object.entries(files).map(([path, value]) => [path.slice(prefix.length), value]))
  const { 'manifest.json': manifest, 'config/SOUL.md': soul, 'config/AGENTS.md': agents, ...resources } = relative
  const decode = (encoded: string) => new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(encoded, 'base64'))
  return { manifest: decode(manifest), prompt: decode(soul), ...(agents === undefined ? {} : { agents: decode(agents) }), resources }
}

/** Decode one validated AgentSpec package into editable fields.
 * @param files - Complete base64-encoded package files.
 * @returns Editable expert draft.
 */
export function importExpertPackage(files: Record<string, string>): CustomExpertInput {
  const entries = Object.keys(files).filter(path => /^experts\/[^/]+\/manifest\.json$/u.test(path))
  if (entries.length !== 1) throw new Error('请选择一个完整的 AgentSpec 包')
  const prefix = entries[0].slice(0, -'manifest.json'.length)
  if (Object.keys(files).some(path => !path.startsWith(prefix))) throw new Error('一次只能导入一个专家包')
  const validated = companyContentRelease({ version: '1.0.0', sha256: contentDigest(files), files }).files
  const fields = expertPackageFields(validated, prefix)
  const manifest = agentSpecManifest(fields.manifest)
  return customExpertInputSchema.parse({ name: manifest.worker.suggested_name.slice(0, 40), description: expertDescriptionSummary(manifest.description),
    division: 'specialized', ...fields })
}

/** Read a complete immutable company package without following symbolic links.
 * @param root - Installed expert catalog directory.
 * @param slug - Package identifier.
 * @param signal - Native request cancellation.
 * @returns Validated base64-encoded package files.
 */
export async function readExpertPackage(root: string, slug: string, signal: AbortSignal): Promise<Record<string, string>> {
  if (!CUSTOM_EXPERT_SLUG.test(slug)) throw new Error('专家标识无效')
  const files: Record<string, string> = {}
  let bytes = 0
  const walk = async (relative: string): Promise<void> => {
    signal.throwIfAborted()
    const target = join(root, slug, relative), info = await lstat(target)
    if (info.isSymbolicLink()) throw new Error('专家包包含不安全路径')
    if (info.isDirectory()) {
      for (const name of await readdir(target)) await walk(relative ? relative + '/' + name : name)
    } else {
      if (!info.isFile() || Object.keys(files).length >= COMPANY_CONTENT_MAX_FILES) throw new Error('专家包超过限制')
      const content = await readContentFile(target, COMPANY_CONTENT_MAX_BYTES - bytes, signal)
      bytes += content.byteLength
      files[`experts/${slug}/${relative}`] = content.toString('base64')
    }
  }
  await walk('')
  return { ...companyContentRelease({ version: '1.0.0', sha256: contentDigest(files), files }).files }
}
