/* oxlint-disable -- Imported community source keeps its upstream style. */
import { formatHost, type LocaleId } from './i18n.ts'
import { ExpertError } from './expert-error.ts'

/** 一次批量召唤的专家数量上限，避免无界并行拖垮宿主。 */
export const SUMMON_EXPERTS_MAX = 8
/** 单条任务的 Unicode 码点上限。本机实测单条约 3200 字时工具 JSON 仍合法，约 7200 字时未转义引号会让宿主在专家启动前结束回合。2000 是给目标、约束和路径留的余量，不是算出的安全边界。 */
export const SUMMON_TASK_MAX_CHARS = 2000

/** 召唤参数说明。模型把带引号的源码写进工具 JSON 时，宿主会在执行前拒绝整轮。 */
export function summonTaskDescription(scope: 'single' | 'member'): string {
  const shared = `Short brief only: the user goal, constraints, and file paths. Do not paste source, CSS, HTML, or quoted code; an unescaped quote makes the tool JSON invalid and no expert starts. At most ${SUMMON_TASK_MAX_CHARS} characters. The expert reads the files itself.`
  return scope === 'member'
    ? `${shared} One sentence of this expert's role is enough; do not repeat a long brief for every expert.`
    : shared
}

/** 已校验的批量召唤条目。 */
interface SummonExpertSpec {
  readonly expert: string
  readonly task: string
}


/**
 * 校验并规范化任务文本：非空且不超过码点上限。
 * index 存在时使用带序号的批量文案，否则使用单条召唤文案；返回规范化后的字符串。
 */
export function normalizeTask(task: unknown, locale: LocaleId, index?: number): string {
  const text = task === undefined || task === null ? '' : String(task)
  const length = Array.from(text).length
  if (text.trim() === '') {
    throw new ExpertError(index === undefined
      ? formatHost(locale, 'error.taskRequired')
      : formatHost(locale, 'error.taskEmpty', { index }), 'EXPERT_INVALID_INPUT')
  }
  if (length > SUMMON_TASK_MAX_CHARS) {
    throw new ExpertError(index === undefined
      ? formatHost(locale, 'error.taskLimit', { length, max: SUMMON_TASK_MAX_CHARS })
      : formatHost(locale, 'error.taskTooLong', { index, length, max: SUMMON_TASK_MAX_CHARS }), 'EXPERT_LIMIT_REACHED')
  }
  return text
}

/** 校验批量召唤入参：非空、数量上限、专家名非空、任务非空且不超过码点上限。
 * @param specs - 待校验的模型工具参数。
 * @param locale - 当前界面语言。
 * @returns 通过数量、名称和长度检查的专家任务。
 */
export function validateSummonSpecs(specs: unknown, locale: LocaleId): SummonExpertSpec[] {
  if (!Array.isArray(specs) || specs.length === 0) {
    throw new ExpertError(formatHost(locale, 'error.expertsEmpty'), 'EXPERT_INVALID_INPUT')
  }
  if (specs.length > SUMMON_EXPERTS_MAX) {
    throw new ExpertError(formatHost(locale, 'error.expertsTooMany', { max: SUMMON_EXPERTS_MAX, count: specs.length }), 'EXPERT_LIMIT_REACHED')
  }
  return specs.map((item, index) => {
    const record = item as { expert?: unknown; task?: unknown } | null | undefined
    const expert = record === null || record === undefined ? undefined : record.expert
    if (typeof expert !== 'string' || expert.trim() === '') {
      throw new ExpertError(formatHost(locale, 'error.expertEmpty', { index: index + 1 }), 'EXPERT_INVALID_INPUT')
    }
    const task = normalizeTask(record?.task, locale, index + 1)
    return { expert, task }
  })
}
