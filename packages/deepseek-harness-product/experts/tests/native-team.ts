/** Native-typed Agent Teams doubles used by expert dispatch tests. */
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { TeamTaskId, type TeamTaskView } from '@deepseek-ai/dsh-agent-team'
import type SubagentService from '@deepseek-ai/dsh-subagent'
import type { SubagentDescendantListEntry, SubagentActivationSpec } from '@deepseek-ai/dsh-subagent'
import { MessageId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { createUnpublishedSession, MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import { randomUUID } from 'node:crypto'
import { onTestFinished, vi } from 'vitest'
import type { NativeTeamService } from '../src/team-engine.ts'

/** Create a structural Agent with native identity, Session and scoped lifecycle. */
export async function createTeamAgent(ctx?: Context, id = SessionId(randomUUID())): Promise<Agent> {
  const owner = new Context()
  onTestFinished(() => owner.fiber.dispose())
  await owner.plugin(MemorySessionDataService)
  return { id, ctx: ctx ?? owner, options: {}, model: { current: () => undefined, select() {} }, session: await createUnpublishedSession(owner, { id }), status: 'idle',
    inbox: { nextTurn: [], nextStep: [], clear() {}, append() {}, prepend() {},
      replace: () => false, remove: () => false, splice: () => [] },
    send() {}, followup() {}, steer() {}, inject() {}, wake() {}, cancel() {},
    runMaintenance: task => task(new AbortController().signal), whenIdle: () => Promise.resolve() }
}

/** Build one native catalog row with its parent-owned identity. */
export function nativeTeamMember(name: string, parentId: SessionId, activity: 'running' | 'inactive' = 'running'): Extract<SubagentDescendantListEntry, { kind: 'child'; mode: 'continuable' }> {
  return { kind: 'child', id: SessionId(name), name, parentId, activity, depth: 1, mode: 'continuable', label: name, hasChildren: false }
}

function task(): TeamTaskView {
  return { id: TeamTaskId('1'), revision: 1, subject: 'Review', description: 'Review the task',
    status: 'pending', blockedBy: [], writeScopes: [], ready: true, writeScopeWarnings: [] }
}

/** Exercise current native method signatures and statuses without starting model work. */
export function createNativeTeam() {
  const members: SubagentDescendantListEntry[] = []
  const subagents = {
    getProvider: name => name === 'spawn' ? {
      name, inheritsParentContext: false,
      continuable: true, capabilities: { agentOptions: true, agentPreset: true, outputSchema: true, depthLimit: true },
    } : undefined,
    namesOf: vi.fn<SubagentService['namesOf']>(() => ({ self: 'lead' })),
    listDescendants: vi.fn<SubagentService['listDescendants']>(async () => members),
    startActivation: vi.fn(async (request: SubagentActivationSpec) => {
      const name = request.name ?? 'agent-1'
      const member = nativeTeamMember(name, request.parent.id)
      members.push(member)
      return { childId: member.id, name, messageId: MessageId('native-message'),
        result: Promise.resolve({ stopReason: 'completed' as const, output: [] }), dispose: async () => {} }
    }),
    sendMessage: vi.fn<SubagentService['sendMessage']>(async () => MessageId('native-message')),
    interrupt: vi.fn<SubagentService['interrupt']>(() => {}),
  } satisfies Pick<SubagentService, 'getProvider' | 'namesOf' | 'listDescendants' | 'startActivation' | 'sendMessage' | 'interrupt'>
  const service = {
    isEnabled: vi.fn<NativeTeamService['isEnabled']>(() => true),
    createTask: vi.fn<NativeTeamService['createTask']>(async () => task()),
    updateTask: vi.fn<NativeTeamService['updateTask']>(async () => ({ ...task(), revision: 2, status: 'deleted' })),
  } satisfies NativeTeamService
  return { service, subagents, members }
}
