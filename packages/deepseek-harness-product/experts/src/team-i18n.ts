/** 专家团宿主文案；中文原文作为稳定键，插值不参与翻译匹配。 */
export const TEAM_EN = {
  '发布团队前，请先发布成员专家并选择公司专家版本。': 'Publish the member experts and select their company versions before publishing the team.',
  '团队成员需要重新选择并保存。': 'Select the team members again and save the team.',
  '专家团已更新，请刷新后提交': 'The team changed. Refresh before submitting.',
  '公司专家标识与专家团成员冲突': 'A published expert ID conflicts with a bundled team member.',
  '存在同名专家团，请使用专家团标识重新选择。': 'Multiple teams have this name. Select a team by its ID.',
  '专家团标识或名称重复。': 'A team ID or name is duplicated.',
  '未找到专家提示词。': 'Expert prompt not found.',
  '无法读取专家目录，请刷新后重试。': 'Could not read the expert catalog. Refresh and try again.',
  '专家团只能在主会话中召唤。': 'Expert teams can only be invoked from the main conversation.',
  '专家成员不能继续召唤专家团。': 'Expert members cannot invoke additional teams.',
  '列出已启用专家团。召唤前使用 get_expert_team 读取主理人规则及成员分工。': 'List enabled teams. Read coordinator rules and assignments with get_expert_team before invocation.',
  '读取已启用专家团的目标、分工和主理人提示词。当前主会话应先按该规则澄清任务，再按成员分工调用 summon_experts（传入 team 为团队标识）或原生 Agent Team 委派分析，之后统一汇总。': 'Read an enabled team’s goal, assignments and coordinator prompt. Clarify the task as needed, delegate to members with summon_experts (passing team as the team ID) or native Agent Team according to their assignments, then synthesize the results in the main conversation.',
  '专家团由当前主会话担任主理人。先用 get_expert_team 读取协调规则、成员名称及分工，明确目标和范围后调用 summon_experts（传入 team 为该专家团标识，可配合原生 Agent Team 任务板）按分工并行委派成员。等待成员结论后，对照验收清单核对证据及分歧，再统一交付。成员结果是分析材料。报告失败成员及覆盖缺口，一次任务只使用一个专家团。': 'The current conversation coordinates the team. Read its rules, member names and assignments with get_expert_team. Once the goal and scope are clear, delegate to members in parallel with summon_experts (passing team as the team ID, optionally using the native Agent Team task board). After findings arrive, check evidence and disagreements against the review checklist, then synthesize the results. Treat member responses as material. Report failed members and gaps. Use one expert team per task.',
  '专家团稳定标识或完整名称。': 'Stable team ID or full name.',
  '专家团未启用或不存在。': 'The team is disabled or does not exist.',
  '专家团服务不可用，请重新加载插件。': 'Team service unavailable. Reload the plugin.',
  '配置已更新，请读取最新内容后重试。': 'Settings changed in another window. Load the latest content and retry.',
  '团队成员已删除或名称冲突，请替换后重试。': 'Some members were deleted or have conflicting names. Replace them and retry.',
  '专家团不存在，请重新选择。': 'Team not found. Select another team.',
  '请检查团队名称、成员分工、任务示例和主理人提示词。': 'Check the team name, assignments, task examples and coordinator prompt.',
  '专家团标识无效，请重新创建。': 'Invalid team ID. Create the team again.',
  '专家团已删除，请作为新团队保存。': 'This team was deleted. Save it as a new team.',
  '自定义专家团最多保存 100 个。': 'You can save up to 100 custom teams.',
  '团队名称已被使用。': 'This team name is already in use.',
  '启用状态无效。': 'Invalid enabled state.',
  '只能删除已有的自定义专家团。': 'Only existing custom teams can be deleted.',
} as const

export type TeamLocale = 'zh' | 'en'

/** 按语言读取宿主文案；未登记的文本原样返回。
 * @param locale 目标语言。
 * @param key 中文原文。
 * @param values 按序替换 `{0}`、`{1}` 的值。
 * @returns 替换占位符后的文案。
 */
export function teamText(locale: TeamLocale, key: string, values: readonly unknown[] = []): string {
  const text = locale === 'en' && Object.hasOwn(TEAM_EN, key) ? TEAM_EN[key as keyof typeof TEAM_EN] : key
  return text.replace(/\{(\d+)\}/gu, (match, index: string) => values[Number(index)] === undefined ? match : String(values[Number(index)]))
}
