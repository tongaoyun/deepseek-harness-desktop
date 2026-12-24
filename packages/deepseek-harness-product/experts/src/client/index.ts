import React from 'react'
import { createExpertClientState, preload } from './client-state.ts'
import { type ReferenceInsertionTarget } from './reference-insertion.ts'
import type { TeamInsertion } from './team-reference.ts'
import { createInsertionBindings } from './insertion-bindings.ts'
import { type Context as CordisClientContext } from '@deepseek-ai/cordis'
import { type ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import { type SessionId } from '@deepseek-ai/dsh-client-connection/client'
import { agencyText, zh, en, type AgencyKey } from './locales.ts'
import { TYPERT_REMOTE } from './remote.ts'
import type { AgencyAgentsRemoteApi } from './expert-mutations.ts'
import { buildExpertReference, formatExpertMentionInsertion } from './expert-mentions.ts'
import { type SubmitContent } from './content-submission.ts'
import { type ExpertView } from './catalog.ts'
import { type ExpertTeam } from '../team-contract.ts'
import { createTeamActionConfirmations, TeamActionConfirmation } from './team-confirmation.tsx'
import { AgentsButton } from './expert-picker.tsx'
import { AgencySettingsPage } from './expert-settings.tsx'
import { registerInputSources } from './input-sources.ts'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import { ExpertError } from '../expert-error.ts'

export { compareExpertName, expertDivisionFilterValues, sortExpertsByEnabled, sortExpertsByOrder } from './expert-order.ts'
export { formatExpertMention, formatExpertMentionInsertion, buildExpertMentionLexicon, inputTriggerSourceName, inputTriggerSourceId, buildExpertReference, expertMentionFromReference, insertSelectedExpert } from './expert-mentions.ts'
export { writeErrorKey, writeErrorMessage, writeEnabled } from './expert-mutations.ts'
export { keepComposerFocus, AgentsButton } from './expert-picker.tsx'
export { AgencySettingsPanel } from './expert-settings.tsx'

export { CategorySelect } from './category-select.tsx'
export { useDraftGuard } from './editor-draft.tsx'
export { LibraryConfirm } from './library-ui.tsx'
export type { ContentSubmission, SubmitContent } from './content-submission.ts'
export { insertExpertReference, type ReferenceInsertionTarget } from './reference-insertion.ts'
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** agency-agents 客户端词条命名空间。 */
    agency: AgencyKey
  }
}

/** 本插件客户端词条字典命名空间。 */
const NS = 'agency'


type ClientContext = CordisClientContext


/** 全局目录入口没有 sessionId 时，按原生主视图 retain 查找目标。 */
export function resolveTargetSessionId(
  sessions: Pick<ISessions, 'list'>,
  sessionId?: SessionId,
): SessionId | undefined {
  if (sessionId !== undefined) return sessionId
  return Object.values(sessions.list.getSnapshot().byId)
    .find(session => (session.retainedBy.mainView ?? 0) > 0)?.id
}

export function resolveReferenceInsertionTarget(
  sessions: Pick<ISessions, 'list' | 'scope'>,
  sessionId?: SessionId,
  getInput?: (actx: NonNullable<ReturnType<ISessions['scope']>>) => ReferenceInsertionTarget | undefined,
): ReferenceInsertionTarget | undefined {
  const targetSessionId = resolveTargetSessionId(sessions, sessionId)
  if (targetSessionId === undefined) return undefined
  const actx = sessions.scope(targetSessionId)
  return actx === undefined ? undefined : getInput?.(actx)
}
export const inject = ['slots', 'inputTriggers', 'locale', 'remote', 'sessions', 'conversation', 'layout', 'uiWorkspace', 'fileActions']

/** 宿主页面提供的可选能力。 */
export interface ExpertClientConfig {
  /** 包裹专家页的访问控制。 */
  readonly PageAccess?: React.ComponentType<React.PropsWithChildren>
  /** 提交企业发布；未提供时不显示提交入口。 */
  readonly submitContent?: SubmitContent | undefined
  /** 打开提交记录；未提供时不显示入口。 */
  readonly openSubmissions?: (() => void) | undefined
}

/** 注册专家页、聊天选择器和 @ 引用来源。
 * @param ctx 客户端上下文。
 * @param config 宿主页面提供的可选能力。
 * @returns 卸载 Remote 的清理函数。
 */
export async function apply(ctx: ClientContext, config: ExpertClientConfig = {}): Promise<() => Promise<void>> {
  // Read the mounted native Client Session service once and use its public contract.
  // Widen only the lookup boundary so the Host SessionStore declaration cannot leak
  // into this client entrypoint; no second session API is introduced.
  const getService: (name: string) => unknown = ctx.get.bind(ctx)
  const sessions = getService('sessions') as ISessions
  // t 为稳定引用（调用时读取当前 locale），locale 切换由
  // framework 以 (namespace, revision) 重新派生注入的 t 并触发重渲染。
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'agency-agents: dictionaries')
  const t = ctx.locale.bind(NS)
  const getActive = (): 'zh' | 'en' => ctx.locale.getSnapshot().active === 'en' ? 'en' : 'zh'

  // 挂载本插件的 Typert Remote：host 端由 gateway 的 SRC 自动发现（@Remote
  // markers）。namespace 是独立的 Cordis 服务，必须在挂载后通过 ctx.get()
  // 获取；直接读取 ctx.remote.agencyAgents 会要求预先注入该服务并导致死锁。
  const disposeRemote = await ctx.remote.$mount(TYPERT_REMOTE)
  const remote = ctx.get('remote.agencyAgents') as AgencyAgentsRemoteApi | undefined
  if (remote === undefined) throw new ExpertError(agencyText(getActive(), 'error.remoteMissing'), 'EXPERT_UNAVAILABLE')

  const cache = createExpertClientState(remote)
  ctx.effect(() => () => { cache.catalog.dispose(); cache.teams.dispose() }, 'agency-agents: snapshots')

  const preloadAll = () => { preload(cache.teams); preload(cache.catalog) }
  preloadAll()
  const resolveTarget = (sessionId?: SessionId): ReferenceInsertionTarget | undefined => resolveReferenceInsertionTarget(
    sessions, sessionId,
    actx => ctx.conversation.input.for(actx),
  )
  ctx.on('connection/reset', () => {
    cache.catalog.reset()
    cache.teams.reset()
    preloadAll()
  })
  const confirmations = createTeamActionConfirmations()
  ctx.effect(() => confirmations.dispose, 'agency-agents: confirmations')
  ctx.slots.inject('shell.overlay', () => ctx.slots.register({
    name: 'shell.overlay', id: 'agency-agents-confirmation', locale: NS, inject: () => ({ hooks: { teamAction: confirmations.request } }),
  }, TeamActionConfirmation))
  const { bindExpertInsertion, captureTeam } = createInsertionBindings(cache, resolveTarget, getActive, (sessionId, text, span) => {
    const targetSessionId = resolveTargetSessionId(sessions, sessionId)
    const actx = targetSessionId === undefined ? undefined : sessions.scope(targetSessionId)
    return actx?.bail('slash/input-insert-text', { text, span }) === true
  }, confirmations.confirm)

  const startWithPrompt = (prompt: string): void => {
    ctx.uiWorkspace.startSession(undefined, { prompt, whenDraftExists: 'append' })
  }
  const startCreation = (kind: 'expert' | 'team'): void => {
    startWithPrompt(t(kind === 'expert' ? 'creation.expertPrompt' : 'creation.teamPrompt'))
  }

  // 从专家页选用时写入当前会话并打开它；没有会话时新建一个。
  const prepareExpertUse = () => {
    const sessionId = resolveTargetSessionId(sessions)
    const insert = bindExpertInsertion(sessionId).prepareInsertion()
    return (expert: ExpertView, example?: string): void => {
      if (sessionId === undefined) {
        const mention = formatExpertMentionInsertion(expert.name)
        startWithPrompt(example === undefined ? mention : `${mention}\n\n${example}`)
        return
      }
      if (!insert(buildExpertReference(expert), example)) throw new ExpertError(t('error.insertFailed'), 'EXPERT_UNAVAILABLE')
      ctx.uiWorkspace.openSession(sessionId)
    }
  }
  const prepareTeamUse = () => {
    const sessionId = resolveTargetSessionId(sessions)
    const insert = bindExpertInsertion(sessionId).prepareTeamSelection()
    return async (team: ExpertTeam, example?: string): Promise<TeamInsertion> => {
      if (sessionId === undefined) {
        const mention = t('team.mention', { name: team.name })
        startWithPrompt(example === undefined ? mention : `${mention}\n\n${example}`)
        return true
      }
      const inserted = await insert(team, example)
      if (inserted === true) ctx.uiWorkspace.openSession(sessionId)
      return inserted
    }
  }

  ctx.slots.inject('main', () => ctx.slots.register(
    { name: 'main', key: 'deepseek-harness-experts', locale: NS,
      inject: () => ({
        fileActions: ctx.fileActions, remote, cache, getActive, startCreation, prepareExpertUse, prepareTeamSelection: prepareTeamUse,
        submitContent: config.submitContent, openSubmissions: config.openSubmissions,
        hooks: { expertCatalog: cache.catalog, expertTeams: cache.teams } }),
    },
    props => React.createElement(config.PageAccess ?? React.Fragment, null, React.createElement(AgencySettingsPage, props)),
  ))

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register(
    {
      name: 'conversation.input.left', id: 'agency-agents', order: 0, locale: NS,
      ...({ inject: bindExpertInsertion } as Record<string, unknown>),
    },
    props => React.createElement(AgentsButton, { ...props, remote, cache, getActive }),
  ))
  registerInputSources(ctx, cache, getActive, captureTeam)
  return disposeRemote
}
