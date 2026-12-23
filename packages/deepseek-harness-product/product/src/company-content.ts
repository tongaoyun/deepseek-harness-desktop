import { decodeCanonicalBase64 } from './base64.ts'
import { AGENT_SPEC_TEXT_MAX_BYTES, agentSpecManifest, agentSpecSoulSchema, agentSpecTextSchema } from './agent-spec.ts'
/** Company releases contain data for native plugins, never plugin executables or credentials. */
import { publishedTeamDocument } from './company-team.ts'
import { contentPackageVersion, COMPANY_CONTENT_MAX_BYTES, COMPANY_CONTENT_MAX_FILES, createArchivePathValidator } from './content-paths.ts'
import { z } from 'zod'
import { createHash } from 'node:crypto'
import { ProductInternalError } from './errors.ts'

/** One company-wide immutable release of expert and team documents. */
export interface CompanyContentRelease {
  readonly version: string
  readonly sha256: string
  readonly files: Readonly<Record<string, string>>
}

/** Validate portable filenames and the canonical digest before any filesystem write.
 * @param value - Authenticated server response, or null before the first publication.
 * @returns An immutable, validated release.
 */
export function companyContentRelease(value: unknown): CompanyContentRelease {
  if (value === null) return { version: '0', sha256: contentDigest({}), files: {} }
  if (typeof value !== 'object' || Array.isArray(value)
    || !('version' in value) || typeof value.version !== 'string' || value.version.length > 80
    || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u.test(value.version)
    || !('sha256' in value) || typeof value.sha256 !== 'string'
    || !('files' in value) || typeof value.files !== 'object' || value.files === null || Array.isArray(value.files)) {
    throw new ProductInternalError('公司内容格式无效', 'PRODUCT_INVALID_CONTENT')
  }
  const files = validateContentFiles(value.files, value.sha256)
  return Object.freeze({ version: value.version, sha256: value.sha256, files: Object.freeze(files) })
}

/** Validate file paths, package contents, and any supplied immutable digest.
 * @param input File map from a release or a local AgentSpec package.
 * @param expectedSha256 Digest supplied by the release or stored package reference.
 * @returns A detached map of validated canonical Base64 files.
 */
export function validateContentFiles(input: object, expectedSha256?: string): Record<string, string> {
  const expertRe =
    /^(?:experts\/[a-z0-9]+(?:-[a-z0-9]+)*|expert-versions\/[a-z0-9]+(?:-[a-z0-9]+)*\/[a-f0-9]{64})\/.+$/su
  const files: Record<string, string> = {}
  const validatePath = createArchivePathValidator((kind) => {
    throw new ProductInternalError(kind === 'conflict' ? '公司内容存在文件或目录名称冲突' : '公司内容包含非法路径或文件', 'PRODUCT_INVALID_CONTENT')
  })
  let bytes = 0
  if (Object.keys(input).length > COMPANY_CONTENT_MAX_FILES) throw new ProductInternalError('公司内容文件过多', 'PRODUCT_LIMIT_REACHED')
  for (const [path, encoded] of Object.entries(input)) {
    validatePath({ path, directory: false })
    if (typeof encoded !== 'string'
      || !(path === 'catalog.json' || expertRe.test(path) || /^teams\/[a-z0-9]+(?:-[a-z0-9]+)*\.json$/u.test(path))) throw new ProductInternalError('公司内容包含非法路径或文件', 'PRODUCT_INVALID_CONTENT')
    const data = decodeCanonicalBase64(encoded, COMPANY_CONTENT_MAX_BYTES - bytes)
    if (!data) throw new ProductInternalError('公司内容大小或编码无效', 'PRODUCT_INVALID_CONTENT')
    bytes += data.byteLength
    if (path.startsWith('teams/') && path.length > 91) throw new ProductInternalError('专家团标识最多 80 个字符', 'PRODUCT_LIMIT_REACHED')
    if (path.startsWith('teams/')) {
      const team = publishedTeamDocument(new TextDecoder('utf-8', { fatal: true }).decode(data))
      const key = path.slice('teams/'.length, -'.json'.length)
      if (team.id !== key) throw new ProductInternalError('专家团标识与文件名不一致', 'PRODUCT_INVALID_CONTENT')
    }
    files[path] = encoded
  }
  const expertRoots = new Set(Object.keys(files).filter(path => path.startsWith('experts/') || path.startsWith('expert-versions/'))
    .map(path => path.split('/').slice(0, path.startsWith('experts/') ? 2 : 3).join('/')))
  for (const root of expertRoots) {
    const manifest = files[`${root}/manifest.json`], soul = files[`${root}/config/SOUL.md`]
    if (manifest === undefined || soul === undefined) throw new ProductInternalError('专家包缺少 manifest.json 或 config/SOUL.md', 'PRODUCT_INVALID_CONTENT')
    const metadata = agentSpecManifest(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(manifest, 'base64')))
    const id = root.split('/')[1]
    if (metadata.worker.suggested_name !== id) throw new ProductInternalError('AgentSpec 标识与专家包目录不一致', 'PRODUCT_INVALID_CONTENT')
    for (const path of [`${root}/config/SOUL.md`, `${root}/config/AGENTS.md`]) {
      const encoded = files[path]
      if (encoded === undefined) continue
      const data = Buffer.from(encoded, 'base64')
      const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
      const schema = path.endsWith('/SOUL.md') ? agentSpecSoulSchema : agentSpecTextSchema
      if (data.length > AGENT_SPEC_TEXT_MAX_BYTES || !schema.safeParse(text).success) throw new ProductInternalError('专家说明无效', 'PRODUCT_INVALID_CONTENT')
    }
  }
  if (expectedSha256 !== undefined && contentDigest(files) !== expectedSha256) throw new ProductInternalError('公司内容校验失败', 'PRODUCT_INVALID_CONTENT')
  return files
}

/** Check package ownership before accepting its files.
 * @param resourceKey Validated expert or team key.
 * @param paths Relative paths in the package.
 * @returns Whether the list contains only this expert's files or exactly this team's JSON file.
 */
export function filesBelongToResource(resourceKey: string, paths: readonly string[]): boolean {
  if (resourceKey.startsWith('teams/')) return paths.length === 1 && paths[0] === resourceKey + '.json'
  return paths.length > 0 && paths.every(path => path.startsWith(resourceKey + '/'))
}

/** Canonical file digest shared with the company's publication service.
 * @param files - Safe relative paths and canonical base64 contents.
 * @returns SHA-256 of sorted path, NUL, content hash and LF records.
 */
export function contentDigest(files: Readonly<Record<string, string>>): string {
  const canonical = Object.entries(files).sort(([left], [right]) => {
    if (left < right) return -1
    if (left > right) return 1
    return 0
  })
    .map(([path, encoded]) => `${path}\0${createHash('sha256').update(Buffer.from(encoded, 'base64')).digest('hex')}\n`).join('')
  return createHash('sha256').update(canonical).digest('hex')
}

/** Identify the package and its product-owned display metadata for review.
 * @param sha256 - Validated immutable package digest.
 * @param catalog - Validated display metadata; undefined fields are omitted as in JSON, and an empty catalog retains the package digest.
 * @returns The publication revision shared with the company content service.
 */
export function companyResourceRevision(sha256: string, catalog: Readonly<Record<string, string | undefined>>): string {
  const entries = Object.entries(catalog).filter((entry): entry is [string, string] => entry[1] !== undefined)
    .sort(([left], [right]) => {
      if (left < right) return -1
      if (left > right) return 1
      return 0
    })
  if (entries.length === 0) return sha256
  return createHash('sha256').update(sha256 + '\n' + entries.map(([key, value]) => `${key}\0${value}\n`).join('')).digest('hex')
}

/** Published resource coordinates and catalog presentation, with no storage address or credentials. */
export const companyResourceVersionSchema = z.object({
  resourceKey: z.string().regex(/^(?:experts|teams)\/[a-z0-9]+(?:-[a-z0-9]+)*$/u),
  version: z.string().regex(/^0\.0\.0-[a-f0-9]{56}$/u), sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  name: z.string().min(1).max(1000), description: z.string().min(1).max(2000),
  fileCount: z.number().int().min(1).max(COMPANY_CONTENT_MAX_FILES), publishedAt: z.string(),
  catalog: z.object({ name: z.string().min(1).max(80).optional(), division: z.string().min(1).max(80).optional(),
    avatar: z.string().regex(/^(?:[0-9]|[12][0-9]|3[0-5])$/u).optional() }).strict()
    .refine(value => Object.values(value).every(text =>
      text === undefined || text.trim().length > 0 && !/[\u0000-\u001f\u007f]/u.test(text))),
  dependencies: z.record(z.string().regex(/^experts\/[a-z0-9]+(?:-[a-z0-9]+)*$/u), z.string().regex(/^[a-f0-9]{64}$/u)),
}).strict().refine(value => value.version === contentPackageVersion(value.sha256) && Object.keys(value.dependencies).length <= 8)
/** Exact server-owned resource version. */
export type CompanyResourceVersion = z.infer<typeof companyResourceVersionSchema>
/** Version index returned by the company catalog endpoint. */
export interface CompanyContentIndex {
  readonly protocolVersion: 2
  readonly version: string
  readonly sha256: string
  readonly resources: readonly CompanyResourceVersion[]
  readonly dependencies: readonly CompanyResourceVersion[]
}
// The service may publish resource namespaces this application does not consume.
const catalogResourceSchema = companyResourceVersionSchema.safeExtend({
  resourceKey: z.string().regex(/^[a-z][a-z0-9-]*\/[a-z0-9]+(?:-[a-z0-9]+)*$/u),
})
const indexSchema = z.object({ protocolVersion: z.literal(2), version: z.string().max(80).regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/u),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u), resources: z.array(catalogResourceSchema).max(COMPANY_CONTENT_MAX_FILES),
  dependencies: z.array(companyResourceVersionSchema).max(16384), publishedAt: z.string(),
}).strict()
/** Validate an index and every pinned team dependency before downloading files.
 * @param value - Employee-authenticated catalog response.
 * @returns An immutable resource index; obsolete protocols require a desktop update.
 */
export function companyContentIndex(value: unknown): CompanyContentIndex | null {
  if (value === null) return null
  const parsed = indexSchema.safeParse(value)
  if (!parsed.success) throw new ProductInternalError('公司内容协议已更新，请更新桌面端后重试。', 'PRODUCT_INVALID_CONTENT')
  const index = parsed.data
  if (new Set(index.resources.map(item => item.resourceKey)).size !== index.resources.length
    || new Set(index.dependencies.map(item => item.resourceKey + '/' + item.sha256)).size !== index.dependencies.length
    || index.dependencies.some(item => !item.resourceKey.startsWith('experts/'))) throw new ProductInternalError('公司内容版本索引无效', 'PRODUCT_INVALID_CONTENT')
  const records = [
    ...index.resources.map(item => `resource\0${item.resourceKey}\0${item.version}\0${item.sha256}\n`),
    ...index.dependencies.map(item => `dependency\0${item.resourceKey}\0${item.version}\0${item.sha256}\n`),
    ...index.resources.flatMap(item => Object.entries(item.catalog).map(([key, value]) => `catalog\0${item.resourceKey}\0${key}\0${value}\n`)),
  ].sort().join('')
  if (createHash('sha256').update(records).digest('hex') !== index.sha256) throw new ProductInternalError('公司内容版本索引校验失败', 'PRODUCT_INVALID_CONTENT')
  const resources = index.resources.filter(item => item.resourceKey.startsWith('experts/') || item.resourceKey.startsWith('teams/'))
  const required = new Set<string>()
  for (const item of resources) for (const [key, hash] of Object.entries(item.dependencies)) {
    required.add(key + '/' + hash)
    if (!index.dependencies.some(ref => ref.resourceKey === key && ref.sha256 === hash)) throw new ProductInternalError('专家团固定版本缺失', 'PRODUCT_INVALID_CONTENT')
  }
  if (index.dependencies.some(ref => !required.has(ref.resourceKey + '/' + ref.sha256))) throw new ProductInternalError('公司内容存在未引用的依赖', 'PRODUCT_INVALID_CONTENT')
  return Object.freeze({ ...index, resources })
}
