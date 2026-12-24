/** Unsaved-draft protection shared by every product editor, and conflict review for experts and teams. */
import { useState, type ReactNode, type Ref } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LibraryConfirm } from './library-ui.tsx'
import type { AgencyTranslate } from './team-locale.ts'
import { useUnloadGuard } from './unload-guard.ts'
import { useEventHandler } from './use-event-handler.ts'
import css from './Experts.module.css'

/** Protect an unsaved draft or pending write from closing and window reloads.
 * @param dirty Whether the form differs from its loaded values.
 * @param busy Whether a read or write is pending.
 * @param isLocked Reads the operation lock at the moment a close is requested.
 * @param onClose Dismiss the editor after an unchanged edit or an explicit discard.
 * @returns Discard state and the guarded close commands.
 */
export function useDraftGuard(dirty: boolean, busy: boolean, isLocked: () => boolean, onClose: () => void): {
  readonly discarding: boolean
  readonly requestClose: () => void
  readonly keepEditing: () => void
} {
  const [discarding, setDiscarding] = useState(false)
  useUnloadGuard(dirty || busy)
  return {
    discarding,
    keepEditing: () => { setDiscarding(false) },
    requestClose: () => {
      if (discarding) { setDiscarding(false); return }
      if (isLocked()) return
      if (dirty) setDiscarding(true)
      else onClose()
    },
  }
}

/** Ask before dropping unsaved form values.
 * @param props Localized text and the two outcomes.
 * @returns The shared destructive confirmation.
 */
export function DiscardConfirm(props: { readonly t: AgencyTranslate; readonly keep: () => void; readonly discard: () => void }) {
  const { t } = props
  return <LibraryConfirm closeLabel={t('dialog.close')} title={t('custom.discardTitle')} description={t('custom.discardDesc')}
    cancelLabel={t('custom.keep')} confirmLabel={t('custom.discard')} danger close={props.keep} confirm={props.discard} />
}

/** Read the saved content after a write conflict, compare it, then continue with either version.
 * @param props Review state, the saved content to compare and the two outcomes.
 * @returns The review area; both choices only prepare the next save.
 */
export function ConflictReview(props: {
  readonly t: AgencyTranslate
  readonly areaRef: Ref<HTMLElement>
  readonly triggerRef: Ref<HTMLButtonElement>
  readonly busy: boolean
  readonly reading: boolean
  readonly onRead: () => void
  /** Saved content; omitted until the latest version is read. */
  readonly children?: ReactNode
  /** Whether the saved record still exists. */
  readonly exists: boolean
  readonly keepLabel: string
  readonly onContinue: (useLatest: boolean) => void
}) {
  const { t, busy } = props
  const pending = busy ? 'product-control-pending' : undefined
  const keepDraft = useEventHandler(() => { props.onContinue(false) })
  const takeLatest = useEventHandler(() => { props.onContinue(true) })
  return <section ref={props.areaRef} className={css.review}>
    <Button ref={props.triggerRef} variant="outline" aria-disabled={busy} aria-busy={props.reading} className={pending}
      onClick={props.onRead}>{t('custom.reviewLatest')}</Button>
    {props.children !== undefined && <>
      <h4>{t('custom.latestContent')}</h4>
      {props.children}
      <p>{t('custom.reviewHint')}</p>
      <div className={css.row}>
        <Button variant="outline" aria-disabled={busy} className={pending} onClick={keepDraft}>{props.keepLabel}</Button>
        {props.exists && <Button variant="outline" aria-disabled={busy} className={pending} onClick={takeLatest}>{t('custom.useLatest')}</Button>}
      </div>
    </>}
  </section>
}
