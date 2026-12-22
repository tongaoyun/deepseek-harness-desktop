/** Read-only expert details with formatted instructions. */
import { useMemo } from 'react'
import { Button, MarkdownText, Modal, Tag, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { localizedExpertDescription, localizedExpertName } from '../names.ts'
import type { ExpertView } from './catalog.ts'
import { expertAvatarUrl } from './expert-avatar.ts'
import { inputTriggerSourceName } from './expert-mentions.ts'
import { useEventHandler } from './use-event-handler.ts'
import css from './Experts.module.css'

/** Show who the expert is, what it covers and how it works; "use" hands it to the chat draft.
 * @param props Selected expert, its instructions and the dialog commands.
 * @returns The details dialog; its content scrolls while the footer stays in view.
 */
export function ExpertDetails({ expert, prompt, locale, busy, error, t, onUse, onClose }: {
  readonly expert: ExpertView
  readonly prompt: string
  readonly locale: 'zh' | 'en'
  readonly busy: boolean
  readonly error: string | null
  readonly t: TranslateNS<'agency'>
  /** Omitted when the expert cannot be selected. */
  readonly onUse?: (() => void) | undefined
  readonly onClose: () => void
}) {
  const labels = useMemo<MarkdownLabels>(() => ({
    code: { copyLabel: t('code.copy'), copiedLabel: t('code.copied') }, footnotes: t('markdown.footnotes'),
  }), [t])
  const name = localizedExpertName(expert, locale)
  const use = useEventHandler(() => { if (!busy) onUse?.() })
  return <Modal open title={t('team.detailTitle', { name })} closeLabel={t('dialog.close')} onClose={onClose}
    className={css.wideModal} contentClassName={css.modalContent}
    footer={<>
      <Button variant="outline" data-modal-autofocus onClick={onClose}>{t('settings.promptClose')}</Button>
      {onUse && <Button variant="primary" aria-disabled={busy} aria-busy={busy} className={busy ? 'product-control-pending' : undefined}
        onClick={use}>{t('expert.use')}</Button>}
    </>}>
    <div className={css.details}>
      {error && <p className={css.error} role="alert">{error}</p>}
      <header className={css.detailsHead}>
        <img className={css.expertAvatar} src={expertAvatarUrl(expert)} width={44} height={44} alt="" />
        <div>
          <h2>{name}</h2>
          <div className={css.cardMeta}>
            <Tag tone="neutral">{inputTriggerSourceName(expert.division, locale)}</Tag>
            <Tag>{t(expert.company ? 'settings.source.company' : 'custom.source')}</Tag>
          </div>
        </div>
      </header>
      <section>
        <h3>{t('expert.abilities')}</h3>
        <div>{localizedExpertDescription(expert, locale)}</div>
      </section>
      <section aria-label={t('custom.prompt')}>
        <h3>{t('custom.prompt')}</h3>
        <MarkdownText text={prompt} labels={labels} />
      </section>
    </div>
  </Modal>
}
