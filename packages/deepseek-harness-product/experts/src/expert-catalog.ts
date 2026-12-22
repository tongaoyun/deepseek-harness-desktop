/* oxlint-disable -- Imported community source keeps its upstream style. */
import { agentSpecSlugSchema } from '@deepseek-harness/product/agent-spec'
import { readPackageCatalog, readPackagePrompt } from './package-catalog.ts'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { localizedExpertName } from './names.ts'
import { formatHost, type LocaleId } from './i18n.ts'
import { ExpertError } from './expert-error.ts'

const ROOT_ENV = 'AGENCY_AGENTS_ROOT'

/** Explicit configuration takes precedence over the optional installed catalog. */
export function resolveCatalogRoot(root: string): string | undefined {
  return root.trim() ? root : process.env[ROOT_ENV]?.trim() || undefined
}

export interface Expert {
  readonly slug: string
  readonly packageVersion?: string
  readonly packageSha256?: string
  readonly packageSlug?: string
  readonly company?: boolean
  readonly teamMember?: boolean
  readonly name: string
  readonly nameEn: string
  readonly description: string
  readonly descriptionEn: string
  readonly emoji: string
  readonly division: string
  readonly divisionZh: string
}


/** Truncate a description by Unicode code points.
 * @param text - Display description.
 * @param limit - Maximum code points before the ellipsis.
 * @returns Bounded display text.
 */
export function truncate(text: string, limit: number): string {
  const chars = Array.from(text)
  return chars.length <= limit ? text : chars.slice(0, limit).join('') + '…'
}
/** Read one AgentSpec package from a trusted installed catalog.
 * @param root - Installed expert catalog directory.
 * @param slug - Package identifier.
 * @param signal - Persona request lifetime.
 * @returns Literal instructions and the resource directory.
 */
export async function readExpertPrompt(root: string, slug: string, signal?: AbortSignal): Promise<{ prompt: string }> {
  if (!agentSpecSlugSchema.safeParse(slug).success) throw new ExpertError('Invalid expert identifier', 'EXPERT_INVALID_INPUT')
  return readPackagePrompt(join(root, slug), signal)
}

/** 校验 root 目录存在且为目录，否则抛出明确错误（避免静默得到空列表）。 */
async function assertDirectory(root: string, locale: LocaleId): Promise<void> {
  const info = await stat(root).catch((error: unknown) => {
    if (isMissingPath(error)) return undefined
    throw error
  })
  if (info === undefined) {
    throw new ExpertError(formatHost(locale, 'error.rootMissing', { root, env: ROOT_ENV }), 'EXPERT_UNAVAILABLE')
  }
  if (!info.isDirectory()) {
    throw new ExpertError(formatHost(locale, 'error.rootNotDir', { root }), 'EXPERT_UNAVAILABLE')
  }
}

/** Recognize operating-system failures by their errno code, such as `EIO`.
 * @param error Caught read failure.
 * @returns Whether the file system reported it.
 */
export function isSystemError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' && /^E[A-Z0-9]+$/u.test(error.code)
}

function isMissingPath(error: unknown): boolean {
  return error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')
}

/** Load AgentSpec directory metadata without reading reference materials.
 * @param root - Installed expert directory.
 * @param locale - Locale for diagnostic messages.
 * @returns Expert metadata indexed by package identifier.
 */
export async function loadCatalog(root: string, locale: LocaleId = 'zh'): Promise<Map<string, Expert>> {
  await assertDirectory(root, locale)
  const experts = await readPackageCatalog(root)
  if (new Set([...experts.values()].map(expert => expert.name.toLowerCase())).size !== experts.size) {
    throw new ExpertError('Duplicate expert names', 'EXPERT_CONFLICT')
  }
  return experts
}

/** 统一专家名称的比较规则，避免名册校验和运行时查询出现不一致。 */
function normalizeExpertName(value: unknown): string {
  return String(value ?? '').trim().toLowerCase()
}

/** 仅按本地化名称解析智能体；名称重名时拒绝调用，防止召唤到错误角色。
 * @param experts - 已加载的候选专家。
 * @param query - 用户或模型提供的专家查询。
 * @param locale - 当前界面语言。
 * @returns 唯一匹配的专家；缺失或歧义时抛错。
 */
export function resolveExpert<T extends { readonly slug: string; readonly name: string; readonly nameEn?: string }>(experts: readonly T[], query: unknown, locale: LocaleId = 'zh'): T {
  const q = normalizeExpertName(query)
  if (q.length === 0) throw new ExpertError(formatHost(locale, 'error.expertRequired'), 'EXPERT_INVALID_INPUT')
  const exactNames = experts.filter((expert) => normalizeExpertName(expert.name) === q || normalizeExpertName(expert.nameEn) === q)
  if (exactNames.length === 1) return exactNames[0]
  const matches = exactNames.length > 1
    ? exactNames
    : experts.filter((expert) => normalizeExpertName(expert.name).includes(q) || normalizeExpertName(expert.nameEn).includes(q))
  if (matches.length === 1) return matches[0]
  if (matches.length > 1) {
    const preview = [...new Set(matches
      .map((expert) => localizedExpertName(expert, locale)))]
      .slice(0, 12)
      .join(', ')
    throw new ExpertError(formatHost(locale, 'error.expertAmbiguous', { query: String(query), candidates: preview }), 'EXPERT_AMBIGUOUS')
  }
  throw new ExpertError(formatHost(locale, 'error.expertMissing', { query: String(query) }), 'EXPERT_NOT_FOUND')
}
