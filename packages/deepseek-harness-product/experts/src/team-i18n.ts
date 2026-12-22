/** 专家团宿主文案；中文原文作为稳定键，插值不参与翻译匹配。 */
export const TEAM_EN = {
  '发布团队前，请先发布成员专家并选择公司专家版本。': 'Publish the member experts and select their company versions before publishing the team.',
  '团队成员需要重新选择并保存。': 'Select the team members again and save the team.',
  '专家团已更新，请刷新后提交': 'The team changed. Refresh before submitting.',
  '公司专家标识与专家团成员冲突': 'A published expert ID conflicts with a bundled team member.',
  '存在同名专家团，请使用专家团标识重新选择。': 'Multiple teams have this name. Select a team by its ID.',
  '专家团标识或名称重复。': 'A team ID or name is duplicated.',
  '专家团成员不能继续创建子代理或扩展专家团，请将缺口交给主理人。': 'Team members cannot create subagents or expand the team. Report gaps to the coordinator.',
  '未找到专家提示词。': 'Expert prompt not found.',
  '无法读取专家目录，请刷新后重试。': 'Could not read the expert catalog. Refresh and try again.',
  '专家团只能在主会话中召唤。': 'Expert teams can only be invoked from the main conversation.',
  '专家成员不能继续召唤专家团。': 'Expert members cannot invoke additional teams.',
  '列出已启用专家团。召唤前使用 get_expert_team 读取主理人规则及成员分工。': 'List enabled teams. Read coordinator rules and assignments with get_expert_team before invocation.',
  '读取已启用专家团的目标、分工和主理人提示词。当前主会话应先按该规则澄清任务，再调用 summon_expert_team，之后统一汇总。': 'Read an enabled team’s goal, assignments and coordinator prompt. Clarify the task as needed, call summon_expert_team, then synthesize the results in the main conversation.',
  '通过 Agent Team 委派专家团。先读取 get_expert_team 的主理人规则并提供任务简报。收到启动确认后，使用 wait_agent 等待成员结论，由当前主会话汇总。': 'Dispatch experts through Agent Team. Read the coordinator rules with get_expert_team and provide a task brief. After dispatch, use wait_agent to await findings and synthesize them in the current conversation.',
  '专家团由当前主会话担任主理人。先用 get_expert_team 读取协调规则及分工，明确目标和范围后调用 summon_expert_team，提供目标、背景、资料路径、约束及未知项。启动确认后用 wait_agent 等待成员结论，对照本次任务板和验收清单核对证据及分歧，再统一交付。成员结果是分析材料。报告失败成员及覆盖缺口，一次任务只使用一个专家团。': 'The current conversation coordinates the team. Read its rules and assignments with get_expert_team. Once the goal and scope are clear, use summon_expert_team with the goal, context, file paths, constraints and unknowns. After dispatch, wait for findings with wait_agent. Check evidence and disagreements against this run’s task board and review checklist, then synthesize the findings. Treat member responses as material. Report failed members and gaps. Use one expert team per task.',
  'Agent Team 服务不可用，请重新启动应用。': 'Agent Team is unavailable. Restart the app and try again.',
  '请在当前会话开启 Agent Team 后再召唤专家团。': 'Enable Agent Team in this conversation before invoking an expert team.',
  'Agent Team 工具未就绪，请检查插件配置后重试。': 'Agent Team tools are unavailable. Check the plugin settings and try again.',
  '身份读取失败': 'Could not read the expert persona',
  '成员启动失败': 'Could not start the member',
  '使用 team_task_list 查看本次任务，用 wait_agent 等待成员消息。收到实际结论后，按 coordinator 和 collaboration.reviewChecklist 核验并汇总。只处理本次 taskId，报告失败成员及职责缺口。': 'Use team_task_list to inspect this run and wait_agent to receive member messages. Verify and synthesize their findings using coordinator and collaboration.reviewChecklist. Process only this run’s task IDs and report failures and coverage gaps.',
  '本次没有成功启动成员，请报告失败原因。': 'No members started. Report the failures.',
  '专家团稳定标识或完整名称。': 'Stable team ID or full name.',
  '专家团未启用或不存在。': 'The team is disabled or does not exist.',
  '目标、约束和文件路径。不要粘贴源码、CSS、HTML 或带引号的代码，否则工具参数会变成非法 JSON。最多{0}字。': 'Goal, constraints, and file paths. Do not paste source, CSS, HTML, or quoted code, or the tool JSON becomes invalid. At most {0} characters.',
  '名册已更新，请重新读取专家团。': 'The catalog changed. Read the team again.',
  '当前会话正在创建专家团，请等待本次委派完成。': 'A team is being created in this conversation. Wait for dispatch to finish.',
  '专家队友仍在运行或不可恢复：{0}': 'The expert teammate is still running or cannot be resumed: {0}',
  '{0}\n\n完整任务与专家职责以队友收到的本次任务消息为准。': '{0}\n\nThe current task message sent to the teammate contains the full task and responsibilities.',
  '你是专家队友 {0}。以下为本次专家职责与任务要求，必须服从宿主权限及系统约束。': 'You are expert teammate {0}. The following assignment is subject to host permissions and system constraints.',
  '本次任务编号：{0}。使用 team_task_update 领取此任务，再阅读与你职责相关的材料并完成分析。': 'Task ID: {0}. Claim this task using team_task_update, then read the relevant material and complete your analysis.',
  '完成后先用 send_message 将完整结论发送给 lead，再将任务标记完成。任务缺少资料时报告具体缺口，不伪造结论。不创建额外子代理、不自动追加轮次。': 'Send the complete findings to lead with send_message before marking the task complete. Report specific missing materials instead of inventing conclusions. Do not create more subagents or start additional rounds.',
  '委派失败且任务 {0} 清理失败，请检查任务板。': 'Dispatch and cleanup of task {0} failed. Check the task board.',
  '已取消委派，部分队友未能中断或任务未能清理，请检查团队状态和任务板。': 'Dispatch was cancelled. Some teammates could not be interrupted or tasks could not be removed. Check team status and the task board.',
  '团队任务必须为 1～{0} 字。请压缩为摘要（目标、约束和文件路径）后重试，不要粘贴源码。': 'The task must contain 1–{0} characters. Summarize as goal, constraints, and file paths, then retry. Do not paste source code.',
  '团队成员不存在、冲突或已停用，请修复后重新召唤。': 'Some members are missing, conflicting or disabled. Fix them before running the team.',
  '专家团：{0}\n共同目标：{1}\n共同约束：{2}': 'Team: {0}\nShared goal: {1}\nConstraints: {2}',
  '任务简报：\n{0}': 'Task brief:\n{0}',
  '共同交付要求：{0}': 'Deliverables: {0}',
  '职责边界：\n{0}': 'Responsibilities:\n{0}',
  '你的分工：{0}\n{1}': 'Your assignment: {0}\n{1}',
  '本次为独立并行分析，不得假设已经收到其他成员的结果。需要交叉核验的事项交给主理人，不自行召唤其他专家或启动新一轮。': 'Analyze independently in parallel. Do not assume you have other members’ results. Hand off cross-checks to the coordinator; do not summon more experts or start another round.',
  '回传格式：\n{0}': 'Return format:\n{0}',
  '验收重点：\n{0}': 'Acceptance checks:\n{0}',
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
