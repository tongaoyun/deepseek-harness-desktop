/** Company connectors as rows of the official Connectors tab, each with its own page. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { z } from 'zod'
import { Button, IconDatabaseOutlineRegular, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-connectors/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ConnectorViewSchema, type ConnectorView } from '@deepseek-harness/product/connectors'
import type { NS } from '../locales.ts'
import { useLibraryRequests } from './library-data.ts'
import { observeEmployeeSession, productApi } from './product-api.ts'
import { productErrorMessage } from './product-errors.ts'
import { ProductActionLabel } from './ProductActionLabel.tsx'
import { ProductLoading } from './ProductLoading.tsx'
import { useLibraryListing } from './useLibraryListing.ts'
import css from '../DeepSeekHarnessProduct.module.css'

const connectorsSchema = z.array(ConnectorViewSchema).readonly()
const STATE_LABELS = { ready: 'connectorReady', authorize: 'connectorAuthorizationRequired', unavailable: 'connectorUnavailable' } as const
const STATE_TONES = { ready: 'success', authorize: 'warning', unavailable: 'neutral' } as const
interface Listing { readonly connectors: readonly ConnectorView[]; readonly totalPages: number }
type Text = PropsLocale<typeof NS>

function AuthorizationButton({ connector, changing, onChange, t }: Text & {
  readonly connector: ConnectorView
  /** Connector whose authorization is being changed. */
  readonly changing: string | undefined
  readonly onChange: (connector: ConnectorView) => Promise<void>
}): ReactNode {
  const { id, name, state, revocable } = connector
  const change = useCallback(() => { if (changing === undefined) void onChange(connector) }, [changing, connector, onChange])
  if (!revocable && state !== 'authorize') return null
  return <Button size="sm" variant="outline"
    aria-label={t(revocable ? 'connectorRevokeName' : 'connectorAuthorizeName', { name })}
    aria-disabled={changing !== undefined} aria-busy={changing === id} onClick={change}>
    <ProductActionLabel pending={changing === id} pendingLabel={t('loading')}
      label={t(revocable ? 'connectorRevoke' : 'connectorAuthorize')} />
  </Button>
}

function ConnectorRow({ connector, openPage, action, t }: Text & {
  readonly connector: ConnectorView
  readonly openPage: (page: string) => void
  readonly action: ReactNode
}): ReactNode {
  const { id, name, summary, state } = connector
  const open = useCallback(() => { openPage(id) }, [id, openPage])
  return <li className={css.connectorRow}>
    <span className={css.connectorIcon} aria-hidden="true"><IconDatabaseOutlineRegular size={24} /></span>
    <div className={css.connectorMain}>
      <button type="button" className={css.connectorOpen} onClick={open}>{name}</button>
      {summary && <span className={css.connectorSummary}>{summary}</span>}
    </div>
    <div className={css.connectorEnd}><Tag tone={STATE_TONES[state]}>{t(STATE_LABELS[state])}</Tag>{action}</div>
  </li>
}

function ConnectorPage({ connector, action, t }: Text & { readonly connector: ConnectorView; readonly action: ReactNode }): ReactNode {
  const { name, summary, state, tools } = connector
  return <div className={css.connectorPage}>
    <div className={css.connectorPageHead}>
      <span className={css.connectorIcon} aria-hidden="true"><IconDatabaseOutlineRegular size={24} /></span>
      {action}
    </div>
    <div className={css.connectorPageTitle}><h3>{name}</h3><Tag tone={STATE_TONES[state]}>{t(STATE_LABELS[state])}</Tag></div>
    {summary && <p>{summary}</p>}
    {tools.length > 0 && <>
      <h4>{t('connectorTools')}</h4>
      <ul aria-label={t('connectorTools')}>{tools.map(tool => <li key={tool}>{tool}</li>)}</ul>
    </>}
  </div>
}

function ConnectorItems({ page, openPage, t }: Pick<PropsRuntime<'connectors.items'>, 'page' | 'openPage'> & Text): ReactNode {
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
  const actionFor = (connector: ConnectorView) => <AuthorizationButton connector={connector} changing={changing} onChange={change} t={t} />
  const opened = result?.connectors.find(connector => connector.id === page)
  const waiting = authorizing && result?.connectors.some(connector => connector.state === 'authorize')
  return <>
    {failure && <p role="alert" className={css.connectorNotice}>
      {productErrorMessage(failure.error, t, 'connectorsFailed')}
      <Button variant="ghost" size="sm" aria-disabled={pending} aria-busy={pending} onClick={retry}>{t('retry')}</Button>
    </p>}
    {!failure && waiting && <p role="status" className={css.connectorNotice}>{t('connectorAuthorizing')}</p>}
    {!result && !failure && <ProductLoading label={t('loading')} />}
    {page !== undefined && result && !opened && <p role="alert" className={css.connectorNotice}>{t('connectorGone')}</p>}
    {opened && <ConnectorPage connector={opened} action={actionFor(opened)} t={t} />}
    {page === undefined && result && result.connectors.length > 0
      && <ul className={css.connectorList} aria-label={t('connectorsTitle')} aria-busy={pending}>
        {result.connectors.map(connector => <ConnectorRow key={connector.id} connector={connector} openPage={openPage}
          action={actionFor(connector)} t={t} />)}
      </ul>}
  </>
}

/** Show the signed-in employee's company connectors, reading them again for another employee and when the employee
 * returns from the provider's page.
 * @param props The tab's open page, the action that opens one, and localized text.
 * @returns The rows or the open connector's page, or null while no employee is signed in.
 */
export function CompanyConnectors({ page, openPage, t }: Pick<PropsRuntime<'connectors.items'>, 'page' | 'openPage'> & Text): ReactNode {
  const [employee, setEmployee] = useState<string>()
  useEffect(() => observeEmployeeSession(productApi(), (session) => {
    setEmployee(session.authenticated ? session.employeeId : undefined)
  }), [])
  return employee === undefined ? null : <ConnectorItems key={employee} page={page} openPage={openPage} t={t} />
}
