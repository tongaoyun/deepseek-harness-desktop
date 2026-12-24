/**
 * 宿主侧用户可见文案。zh 为 key 集真相源；en 用 satisfies 校验完整性。
 * 模板占位符使用 {word}，与客户端 locale 服务约定一致。
 */
import { LOCALE_PREFERENCE_FIELD, LOCALE_SETTINGS_NAMESPACE } from '@deepseek-ai/dsh-client-locale'
import type { Context, FiberState } from '@deepseek-ai/cordis'
import { EN_DIVISION, ZH_DIVISION } from './names.ts'

/** Cordis 的状态枚举只存在于类型中，运行时取不到。 */
const FIBER_ACTIVE = 2 as FiberState.ACTIVE

/** 与 DSH locale 插件一致的语言标识。 */
export type LocaleId = 'zh' | 'en'

/** 简体中文宿主文案（key 集真相源）。 */
export const zhHost = {
  'error.contentFile.invalid': '导出资源必须为普通文件，请检查后重试。',
  'error.contentFile.tooLarge': '导出资源超过大小限制，请缩减后重试。',
  'error.contentFile.changed': '导出时资源发生变化，请等待编辑完成后重试。',
  'error.rootMissing': '智能体目录 root 不存在或无法访问："{root}"。请设置环境变量 {env} 或提供正确路径。',
  'error.rootNotDir': '智能体目录 root "{root}" 不是目录',
  'error.catalogLoad': 'agency-agents 花名册加载失败：{detail}',
  'error.expertRequired': '必须提供专家名称',
  'error.expertAmbiguous': '专家 "{query}" 有歧义；候选：{candidates}。请用 list_experts 选择唯一名称。',
  'error.expertMissing': '没有匹配 "{query}" 的专家。请调用 list_experts 查看花名册。',
  'error.expertNewerThanTask': '此对话沿用开始时的专家版本，不包含 "{name}"。请让用户新建对话后再使用该专家，不要重试。',
  'error.expertDisabled': '专家 "{name}" 已停用',
  'error.summonRequiresAgent': 'summon_expert 需要由智能体调用',
  'error.expertProviderUnsupported': '专家委派需要本机子代理服务',
  'expert.dispatched': '已启动专家 {expert}（{agent}），请等待成员消息。',
  'expert.connectorsMissing': '此专家需要的连接器现在不可用：{names}。请告诉员工到“插件 → 连接器”中检查，缺少的数据不要猜测。',
  'error.summonManyRequiresAgent': 'summon_experts 需要由智能体调用',
  'error.expertsEmpty': 'experts 必须是非空数组',
  'error.expertsTooMany': '一次最多召唤 {max} 名专家，当前为 {count}',
  'error.expertEmpty': '第 {index} 个专家不能为空',
  'error.taskEmpty': '第 {index} 个专家任务不能为空',
  'error.taskTooLong': '第 {index} 个专家任务过长（{length} 个字符，上限 {max}）。请压缩为摘要（目标、约束和文件路径）后重试，不要粘贴源码。',
  'error.taskRequired': '专家任务不能为空',
  'error.taskLimit': '专家任务过长（{length} 个字符，上限 {max}）。请压缩为摘要（目标、约束和文件路径）后重试，不要粘贴源码。',
  'error.providerMissing': '子代理 provider "{provider}" 未注册',
  'error.providerNoMaxDepth': '子代理 provider "{provider}" 不支持 maxDepth',
  'error.settingsMissing': 'agency-agents 设置区尚未注册',
  'error.settingsLiveUnsupported': '当前宿主没有可实时更新的 agency-agents 配置字段，插件无法保存启用名单。',
  'error.personaSourceUnavailable': '专家提示词服务尚未就绪，请稍后重试。',
  'list.empty': '暂无可用专家。',
  'list.emptyDivision': '没有匹配分区 "{division}" 的专家。',
  'list.heading': '{total} 位专家，覆盖 {count} 个分区：',
  'list.group': '## {division}（{count}）',
} satisfies Record<string, string>

/** 宿主文案 key 联合。 */
type HostKey = keyof typeof zhHost

/** 英文宿主文案，key 完整性由 satisfies 在编译期保证。 */
export const enHost = {
  'error.contentFile.invalid': 'Export resources must be regular files. Check the files and try again.',
  'error.contentFile.tooLarge': 'The export resources exceed the size limit. Reduce their size and try again.',
  'error.contentFile.changed': 'A resource changed during export. Finish editing and try again.',
  'error.rootMissing': 'Agent catalog root is missing or inaccessible: "{root}". Set {env} or provide a valid path.',
  'error.rootNotDir': 'Agent catalog root "{root}" is not a directory',
  'error.catalogLoad': 'agency-agents catalog failed to load: {detail}',
  'error.expertRequired': 'expert name is required',
  'error.expertAmbiguous': 'Ambiguous expert "{query}"; candidates: {candidates}. Use list_experts to pick a unique name.',
  'error.expertMissing': 'No expert matched "{query}". Call list_experts to see the roster.',
  'error.expertNewerThanTask': 'This conversation keeps the experts it started with, which do not include "{name}". Ask the user to start a new conversation for this expert; do not retry.',
  'error.expertDisabled': 'expert "{name}" is disabled',
  'error.summonRequiresAgent': 'summon_expert requires a calling agent',
  'error.expertProviderUnsupported': 'Expert delegation requires the local subagent provider',
  'expert.dispatched': 'Started expert {expert} ({agent}). Wait for the member result.',
  'expert.connectorsMissing': 'Connectors this expert needs are unavailable now: {names}. Tell the employee to check them under Plugins → Connectors, and do not guess the missing data.',
  'error.summonManyRequiresAgent': 'summon_experts requires a calling agent',
  'error.expertsEmpty': 'experts must be a non-empty array',
  'error.expertsTooMany': 'summon at most {max} experts at once, got {count}',
  'error.expertEmpty': 'expert #{index} must not be empty',
  'error.taskEmpty': 'expert task #{index} must not be empty',
  'error.taskTooLong': 'expert task #{index} is too long ({length} characters, limit {max}). Summarize as goal, constraints, and file paths, then retry. Do not paste source code.',
  'error.taskRequired': 'The expert task must not be empty',
  'error.taskLimit': 'The expert task is too long ({length} characters, limit {max}). Summarize as goal, constraints, and file paths, then retry. Do not paste source code.',
  'error.providerMissing': 'subagent provider "{provider}" is not registered',
  'error.providerNoMaxDepth': 'subagent provider "{provider}" does not support maxDepth',
  'error.settingsMissing': 'agency-agents settings section is not registered',
  'error.settingsLiveUnsupported': 'This host has no live-updating agency-agents config fields, so the plugin cannot save the enabled list.',
  'error.personaSourceUnavailable': 'The expert prompt service is not ready. Try again shortly.',
  'list.empty': 'No experts available.',
  'list.emptyDivision': 'No experts matched division "{division}".',
  'list.heading': '{total} experts across {count} divisions:',
  'list.group': '## {division} ({count})',
} satisfies Record<HostKey, string>

/** 只有明确的中文语言标记使用中文，其余遵循 Harness 的英文默认值。 */
export function resolveHostLocale(value: unknown): LocaleId {
  if (typeof value !== 'string') return 'en'
  const tag = value.trim().toLowerCase()
  return tag === 'zh' || tag.startsWith('zh-') ? 'zh' : 'en'
}

/** 按当前语言格式化宿主文案。 */
export function formatHost(locale: LocaleId, key: HostKey, params?: Record<string, string | number>): string {
  const dict = locale === 'zh' ? zhHost : enHost
  let text = dict[key]
  if (params !== undefined) {
    for (const [name, value] of Object.entries(params)) text = text.replaceAll('{' + name + '}', String(value))
  }
  return text
}

/** 从宿主 locale.preference 读取语言，缺失或异常时使用默认英文。 */
export function readHostLocale(ctx: {
  settings?: {
    describe?: () => ReadonlyArray<{ ns?: unknown; value?: unknown }>
  }
}): LocaleId {
  try {
    // Cordis 对未注入服务的属性访问会直接抛错，optional chaining 拦不住。
    const value = ctx.settings?.describe?.().find(item => item.ns === LOCALE_SETTINGS_NAMESPACE)?.value
    const preference = value !== null && typeof value === 'object' && LOCALE_PREFERENCE_FIELD in value
      ? value[LOCALE_PREFERENCE_FIELD]
      : undefined
    return resolveHostLocale(preference)
  } catch {
    return 'en'
  }
}

/** 工具 schema 只读语言快照；初始化、locale 激活和语言变更后才调用 describe。 */
export function createHostLocaleReader(ctx: Context): () => LocaleId {
  let current = readHostLocale(ctx)
  let scheduled = false
  let refreshing = false
  let disposed = false

  const scheduleRefresh = (): void => {
    if (disposed || refreshing || scheduled) return
    scheduled = true
    // describe 本身也会发设置事件，不能在其调用栈里再读 describe。
    queueMicrotask(() => {
      scheduled = false
      if (disposed) return
      refreshing = true
      try { current = readHostLocale(ctx) } finally { refreshing = false }
    })
  }
  ctx.on('settings/document-updated', (ns) => {
    if (ns === LOCALE_SETTINGS_NAMESPACE) scheduleRefresh()
  })
  ctx.on('internal/status', (fiber) => {
    // apply 可能早于 locale 的首次激活；不能依赖 schema 读取来纠正初始回退值。
    const entry = (fiber as { entry?: { options?: { id?: string } } }).entry
    if (fiber.state === FIBER_ACTIVE && entry?.options?.id === LOCALE_SETTINGS_NAMESPACE) scheduleRefresh()
  })
  ctx.effect(() => () => { disposed = true })

  return () => current
}

/** 分区查询同时认 key、中文名和英文名。 */
export function matchDivision(query: string, division: string): boolean {
  const q = query.trim().toLowerCase()
  if (q.length === 0) return false
  if (division.toLowerCase() === q) return true
  return ZH_DIVISION[division]?.toLowerCase() === q || EN_DIVISION[division]?.toLowerCase() === q
}

/** 按当前语言取分区显示名。 */
function localizedDivision(division: string, locale: LocaleId): string {
  if (locale === 'en') return EN_DIVISION[division] ?? division
  return ZH_DIVISION[division] ?? division
}

interface ExpertListGroup {
  readonly division: string
  readonly count: number
  readonly experts?: ReadonlyArray<{ readonly name: string; readonly description: string }>
}

/** 渲染 list_experts 的用户可见文本。 */
export function renderExpertList(
  locale: LocaleId,
  args: { readonly division?: unknown },
  value: { readonly divisions: readonly ExpertListGroup[]; readonly total: number },
): string {
  if (value.divisions.length === 0) {
    const division = typeof args.division === 'string' ? args.division.trim() : ''
    return division === ''
      ? formatHost(locale, 'list.empty')
      : formatHost(locale, 'list.emptyDivision', { division })
  }
  const lines: string[] = []
  for (const group of value.divisions) {
    lines.push(formatHost(locale, 'list.group', {
      division: localizedDivision(group.division, locale),
      count: group.count,
    }))
    for (const expert of group.experts ?? []) {
      lines.push('- ' + expert.name + ' — ' + expert.description)
    }
  }
  lines.unshift(formatHost(locale, 'list.heading', { total: value.total, count: value.divisions.length }))
  return lines.join('\n')
}
