import type { SessionId } from '@deepseek-ai/dsh-client-connection/client'
import type { ReferenceInsert, TokenSpan } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ExpertTeam } from '../team-contract.ts'
import type { ExpertClientState } from './client-state.ts'
import { insertExpertReference, type ReferenceInsertionTarget } from './reference-insertion.ts'
import type { ConfirmTeamAction } from './team-confirmation.tsx'
import { insertTeamReference, type TeamInsertion } from './team-reference.ts'

/** Capture the editor and connection when selection starts, not when confirmation settles. */
export function createInsertionBindings(
  cache: ExpertClientState,
  resolveTarget: (sessionId?: SessionId) => ReferenceInsertionTarget | undefined,
  getActive: () => 'zh' | 'en',
  insertText: (sessionId: SessionId | undefined, text: string, span: TokenSpan) => boolean,
  confirm: ConfirmTeamAction,
) {
  function capture(sessionId: SessionId | undefined, signal: AbortSignal) {
    const target = resolveTarget(sessionId)
    if (!target) return undefined
    const isCurrent = () => !signal.aborted && resolveTarget(sessionId) === target
    return { target, isCurrent }
  }

  function captureTeam(sessionId?: SessionId) {
    const signal = AbortSignal.any([cache.catalog.signal, cache.teams.signal])
    const binding = capture(sessionId, signal)
    if (!binding) return undefined
    const { target, isCurrent } = binding
    const guarded = {
      state: target.state,
      insertReference: (...args) => isCurrent() && target.insertReference(...args),
      insertText: (text, span) => isCurrent() && insertText(sessionId, text, span),
      notify: (level, text) => { if (isCurrent()) target.notify?.(level, text) },
    } satisfies ReferenceInsertionTarget
    return {
      notify: guarded.notify,
      async insert(team: ExpertTeam, example?: string, span?: TokenSpan): Promise<TeamInsertion> {
        if (!isCurrent()) return false
        const inserted = await insertTeamReference(guarded, team, example, span, getActive(),
          message => isCurrent() ? confirm(message, signal) : Promise.resolve(false))
        // Losing the input also closes the confirmation; only the user's own refusal is a cancellation.
        return inserted === 'cancelled' && !isCurrent() ? false : inserted
      },
    }
  }

  function bindExpertInsertion(sessionId?: SessionId) {
    return {
      prepareTeamSelection() {
        const selection = captureTeam(sessionId)
        return (team: ExpertTeam, example?: string) => selection?.insert(team, example) ?? false
      },
      prepareInsertion() {
        const binding = capture(sessionId, cache.catalog.signal)
        return (reference: ReferenceInsert, example?: string) => !!binding
          && binding.isCurrent() && insertExpertReference(binding.target, reference, example)
      },
    }
  }
  return { bindExpertInsertion, captureTeam }
}
