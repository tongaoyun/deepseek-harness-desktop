/** Draft confirmations requested by composer actions and rendered in the official shell overlay. */
import { createSnapshotStore, type ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { LibraryConfirm } from './library-ui.tsx'
import { useEventHandler } from './use-event-handler.ts'

/** One pending question; settling it closes the dialog. */
interface TeamActionRequest {
  readonly message: string
  readonly settle: (accepted: boolean) => void
}

/** Ask one question and resolve with the user's answer. */
export type ConfirmTeamAction = (message: string, signal?: AbortSignal) => Promise<boolean>

/** Plugin-owned requester and the state its overlay renders. */
export interface TeamActionConfirmations {
  readonly confirm: ConfirmTeamAction
  readonly request: ObservableSnapshot<TeamActionRequest | null>
  /** Answer the pending question with false when the plugin unloads. */
  readonly dispose: () => void
}

/** Create the confirmations of one plugin instance; a new question cancels the pending one.
 * @returns Requester, overlay state and disposer.
 */
export function createTeamActionConfirmations(): TeamActionConfirmations {
  const request = createSnapshotStore<TeamActionRequest | null>(null)
  return {
    request,
    dispose: () => { request.getSnapshot()?.settle(false) },
    confirm: (message, signal) => {
      if (signal?.aborted) return Promise.resolve(false)
      request.getSnapshot()?.settle(false)
      return new Promise((resolve) => {
        const settle = (accepted: boolean): void => {
          if (request.getSnapshot() !== pending) return
          signal?.removeEventListener('abort', cancel)
          request.set(null)
          resolve(accepted)
        }
        const cancel = (): void => { settle(false) }
        const pending: TeamActionRequest = { message, settle }
        signal?.addEventListener('abort', cancel, { once: true })
        request.set(pending)
      })
    },
  }
}

/** Render the pending question in the shared confirmation dialog.
 * @param props Pending request and localized text.
 * @returns The dialog, or null when nothing is pending.
 */
export function TeamActionConfirmation({ useTeamAction, t }: PropsLocale<'agency'>
  & InjectFace<{ readonly hooks: { readonly teamAction: TeamActionConfirmations['request'] } }>) {
  const request = useTeamAction(value => value)
  const cancel = useEventHandler(() => { request?.settle(false) })
  const accept = useEventHandler(() => { request?.settle(true) })
  return request && <LibraryConfirm closeLabel={t('dialog.close')} title={t('team.confirmSelect')} description={request.message}
    cancelLabel={t('custom.cancel')} confirmLabel={t('team.confirm')}
    close={cancel} confirm={accept} />
}
