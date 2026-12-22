/** Company connectors available to the employee, with personal authorization. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { z } from 'zod'
import { Button, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ConnectorViewSchema, type ConnectorView } from '@deepseek-harness/product/connectors'
import type { NS } from '../locales.ts'
import { useLibraryRequests } from './library-data.ts'
import { productErrorMessage } from './product-errors.ts'
import { ProductActionLabel } from './ProductActionLabel.tsx'
import { ProductLoading } from './ProductLoading.tsx'
import { useLibraryListing } from './useLibraryListing.ts'
import css from '../DeepSeekHarnessProduct.module.css'

const connectorsSchema = z.array(ConnectorViewSchema).readonly()
const STATE_LABELS = { ready: 'connectorReady', authorize: 'connectorAuthorizationRequired', unavailable: 'connectorUnavailable' } as const
const STATE_TONES = { ready: 'success', authorize: 'warning', unavailable: 'neutral' } as const
interface Listing { readonly connectors: readonly ConnectorView[]; readonly totalPages: number }

function ConnectorRow({ connector, changing, onChange, t }: PropsLocale<typeof NS> & {
  readonly connector: ConnectorView
  /** Connector whose authorization is being changed. */
  readonly changing: string | undefined
  readonly onChange: (connector: ConnectorView) => Promise<void>
}): ReactNode {
  const { id, name, summary, state, revocable, tools } = connector
  const change = useCallback(() => { if (changing === undefined) void onChange(connector) }, [changing, connector, onChange])
  return <li>
    <div>
      <strong>{name}</strong>
      <Tag tone={STATE_TONES[state]}>{t(STATE_LABELS[state])}</Tag>
      {(revocable || state === 'authorize') && <Button size="sm" variant="outline"
        aria-label={t(revocable ? 'connectorRevokeName' : 'connectorAuthorizeName', { name })}
        aria-disabled={changing !== undefined} aria-busy={changing === id} onClick={change}>
        <ProductActionLabel pending={changing === id} pendingLabel={t('loading')}
          label={t(revocable ? 'connectorRevoke' : 'connectorAuthorize')} />
      </Button>}
    </div>
    {summary && <p>{summary}</p>}
    {tools.length > 0 && <p>{t('connectorTools', { tools: tools.join(t('connectorToolSeparator')) })}</p>}
  </li>
}

/** Read connectors each time the dialog opens and again when the employee returns from the provider's page.
 * @param props Localized text and the close command.
 * @returns The connector dialog.
 */
export function CompanyConnectors({ t, onClose }: PropsLocale<typeof NS> & { readonly onClose: () => void }): ReactNode {
  const request = useLibraryRequests()
  const [result, setResult] = useState<Listing>()
  const [changing, setChanging] = useState<string>()
  const [authorizing, setAuthorizing] = useState(false)
  const { pending, failure, retry, reload, report } = useLibraryListing<Listing>({
    identity: 'connectors', page: 1, onPage: useCallback(() => {}, []),
    read: async signal => ({ connectors: connectorsSchema.parse(await request('connectors.list', {}, signal)), totalPages: 1 }),
    accept: setResult,
    capture: useCallback(() => undefined, []),
  })
  useEffect(() => {
    if (!authorizing) return
    window.addEventListener('focus', reload)
    return () => { window.removeEventListener('focus', reload) }
  }, [authorizing, reload])
  const change = useCallback(async (connector: ConnectorView) => {
    setChanging(connector.id)
    try {
      await request(connector.revocable ? 'connectors.revoke' : 'connectors.authorize', { id: connector.id })
      if (connector.revocable) reload()
      else setAuthorizing(true)
    } catch (error) { report(error) } finally { setChanging(undefined) }
  }, [reload, report, request])
  return <Modal open title={t('connectorsTitle')} closeLabel={t('close')} onClose={onClose}
    className={`${css.detailModal} ${css.libraryModal} ${css.libraryDialog}`} contentClassName={css.detailModalContent as string}
    footer={<div className={css.libraryMutationFooter}>
      <div className={css.feedbackResult}>
        <span aria-hidden="true">{t('connectorsFailed')}</span>
        {failure
          ? <p role="alert" className={css.catalogError}>{productErrorMessage(failure.error, t, 'connectorsFailed')}</p>
          : authorizing && <p role="status">{t('connectorAuthorizing')}</p>}
      </div>
      <div className={css.detailActions}>
        <Button variant="outline" aria-disabled={pending} aria-busy={pending} onClick={retry}>{t('connectorsRefresh')}</Button>
      </div>
    </div>}>
    {!result && !failure && <ProductLoading label={t('loading')} />}
    {result?.connectors.length === 0 && <p>{t('connectorsEmpty')}</p>}
    {result && result.connectors.length > 0 && <ul className={css.submissionList} aria-label={t('connectorsTitle')} aria-busy={pending}>
      {result.connectors.map(connector => <ConnectorRow key={connector.id} connector={connector} changing={changing}
        onChange={change} t={t} />)}
    </ul>}
  </Modal>
}
