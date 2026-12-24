import { agentSpecManifest, agentSpecSlugSchema } from '@deepseek-harness/product/agent-spec'
import { contentPackageVersion } from '@deepseek-harness/product/content-paths'
/** Immutable personal AgentSpec files; Settings references are updated separately. */
import { join } from 'node:path'
import { contentDigest, validateContentFiles } from '@deepseek-harness/product/company-content'
import { contentDirectory, installContentTree } from '@deepseek-harness/product/content-files'
import { customExpertInputSchema, type CustomExpert, type CustomExpertInput } from './expert-contract.ts'
import { expertPackageFields, readExpertPackage } from './package-transfer.ts'
import { assembleExpertPackage } from './package-manifest.ts'
import { expertPersona, type ExpertPersona } from './package-catalog.ts'
import { ExpertError } from './expert-error.ts'

/** Encode an editable AgentSpec package without dropping resource files.
 * @param slug - Immutable package identifier.
 * @param input - Validated editor fields and resources.
 * @returns Complete base64-encoded package files.
 */
export function expertPackageFiles(slug: string, input: CustomExpertInput): Record<string, string> {
  const files = assembleExpertPackage(customExpertInputSchema.parse(input), slug)
  return validateContentFiles(files)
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
    await installContentTree(join(parent, hash), { files: relativeFiles }, () => this.readFiles(slug, hash))
    return { packageVersion: contentPackageVersion(hash), packageSha256: hash }
  }
  /** Read and validate a saved package for editing.
   * @param expert - Settings metadata with an exact package reference.
   * @returns Complete editable fields.
   */
  async read(expert: CustomExpert): Promise<CustomExpertInput & { slug: string }> {
    const files = await this.readFiles(expert.slug, expert.packageSha256)
    const { packageVersion: _version, packageSha256: _hash, ...metadata } = expert
    const fields = expertPackageFields(files, `experts/${expert.slug}/`)
    return { ...metadata, ...fields, examples: agentSpecManifest(fields.manifest).examples }
  }
  /** Compose literal instructions with the resource root.
   * @param expert - Exact expert reference.
   * @returns Persona for display and for the native subagent.
   */
  async persona(expert: CustomExpert): Promise<ExpertPersona> {
    const files = await this.readFiles(expert.slug, expert.packageSha256)
    const { manifest, prompt, agents = '' } = expertPackageFields(files, `experts/${expert.slug}/`)
    return expertPersona(agentSpecManifest(manifest), prompt, agents, join(await this.root(), expert.slug, expert.packageSha256))
  }
  /** Verify the complete saved directory and read its files without following symbolic links.
   * @param slug - Package identifier.
   * @param hash - Expected full SHA-256.
   * @param signal - Optional cancellation for directory checks and bounded file reads.
   * @returns Validated base64-encoded package files; unknown entries, duplicate paths and digest changes fail without modifying storage.
   */
  async readFiles(slug: string, hash: string, signal?: AbortSignal): Promise<Record<string, string>> {
    signal?.throwIfAborted()
    if (!agentSpecSlugSchema.safeParse(slug).success || !/^[a-f0-9]{64}$/u.test(hash)) throw new ExpertError('Invalid expert package reference', 'EXPERT_INVALID_CONTENT')
    const employeeRoot = await this.root(), parent = join(employeeRoot, slug), root = join(parent, hash)
    await contentDirectory(employeeRoot)
    await contentDirectory(parent)
    return readExpertPackage(root, slug, signal, hash)
  }
}
