import { contentPackageVersion } from '@deepseek-harness/product/content-paths'
/** Immutable personal AgentSpec files; Settings references are updated separately. */
import { join } from 'node:path'
import { agentSpecPrompt, companyContentRelease, contentDigest } from '@deepseek-harness/product/company-content'
import { contentDirectory, installContentTree, readContentTree } from '@deepseek-harness/product/content-files'
import { customExpertInputSchema, type CustomExpert, type CustomExpertInput } from './expert-contract.ts'
import { assembleExpertPackage } from './package-manifest.ts'

/** Encode an editable AgentSpec package without dropping resource files.
 * @param slug - Immutable package identifier.
 * @param input - Validated editor fields and resources.
 * @returns Complete base64-encoded package files.
 */
export function expertPackageFiles(slug: string, input: CustomExpertInput): Record<string, string> {
  const files = assembleExpertPackage(customExpertInputSchema.parse(input), slug)
  return { ...companyContentRelease({ version: '1.0.0', sha256: contentDigest(files), files }).files }
}

/** Employee-isolated package storage, addressed by content digest. */
export class ExpertPackageStore {
  /** Create employee-isolated package storage.
   * @param root - Resolves the currently authenticated employee directory.
   */
  constructor(private readonly root: () => Promise<string>) {}
  /** Stage and atomically install an immutable package; failed cleanup retains the installation failure as its cause.
   * @param slug - Package identifier.
   * @param input - Complete editable package.
   * @returns Immutable version and full digest.
   */
  async save(slug: string, input: CustomExpertInput): Promise<{ packageVersion: string; packageSha256: string }> {
    const files = expertPackageFiles(slug, input), hash = contentDigest(files)
    const root = await this.root()
    await contentDirectory(root, true)
    const parent = join(root, slug)
    await contentDirectory(parent, true)
    const prefix = `experts/${slug}/`
    const relativeFiles = Object.fromEntries(Object.entries(files).map(([path, encoded]) => [path.slice(prefix.length), encoded]))
    await installContentTree(join(parent, hash), { metadata: '.package-index.json', files: relativeFiles,
      document: JSON.stringify(Object.keys(files)) }, () => this.readFiles(slug, hash))
    return { packageVersion: contentPackageVersion(hash), packageSha256: hash }
  }
  /** Read and validate a saved package for editing.
   * @param expert - Settings metadata with an exact package reference.
   * @returns Complete editable fields.
   */
  async read(expert: CustomExpert): Promise<CustomExpertInput & { slug: string }> {
    const files = await this.readFiles(expert.slug, expert.packageSha256)
    const prefix = `experts/${expert.slug}/`
    const text = (path: string) => new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(files[prefix + path] ?? '', 'base64'))
    const { packageVersion: _version, packageSha256: _hash, ...metadata } = expert
    const resources = Object.fromEntries(Object.entries(files).filter(([path]) => !['manifest.json', 'config/SOUL.md', 'config/AGENTS.md'].includes(path.slice(prefix.length))).map(([path, value]) => [path.slice(prefix.length), value]))
    return { ...metadata, prompt: text('config/SOUL.md'),
      ...Object.hasOwn(files, prefix + 'config/AGENTS.md') ? { agents: text('config/AGENTS.md') } : {},
      manifest: text('manifest.json'), resources }
  }
  /** Compose literal instructions with the resource root.
   * @param expert - Exact expert reference.
   * @returns Native subagent instructions.
   */
  async prompt(expert: CustomExpert): Promise<string> {
    const value = await this.read(expert)
    return agentSpecPrompt(value.prompt, value.agents ?? '', join(await this.root(), expert.slug, expert.packageSha256))
  }
  /** Verify the complete saved directory and read every indexed file without following symbolic links.
   * @param slug - Package identifier.
   * @param hash - Expected full SHA-256.
   * @param signal - Optional cancellation for directory checks and bounded file reads.
   * @returns Validated base64-encoded package files; unknown entries, duplicate paths and digest changes fail without modifying storage.
   */
  async readFiles(slug: string, hash: string, signal?: AbortSignal): Promise<Record<string, string>> {
    signal?.throwIfAborted()
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug) || !/^[a-f0-9]{64}$/u.test(hash)) throw new Error('Invalid expert package reference')
    const employeeRoot = await this.root(), parent = join(employeeRoot, slug), root = join(parent, hash)
    await contentDirectory(employeeRoot)
    await contentDirectory(parent)
    const stored = await readContentTree(root, { metadata: '.package-index.json' }, signal)
    const files = Object.fromEntries(Object.entries(stored.files).map(([path, encoded]) => [`experts/${slug}/${path}`, encoded]))
    const index = stored.metadata
    if (!Array.isArray(index) || index.length !== Object.keys(files).length
      || new Set(index).size !== index.length || index.some(path => typeof path !== 'string' || !Object.hasOwn(files, path))) {
      throw new Error('个人专家文件目录与保存版本不一致，请重新导入或编辑后保存')
    }
    return { ...companyContentRelease({ version: contentPackageVersion(hash), sha256: hash, files }).files }
  }
}
