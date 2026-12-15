/** 专家团选择复用原生引用和带修订号的正文插入，保留已有内容。 */
import type { ReferenceInsert, TokenSpan } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { teamText, type TeamLocale } from '../team-i18n.ts'
import type { ExpertTeam } from '../team-contract.ts'
import { confirmTeamAction } from './team-confirmation.tsx'
import { referenceEdit, type ReferenceInsertionTarget } from './reference-insertion.ts'

/** 专家团在原生输入引用中的来源标识。 */
export const TEAM_REFERENCE_SOURCE = 'agency-agents:teams'

/**
 * 创建专家团的原生输入引用。
 * @param team - 要选择的专家团。
 * @param locale - 引用展示语言。
 * @returns 带团队标识与剪贴板文本的引用。
 */
export const teamReference = (team: ExpertTeam, locale: TeamLocale = 'zh'): ReferenceInsert => ({
  source: TEAM_REFERENCE_SOURCE,
  ref: team.id,
  label: team.name,
  clipboardText: teamText(locale, '@专家团：{0}\u00A0', [team.name]),
  appearance: 'session',
})

/**
 * 保留正文和附件，确认后替换唯一的团队引用，并在返回前追加已确认的示例。
 * @param target - 当前聊天的原生输入目标。
 * @param team - 要选择的专家团。
 * @param example - 用户选择的任务示例；已有正文时追加需要确认。
 * @param triggerSpan - 要替换的 @ 触发区间及草稿修订号。
 * @param locale - 确认与错误提示语言。
 * @param confirm - 异步确认；挂载方负责取消和核对当前输入目标。
 * @returns 团队引用和需要追加的示例是否在同一次编辑中写入。
 */
export async function insertTeamReference(
  target: ReferenceInsertionTarget | undefined,
  team: ExpertTeam,
  example?: string,
  triggerSpan?: TokenSpan,
  locale: TeamLocale = 'zh',
  confirm = confirmTeamAction,
): Promise<boolean> {
  const tx = (key: string, values?: readonly unknown[]) => teamText(locale, key, values)
  if (!target) return false
  const state = target.state.getSnapshot()
  const unchanged = () => {
    if (target.state.getSnapshot().draftRev === state.draftRev) return true
    target.notify?.('error', tx('草稿已变化，请重新选择专家团。'))
    return false
  }
  if (triggerSpan && triggerSpan.draftRev !== state.draftRev) return false
  if (state.occurrences?.some(o => o.source === TEAM_REFERENCE_SOURCE)) {
    if (triggerSpan) {
      target.notify?.('error', tx('草稿已有专家团，请先移除原团队再通过 @ 选择。'))
      return false
    }
    if (!await confirm(tx('草稿已有专家团，是否替换为当前团队？正文和附件将保留。'), locale) || !unchanged()) return false
  }
  const { span, hasBody } = referenceEdit(state, triggerSpan, TEAM_REFERENCE_SOURCE)
  let suffix = hasBody ? example : example ?? team.examples[0]
  if (hasBody && example !== undefined) {
    const append = await confirm(tx('草稿已有正文，是否保留正文并追加所选示例？取消则仅选择团队。'), locale)
    if (!unchanged()) return false
    if (!append) suffix = undefined
  }
  const reference = teamReference(team, locale)
  return suffix === undefined ? target.insertReference(reference, span) : target.insertReference(reference, span, '\n\n' + suffix)
}
