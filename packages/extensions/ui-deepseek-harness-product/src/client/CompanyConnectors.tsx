/** Page of one company connector in the official Connectors section. */
import type { ReactNode } from 'react'
import type {} from '@deepseek-ai/dsh-client-ui-connectors/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { InjectFace, PropsLocale, PropsRenderFactories, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from '../locales.ts'
import { FAILED_ENTRY, type CompanyConnectorsFace } from './company-connectors.ts'
import { productErrorMessage } from './product-errors.ts'
import css from '../DeepSeekHarnessProduct.module.css'

const STATE_LABELS = { ready: 'connectorReady', authorize: 'connectorAuthorizationRequired', unavailable: 'connectorUnavailable' } as const

/** Show what the selected connector can do, with its authorization control.
 * @param props Selected entry, connector state and commands, the official detail Factory, and localized text.
 * @returns The connector's page, or null while the list is being read for the first time.
 */
export function CompanyConnectors({ entryId, useCompanyConnectors, reload, change, renderFactorySlot, t }: Pick<PropsRuntime<'connectors.entry'>, 'entryId'>
  & PropsRenderFactories & PropsLocale<typeof NS> & InjectFace<CompanyConnectorsFace>): ReactNode {
  const { connectors, pending, failure, authorizing } = useCompanyConnectors(state => state)
  const connector = connectors?.find(item => item.id === entryId)
  const failed = failure && { message: productErrorMessage(failure.error, t, 'connectorsFailed'),
    actionLabel: t('retry'), retryBusy: pending, onAction: reload }
  if (connector === undefined) {
    if (failed) return renderFactorySlot('plugins.detail.shell', { title: t('connectorsUnread'), notice: failed })
    if (connectors === undefined || entryId === FAILED_ENTRY) return null
    return <p role="alert" className={css.connectorNotice}>{t('connectorGone')}</p>
  }
  const { name, summary, state, revocable, tools } = connector
  return <>
    {renderFactorySlot('plugins.detail.shell', {
      title: name,
      statusTag: t(STATE_LABELS[state]),
      description: summary || undefined,
      notice: failed,
      primaryAction: revocable || state === 'authorize' ? {
        label: t(revocable ? 'connectorRevoke' : 'connectorAuthorize'),
        ariaLabel: t(revocable ? 'connectorRevokeName' : 'connectorAuthorizeName', { name }),
        onClick: () => { change(connector) },
      } : undefined,
    })}
    {authorizing && state === 'authorize' && <p role="status" className={css.connectorNotice}>{t('connectorAuthorizing')}</p>}
    {tools.length > 0 && <section className={css.connectorTools}>
      <h4>{t('connectorTools')}</h4>
      <ul aria-label={t('connectorTools')}>{tools.map(tool => <li key={tool}>{tool}</li>)}</ul>
    </section>}
  </>
}
