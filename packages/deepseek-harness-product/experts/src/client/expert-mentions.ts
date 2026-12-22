/* oxlint-disable -- Imported community source keeps its upstream style. */
import { resolveContentCategory } from '@deepseek-harness/product/content-categories'
import { type ExpertView } from './catalog.ts'
import { type ReferenceInsert } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { localizedExpertName } from '../names.ts'

export const PLUGIN_ID = '@deepseek-harness/product-experts'
/** 统一生成宿主可识别的专家提及文本，避免重复 @ 或将展示 emoji 写入草稿。 */
export function formatExpertMention(name: string): string {
  return `@${name.trim().replace(/^@+/, '')}`
}

/** 使用不换行空格分隔专家引用，避免消息渲染层折叠相邻 chip 的普通空格。 */
export function formatExpertMentionInsertion(name: string): string {
  return `${formatExpertMention(name)}\u00A0`
}

/** 仅公开已启用专家的本地化名称，供宿主扫描并装饰 @名称 纯文本引用。 */
export function buildExpertMentionLexicon(
  experts: ReadonlyArray<{ readonly slug: string; readonly name: string; readonly nameEn: string }>,
  enabled: ReadonlySet<string>,
  active: 'zh' | 'en',
): string[] {
  return experts
    .filter((expert) => enabled.has(expert.slug))
    .map((expert) => localizedExpertName(expert, active))
}

/** 按当前语言显示预设分类，其他分区归入“其他”。 */
export function inputTriggerSourceName(division: string, active: 'zh' | 'en'): string {
  return resolveContentCategory(division)[active]
}

/** 为动态菜单分区生成跨语言稳定的来源标识。 */
export function inputTriggerSourceId(division: string): string {
  return `${PLUGIN_ID}:${division}`
}

/** 专家引用使用宿主内置代理图标。 */
interface ExpertReference extends ReferenceInsert {
  readonly appearance: 'session'
}

/** 将专家投影为宿主的原子引用；引用所有者不随分区变化，slug 仅作为内部 ref，不进入可见文本。 */
export function buildExpertReference(
  expert: Pick<ExpertView, 'slug' | 'name' | 'nameEn'>,
  active: 'zh' | 'en',
): ExpertReference {
  const name = localizedExpertName(expert, active)
  return {
    source: PLUGIN_ID,
    ref: expert.slug,
    label: name,
    appearance: 'session',
    clipboardText: formatExpertMentionInsertion(name),
  }
}

/** 名册更新后仍可发送旧草稿，但不向用户或模型泄露已失效的内部标识。 */
export function expertMentionFromReference(slug: string, active: 'zh' | 'en', experts: readonly Pick<ExpertView, 'slug' | 'name' | 'nameEn'>[] = []): string {
  const expert = experts.find((item) => item.slug === slug)
  if (expert === undefined) {
    return active === 'en'
      ? '@Removed expert (please reselect)\u00A0'
      : '@已移除专家（请重新选择）\u00A0'
  }
  return formatExpertMentionInsertion(localizedExpertName(expert, active))
}


/** 工具栏只能写入原生 chip；返回 false 供界面保留菜单并提示失败原因。 */
export function insertSelectedExpert(
  slug: string,
  active: 'zh' | 'en',
  insertReference: ((reference: ReferenceInsert) => boolean) | undefined,
  experts: readonly Pick<ExpertView, 'slug' | 'name' | 'nameEn'>[] = [],
): boolean {
  const expert = experts.find((item) => item.slug === slug)
  return expert !== undefined && insertReference?.(buildExpertReference(expert, active)) === true
}
