/** Immutable, employee-isolated files consumed by the preinstalled native plugins. */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { companyContentRelease, contentDigest, companyContentIndex, filesBelongToResource, validateContentFiles, type CompanyContentRelease, type CompanyResourceVersion } from '@deepseek-harness/product/company-content'
import type { CompanyContentRoots } from '@deepseek-harness/product/protocol'

import { contentDirectory, contentExists, installContentTree, readContentTree } from '@deepseek-harness/product/content-files'
import { ProductInternalError } from '@deepseek-harness/product/errors'

const releaseTree = { metadata: 'release.json', directories: ['experts'] }

async function cacheDirectory(root: string, employeeId: string, sha256: string): Promise<string> {
  if (!/^[a-f0-9]{64}$/u.test(sha256)) throw new ProductInternalError('公司内容版本无效', 'PRODUCT_INVALID_CONTENT')
  const employee = join(root, createHash('sha256').update(employeeId).digest('hex'))
  await contentDirectory(root, true)
  await contentDirectory(employee, true)
  return join(employee, sha256)
}

async function readCache(directory: string, version: string, sha256: string, signal: AbortSignal): Promise<Record<string, string>> {
  const { files, metadata } = await readContentTree(directory, releaseTree, signal)
  if (typeof metadata !== 'object' || metadata === null || !('sha256' in metadata) || metadata.sha256 !== sha256
    || !('version' in metadata) || metadata.version !== version) throw new ProductInternalError('公司内容缓存已损坏', 'PRODUCT_INVALID_CONTENT')
  try {
    const release = version === '0' && Object.keys(files).length === 0 ? companyContentRelease(null)
      : companyContentRelease({ version, sha256, files })
    if (release.sha256 !== sha256) throw new ProductInternalError('摘要不一致', 'PRODUCT_INVALID_CONTENT')
  } catch (cause) { throw new ProductInternalError('公司内容缓存已损坏', 'PRODUCT_INVALID_CONTENT', { cause }) }
  return files
}

/** Stage a complete release without overwriting files held by a running Host.
 * @param root - Existing main-owned user-data directory's private cache child.
 * @param employeeId - Authenticated employee, never supplied by a Renderer.
 * @param value - Authenticated server release.
 * @param signal - Startup cancellation.
 * @returns Immutable plugin directories; a Session can retain them across updates.
 */
export async function installCompanyContent(root: string, employeeId: string, value: unknown,
  signal: AbortSignal): Promise<CompanyContentRoots> {
  const release = companyContentRelease(value)
  signal.throwIfAborted()
  return installRelease(await cacheDirectory(root, employeeId, release.sha256), release, signal)
}

async function installRelease(directory: string, release: CompanyContentRelease, signal: AbortSignal): Promise<CompanyContentRoots> {
  await installContentTree(directory, { ...releaseTree, files: release.files,
    document: JSON.stringify({ version: release.version, sha256: release.sha256 }) },
  () => readCache(directory, release.version, release.sha256, signal), signal)
  signal.throwIfAborted()
  return { expertsRoot: join(directory, 'experts'), version: release.version, sha256: release.sha256 }
}

/** Restore and verify an immutable release without a remote request.
 * @param root - Main-owned company cache.
 * @param employeeId - Authenticated employee.
 * @param version - Version recorded in the latest pointer or Session binding.
 * @param sha256 - Canonical content digest recorded by main.
 * @param signal - Owning lifecycle cancellation.
 * @returns Verified directories; missing or damaged content fails without replacement.
 */
export async function restoreCompanyContent(root: string, employeeId: string, version: string, sha256: string,
  signal: AbortSignal): Promise<CompanyContentRoots> {
  const directory = await cacheDirectory(root, employeeId, sha256)
  await readCache(directory, version, sha256, signal)
  return { version, sha256, expertsRoot: join(directory, 'experts') }
}

/** Resolve an immutable resource independently of the active company catalog.
 * @param root - Main-owned company cache.
 * @param employeeId - Main-authenticated identity.
 * @param ref - Validated resource coordinates and file count when supplied by a catalog index.
 * @param load - Employee-authenticated exact-version reader.
 * @param signal - Owner cancellation; partial content is never installed.
 * @returns Verified original files and their immutable local directories.
 */
export async function installCompanyResource(root: string, employeeId: string,
  ref: Pick<CompanyResourceVersion, 'resourceKey' | 'version' | 'sha256'> & Partial<Pick<CompanyResourceVersion, 'fileCount'>>,
  load: (ref: Pick<CompanyResourceVersion, 'resourceKey' | 'version' | 'sha256'>, signal: AbortSignal) => Promise<unknown>,
  signal: AbortSignal): Promise<{ roots: CompanyContentRoots; files: Readonly<Record<string, string>> }> {
  signal.throwIfAborted()
  await contentDirectory(root, true)
  const directory = await cacheDirectory(join(root, 'resources'), employeeId, ref.sha256)
  let files: Readonly<Record<string, string>>
  const cached = await contentExists(directory)
  if (cached) files = await readCache(directory, ref.version, ref.sha256, signal)
  else {
    const payload = await load(ref, signal)
    if (typeof payload !== 'object' || payload === null || !('resourceKey' in payload) || payload.resourceKey !== ref.resourceKey
      || !('sha256' in payload) || payload.sha256 !== ref.sha256 || !('files' in payload)) throw new ProductInternalError('公司内容资源版本不匹配', 'PRODUCT_INVALID_CONTENT')
    files = companyContentRelease({ version: ref.version, sha256: ref.sha256, files: payload.files }).files
  }
  const paths = Object.keys(files)
  if (!filesBelongToResource(ref.resourceKey, paths) || ref.fileCount !== undefined && paths.length !== ref.fileCount) {
    throw new ProductInternalError('资源内容与版本索引不符', 'PRODUCT_INVALID_CONTENT')
  }
  signal.throwIfAborted()
  const { version, sha256 } = ref
  const roots = cached ? { version, sha256, expertsRoot: join(directory, 'experts') }
    : await installRelease(directory, { version, sha256, files }, signal)
  return { files, roots }
}

/** Download changed versions and atomically install a complete local catalog.
 * @param root - Employee-isolated cache owner.
 * @param employeeId - Main-authenticated identity.
 * @param value - Resource index from the server.
 * @param load - Exact-version reader retaining employee authentication in main.
 * @param signal - Owner cancellation; an incomplete catalog is never activated.
 * @returns Complete immutable roots for a new Session.
 */
export async function installCompanyIndex(root: string, employeeId: string, value: unknown,
  load: (ref: Pick<CompanyResourceVersion, 'resourceKey' | 'version' | 'sha256'>, signal: AbortSignal) => Promise<unknown>,
  signal: AbortSignal): Promise<CompanyContentRoots> {
  const index = companyContentIndex(value)
  if (!index) return installCompanyContent(root, employeeId, null, signal)
  const files: Record<string, string> = {}
  for (const ref of [...index.resources, ...index.dependencies]) {
    const { files: content } = await installCompanyResource(root, employeeId, ref, load, signal)
    for (const [path, encoded] of Object.entries(content)) {
      const target = index.dependencies.includes(ref)
        ? path.replace(/^experts\/([^/]+)\//u, `expert-versions/$1/${ref.sha256}/`) : path
      if (Object.hasOwn(files, target) && files[target] !== encoded) throw new ProductInternalError('公司内容版本冲突', 'PRODUCT_CONFLICT')
      files[target] = encoded
    }
  }
  files['catalog.json'] = Buffer.from(JSON.stringify(index)).toString('base64')
  signal.throwIfAborted()
  const validated = validateContentFiles(files)
  const sha256 = contentDigest(validated)
  return installRelease(await cacheDirectory(root, employeeId, sha256), { version: index.version, sha256, files: validated }, signal)
}
