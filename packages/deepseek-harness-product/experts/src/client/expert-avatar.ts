import type { ExpertSummary } from '../expert-contract.ts'
import { EXPERT_AVATAR_URLS } from './avatars.ts'

type AvatarCategory = 'development' | 'design' | 'product' | 'research' | 'writing'

/** 头像只按视觉领域分池，目录筛选使用企业业务分类。 */
const AVATAR_CATEGORY_DIVISIONS: Readonly<Record<AvatarCategory, ReadonlySet<string>>> = {
  development: new Set(['engineering', 'testing']),
  design: new Set(['product', 'catalog']),
  product: new Set(['orders', 'supply-chain', 'warehouse', 'logistics', 'marketplace', 'support', 'company']),
  research: new Set(['finance', 'analytics']),
  writing: new Set(['marketing', 'specialized']),
}

/** 根据 slug 稳定分配复用头像；空头像池安全回退为第 0 项。 */
export function expertAvatarIndex(slug: string, avatarCount: number): number {
  if (avatarCount <= 0) return 0
  let hash = 2166136261
  for (let index = 0; index < slug.length; index += 1) {
    hash = Math.imul(hash ^ slug.charCodeAt(index), 16777619)
  }
  return (hash >>> 0) % avatarCount
}

/** 五大业务分类各自使用独立头像池，降低同屏重复并保持专家形象稳定。 */
export const EXPERT_AVATAR_POOL_INDEXES = {
  development: [1, 5, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
  writing: [3, 7, 19, 20, 21, 22, 23, 24],
  product: [0, 8, 25, 26, 27, 28],
  research: [2, 4, 29, 30, 31, 32],
  design: [6, 33, 34, 35],
} as const satisfies Readonly<Record<AvatarCategory, ReadonlyArray<number>>>

const ALL_EXPERT_AVATAR_INDEXES = Object.values(EXPERT_AVATAR_POOL_INDEXES).flat()

function expertCategoryForDivision(division: string): AvatarCategory | undefined {
  return (Object.entries(AVATAR_CATEGORY_DIVISIONS) as ReadonlyArray<
    readonly [AvatarCategory, ReadonlySet<string>]
  >).find(([, divisions]) => divisions.has(division))?.[0]
}

/** 按分类及标识稳定分配头像，不依赖预置专家名册。 */
export function expertAvatarIndexForDivision(slug: string, division: string): number {
  const category = expertCategoryForDivision(division)
  const pool: readonly number[] = category === undefined ? ALL_EXPERT_AVATAR_INDEXES : EXPERT_AVATAR_POOL_INDEXES[category]
  return pool[expertAvatarIndex(slug, pool.length)] ?? 0
}

/** Select the same portrait for a card, picker or team member. */
export function expertAvatarUrl(expert?: Pick<ExpertSummary, 'slug' | 'division' | 'custom' | 'avatar'>): string {
  const index = expert && !expert.custom ? expertAvatarIndexForDivision(expert.slug, expert.division) : expert?.avatar ?? 0
  return EXPERT_AVATAR_URLS[index] ?? EXPERT_AVATAR_URLS[0]
}
