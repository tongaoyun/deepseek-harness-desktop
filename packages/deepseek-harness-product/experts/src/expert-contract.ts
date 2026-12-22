/* oxlint-disable -- Imported community source keeps its upstream style. */
import { contentPackageVersion } from '@deepseek-harness/product/content-paths'
import { agentSpecSlugSchema, agentSpecSoulSchema, agentSpecTextSchema } from '@deepseek-harness/product/agent-spec'
import { z } from 'zod'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { ExpertError, type ExpertErrorCode } from './expert-error.ts'

/** Host 与 Client 共用的自定义专家数据契约，不包含运行时服务依赖。 */
export const DEFAULT_EXPERT_EMOJI = '🧩'
export const CUSTOM_EXPERT_LIMIT = 200
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** 允许一个完整 Emoji（含肤色、旗帜和 ZWJ 组合），拒绝普通文本和多图标。 */
export function isExpertEmoji(value: string): boolean {
  return value.length <= 32 && [...segmenter.segment(value)].length === 1
    && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\p{Emoji_Presentation}|[0-9#*]\uFE0F?\u20E3/u.test(value)
}

const nameSchema = z.string().trim().min(1).max(40).refine(value => !/[@\r\n\u0000-\u001f\u007f]/u.test(value))
/** Editable metadata and bounded UTF-8 AgentSpec text, shared by Host and Client. */
export const customExpertInputSchema = z.object({
  slug: agentSpecSlugSchema.optional(),
  name: nameSchema,
  description: z.string().trim().min(1).max(160),
  division: z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u),
  emoji: z.string().default(DEFAULT_EXPERT_EMOJI).transform(value => {
    const trimmed = value.trim()
    return trimmed !== '' && isExpertEmoji(trimmed) ? trimmed : DEFAULT_EXPERT_EMOJI
  }),
  avatar: z.number().int().min(0).max(35).default(0),
  prompt: agentSpecSoulSchema,
  agents: agentSpecTextSchema.optional(),
  manifest: agentSpecTextSchema.optional(),
  resources: z.record(z.string(), z.string()).default({}),
}).strict()

/** Settings persist display fields and immutable file coordinates only. */
export const customExpertSchema = customExpertInputSchema.omit({ prompt: true, agents: true, manifest: true, resources: true }).extend({
  slug: agentSpecSlugSchema,
  packageVersion: z.string().regex(/^0\.0\.0-[a-f0-9]{56}$/u),
  packageSha256: z.string().regex(/^[a-f0-9]{64}$/u),
}).refine(value => value.packageVersion === contentPackageVersion(value.packageSha256))
/** Editable expert fields before product defaults and normalization are applied. */
export type CustomExpertInput = z.input<typeof customExpertInputSchema>
export type CustomExpert = z.output<typeof customExpertSchema>

const expertSummarySchema = z.object({
  slug: z.string(), name: z.string(), nameEn: z.string(),
  description: z.string(), descriptionEn: z.string(),
  emoji: z.string(), division: z.string(), divisionZh: z.string(),
  packageVersion: z.string().optional(), packageSha256: z.string().optional(),
  /** Stable package identifier for a team member whose runtime slug is team-scoped. */
  packageSlug: agentSpecSlugSchema.optional(),
  company: z.boolean().optional(),
  teamMember: z.boolean().optional(),
  conflict: z.boolean().optional(),
  custom: z.boolean().default(false), avatar: z.number().int().min(0).max(35).optional(),
})
export type ExpertSummary = z.infer<typeof expertSummarySchema>
export const catalogSnapshotSchema = z.object({
  experts: z.array(expertSummarySchema),
  enabled: z.array(z.string()), revision: z.number().int().min(0),
})
/** Revision-checked expert directory and enabled selection returned by the Host. */
export type CatalogSnapshot = z.infer<typeof catalogSnapshotSchema>
export const expertEditSchema = customExpertInputSchema.extend({ slug: agentSpecSlugSchema })

const messages = {
  invalid: ['请检查名称、简介、分类和提示词。', 'Check the name, description, category and prompt.'],
  duplicate: ['专家名称或标识已被使用，请编辑已有专家，或更换名称和包标识。', 'This expert name or identifier is already in use. Edit the existing expert or choose a different name and package identifier.'],
  unavailable: ['所选专家不存在、已删除或名称冲突，请刷新后重新选择。', 'An expert is missing, deleted or has a name conflict. Refresh and choose again.'],
  missing: ['自定义专家不存在或已删除，请刷新后重试。', 'The custom expert is missing or deleted. Refresh and try again.'],
  readonly: ['共享专家不可直接编辑，请复制到我的专家后修改。', 'Shared experts are read-only. Copy to Mine to edit.'],
  division: ['请选择有效的专家分类。', 'Choose a valid expert category.'],
  limit: ['自定义专家数量已达到上限（200 位），请先删除不再使用的专家。', 'The limit of 200 custom experts has been reached. Delete an unused expert first.'],
  conflict: ['专家配置已被其他窗口修改，请刷新后重试。', 'Expert settings were changed in another window. Refresh and try again.'],
} as const
type CustomErrorKey = keyof typeof messages
const errorCodes = {
  invalid: 'EXPERT_INVALID_INPUT',
  duplicate: 'EXPERT_CONFLICT',
  unavailable: 'EXPERT_UNAVAILABLE',
  missing: 'EXPERT_NOT_FOUND',
  readonly: 'EXPERT_READ_ONLY',
  division: 'EXPERT_INVALID_INPUT',
  limit: 'EXPERT_LIMIT_REACHED',
} as const satisfies Record<Exclude<CustomErrorKey, 'conflict'>, ExpertErrorCode>
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap { 'experts/conflict': Record<string, never> }
}

/** Refuse a stale personal settings write without changing committed content.
 * @param message Localized diagnostic for the affected expert or team.
 * @param options Original failure, when the Settings transaction detected the conflict.
 * @returns Native Remote failure retained by Host and Client dispatch.
 */
export function expertConflict(message: string, options?: ErrorOptions): RemoteError<'experts/conflict'> {
  return new RemoteError('experts/conflict', message, {}, options)
}

/** Identify a stale write independently of diagnostic wording and Error realm.
 * @param error Caught failure from a personal expert or team operation.
 * @returns Whether the caller must review current settings before another save.
 */
export function isExpertConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'experts/conflict'
}

export function customError(key: CustomErrorKey, locale: 'zh' | 'en', options?: ErrorOptions): Error {
  const message = messages[key][locale === 'en' ? 1 : 0]
  return key === 'conflict' ? expertConflict(message, options) : new ExpertError(message, errorCodes[key], options)
}
