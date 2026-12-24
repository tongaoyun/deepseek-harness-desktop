/** Read-only expert details with formatted instructions. */
import { useCallback, useMemo, useRef } from 'react'
import { Button, MarkdownText, Modal, Tag, type MarkdownLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ExpertDetails } from '../expert-contract.ts'
import type { ExpertView } from './catalog.ts'
import { ExampleButtons } from './example-fields.tsx'
import { expertAvatarUrl } from './expert-avatar.ts'
import { inputTriggerSourceName } from './expert-mentions.ts'
import { useEventHandler } from './use-event-handler.ts'
import css from './Experts.module.css'

/** Show what the expert does and needs; its instructions stay folded. "Use" and the examples hand it to the chat draft.
 * @param props Selected expert, its package details and the dialog commands.
 * @returns The details dialog; its content scrolls while the footer stays in view.
 */
export function ExpertDetailsDialog({ expert, details, locale, busy, error, t, onUse, onClose }: {
  readonly expert: ExpertView
  readonly details: ExpertDetails
  readonly locale: 'zh' | 'en'
  readonly busy: boolean
  readonly error: string | null
  readonly t: TranslateNS<'agency'>
  /** Omitted when the expert cannot be selected. */
  readonly onUse?: ((example?: string) => void) | undefined
  readonly onClose: () => void
}) {
  const labels = useMemo<MarkdownLabels>(() => ({
    code: { copyLabel: t('code.copy'), copiedLabel: t('code.copied') }, footnotes: t('markdown.footnotes'),
  }), [t])
  const { name } = expert
  const title = useRef<HTMLHeadingElement>(null)
  const focusTitle = useCallback(() => title.current, [])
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
          <h2 ref={title} tabIndex={-1}>{name}</h2>
          <div className={css.cardMeta}>
            <Tag tone="neutral">{inputTriggerSourceName(expert.division, locale)}</Tag>
            <Tag>{t(expert.company ? 'settings.source.company' : 'custom.source')}</Tag>
          </div>
        </div>
      </header>
      <section>
        <h3>{t('expert.abilities')}</h3>
        <p>{expert.description}</p>
        {details.examples.length > 0 && <ExampleButtons examples={details.examples} busy={busy} t={t} focusTarget={focusTitle}
          onSelect={onUse} />}
      </section>
      {details.connectors.length > 0 && <section>
        <h3>{t('expert.connectors')}</h3>
        <div className={css.cardMeta}>
          {details.connectors.map(connector => <Tag key={connector.id} tone={connector.ready ? 'success' : 'warning'}>
            {t(connector.ready ? 'expert.connectorReady' : 'expert.connectorMissing', { name: connector.name })}
          </Tag>)}
        </div>
        {details.connectors.some(connector => !connector.ready) && <p className={css.note}>{t('expert.connectorsHint')}</p>}
      </section>}
      <section>
        <details>
          <summary>{t('expert.instructions')}</summary>
          <MarkdownText text={details.instructions} labels={labels} />
        </details>
      </section>
    </div>
  </Modal>
}
