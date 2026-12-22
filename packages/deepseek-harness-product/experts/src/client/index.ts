/* oxlint-disable -- Imported community source keeps its upstream style. */
import React from 'react'
import { createExpertClientState, preload } from './client-state.ts'
import { type ReferenceInsertionTarget } from './reference-insertion.ts'
import { createInsertionBindings } from './insertion-bindings.ts'
import { teamText } from '../team-i18n.ts'
import { type Context as CordisClientContext } from '@deepseek-ai/cordis'
import { type ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import { type SessionId } from '@deepseek-ai/dsh-client-connection/client'
import { zh, en, type AgencyKey } from './locales.ts'
import { TYPERT_REMOTE } from './remote.ts'
import { CUSTOM_EDITOR_CSS } from './custom-editor.ts'
import { PLUGIN_ID } from './expert-mentions.ts'
import { CSS } from './expert-styles.ts'
import { AgentsButton } from './expert-picker.ts'
import { AgencySettingsPage } from './expert-settings.ts'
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
export { CSS } from './expert-styles.ts'
export { writeErrorKey, writeErrorMessage, writeEnabled } from './expert-mutations.ts'
export { keepComposerFocus, AgentsButton } from './expert-picker.ts'
export { AgencySettingsPanel } from './expert-settings.ts'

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

export async function apply(ctx: ClientContext, config: { readonly PageAccess?: React.ComponentType<React.PropsWithChildren> } = {}): Promise<() => Promise<void>> {
  // Read the mounted native Client Session service once and use its public contract.
  // Widen only the lookup boundary so the Host SessionStore declaration cannot leak
  // into this client entrypoint; no second session API is introduced.
  const getService: (name: string) => unknown = ctx.get.bind(ctx)
  const sessions = getService('sessions') as ISessions
  ctx.effect(() => {
    const tag = document.createElement('style')
    tag.dataset.plugin = PLUGIN_ID
    tag.textContent = CSS + CUSTOM_EDITOR_CSS
    document.head.appendChild(tag)
    return () => { tag.remove() }
  }, 'agency-agents: style')

  // t 为稳定引用（调用时读取当前 locale），locale 切换由
  // framework 以 (namespace, revision) 重新派生注入的 t 并触发重渲染。
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'agency-agents: dictionaries')
  const t = ctx.locale.bind(NS)
  const getActive = (): 'zh' | 'en' => ctx.locale.getSnapshot().active === 'en' ? 'en' : 'zh'

  // 挂载本插件的 Typert Remote：host 端由 gateway 的 SRC 自动发现（@Remote
  // markers）。namespace 是独立的 Cordis 服务，必须在挂载后通过 ctx.get()
  // 获取；直接读取 ctx.remote.agencyAgents 会要求预先注入该服务并导致死锁。
  const disposeRemote = await ctx.remote.$mount(TYPERT_REMOTE)
  const remote = ctx.get('remote.agencyAgents')
  if (remote === undefined) throw new ExpertError(teamText(getActive(), 'agency-agents Remote 挂载后不可用'), 'EXPERT_UNAVAILABLE')

  const cache = createExpertClientState(remote)
  ctx.effect(() => () => { cache.catalog.dispose(); cache.teams.dispose() }, 'agency-agents: snapshots')

  const preloadAll = () => { preload(cache.teams); preload(cache.catalog) }
  preloadAll()
  const resolveTarget = (sessionId?: SessionId): ReferenceInsertionTarget | undefined => resolveReferenceInsertionTarget(
    sessions, sessionId,
    (actx) => ctx.conversation.input.for(actx),
  )
  ctx.on('connection/reset', () => {
    cache.catalog.reset()
    cache.teams.reset()
    preloadAll()
  })
  const { bindExpertInsertion, captureTeam } = createInsertionBindings(cache, resolveTarget, getActive, (sessionId, text, span) => {
    const targetSessionId = resolveTargetSessionId(sessions, sessionId)
    const actx = targetSessionId === undefined ? undefined : sessions.scope(targetSessionId)
    return actx?.bail('slash/input-insert-text', { text, span }) === true
  })

  const startCreation = (kind: 'expert' | 'team'): void => {
    ctx.uiWorkspace.startSession(undefined, {
      prompt: t(kind === 'expert' ? 'creation.expertPrompt' : 'creation.teamPrompt'),
      whenDraftExists: 'append',
    })
  }

  ctx.slots.inject('main', () => ctx.slots.register(
    { name: 'main', key: 'deepseek-harness-experts', locale: NS,
      inject: () => ({ fileActions: ctx.fileActions, remote, cache, getActive, startCreation, prepareTeamSelection: bindExpertInsertion().prepareTeamSelection,
        hooks: { expertCatalog: cache.catalog, expertTeams: cache.teams } }),
    },
    props => React.createElement(config.PageAccess ?? React.Fragment, null, React.createElement(AgencySettingsPage, props)),
  ))

  ctx.slots.inject('conversation.input.left', () => ctx.slots.register(
    {
      name: 'conversation.input.left', id: 'agency-agents', order: 0, locale: NS,
      ...({ inject: bindExpertInsertion } as Record<string, unknown>),
    },
    (props) => React.createElement(AgentsButton, { ...props, remote, cache, getActive }),
  ))
  registerInputSources(ctx, cache, getActive, captureTeam)
  return disposeRemote
}
