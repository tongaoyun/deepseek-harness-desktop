import type { ReactNode } from 'react'
import { useEffect, useRef, useState } from 'react'
import { Button, IconLinkOutlineRegular, Modal, focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { parseConnectorAuthorization, parseConnectorAuthorizationLaunch } from '@deepseek-harness/product/connector-draft'
import { type DeepSeekHarnessProductKey } from '../locales.ts'
import css from '../DeepSeekHarnessProduct.module.css'
import { invokeProduct, productApi, type ProductApi } from './product-api.ts'
import { type ProductDetail, AUTHORIZATION_TIMEOUT_MS, AUTHORIZATION_POLL_INTERVAL_MS, abortableDelay, DetailIdentity } from './catalog-shared.tsx'
import { ConnectorTools } from './ConnectorTools.tsx'
import { useResultFocus } from './useResultFocus.ts'
import { ProductActionLabel } from './ProductActionLabel.tsx'

export function ConnectorDetailModal({ detail: product, onCatalogChanged, managementActions, onClose, t }: {
  readonly managementActions?: ReactNode
  readonly detail: ProductDetail | undefined
  readonly onClose: () => void
  readonly onCatalogChanged: (beforeCommit: () => void) => Promise<void>
  readonly t: (key: DeepSeekHarnessProductKey) => string
}): ReactNode {
  return <Modal open={product !== undefined} onClose={onClose} title={t('connectorDetails')}
    closeLabel={t('close')} className={`${css.detailModal} ${css.connectorModal}`}
    contentClassName={css.detailModalContent as string}
    footer={managementActions ? <div className={css.detailActions}>{managementActions}</div> : undefined}>
    {product !== undefined && <>
      <div className={css.connectorOverview}>
        <DetailIdentity detail={product} icon={IconLinkOutlineRegular} t={t} />
        {product.summary !== undefined && <p className={css.detailSummary}>{product.summary}</p>}
      </div>
      <ConnectorDetail key={product.id} product={product} onCatalogChanged={onCatalogChanged} t={t} />
    </>}
  </Modal>
}

/** Refresh connector authorization and capabilities without losing retained browsing state or focus.
 * @param props Product version, catalog refresh action and localized labels;
 * the refresh action calls beforeCommit before replacing confirmed details.
 * @returns Authorization and searchable capabilities for this version.
 */
export function ConnectorDetail({ product, onCatalogChanged, t }: {
  readonly product: ProductDetail
  readonly onCatalogChanged: (beforeCommit: () => void) => Promise<void>
  readonly t: (key: DeepSeekHarnessProductKey) => string
}): ReactNode {
  const [authorizationPending, setAuthorizationPending] = useState(false)
  const [authorizationError, setAuthorizationError] = useState(false)
  const [refreshState, setRefreshState] = useState<'idle' | 'pending' | 'failed' | 'retrying'>('idle')
  const refreshing = refreshState === 'pending' || refreshState === 'retrying'
  const refreshFailed = refreshState === 'failed' || refreshState === 'retrying'
  const authorizationOperation = useRef(false)
  const refreshOperation = useRef(false)
  const configurationArea = useRef<HTMLElement>(null)
  const configurationAction = useRef<HTMLButtonElement | null>(null)
  const preserveRefreshFocus = useResultFocus(configurationArea, configurationAction)
  const toolsArea = useRef<HTMLElement>(null)
  const toolsHeading = useRef<HTMLHeadingElement>(null)
  const preserveToolsFocus = useResultFocus(toolsArea, () => {
    const search = toolsArea.current?.querySelector<HTMLInputElement>('input[type="search"]')
    const target = toolsArea.current?.hidden ? configurationAction.current
      : search && !search.closest('[hidden]') ? search : toolsHeading.current ?? configurationAction.current
    if (target) focusWithoutRing(target, { preventScroll: true })
  })
  const lifecycle = useRef<AbortController>(new AbortController())
  const managedAuthorization = product.authMode === 'oauth'
  const readTools = product.tools.filter(tool => tool.access === 'READ')
  const writeTools = product.tools.filter(tool => tool.access === 'WRITE')
  useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    return () => { controller.abort() }
  }, [])
  const invoke = async (api: ProductApi, method: string, signal: AbortSignal): Promise<unknown> => {
    return invokeProduct(api, method, { id: product.id }, signal)
  }
  const refreshCatalog = async (): Promise<void> => {
    const signal = lifecycle.current.signal
    if (refreshOperation.current) return
    refreshOperation.current = true
    setRefreshState(current => current === 'failed' ? 'retrying' : 'pending')
    try {
      signal.throwIfAborted()
      await onCatalogChanged(() => { preserveRefreshFocus(); preserveToolsFocus() })
      signal.throwIfAborted()
      preserveRefreshFocus()
      preserveToolsFocus()
      setRefreshState('idle')
    } catch {
      if (!signal.aborted) { preserveRefreshFocus(); preserveToolsFocus(); setRefreshState('failed') }
    } finally { refreshOperation.current = false }
  }
  const authorize = async (): Promise<void> => {
    const api = productApi()
    if (api === undefined || authorizationOperation.current || refreshOperation.current || refreshState !== 'idle') return
    const lifetime = lifecycle.current.signal
    const signal = AbortSignal.any([lifetime, AbortSignal.timeout(AUTHORIZATION_TIMEOUT_MS)])
    authorizationOperation.current = true
    setAuthorizationPending(true)
    try {
      const launch = await invoke(api, 'connectors.authorization.begin', signal)
      signal.throwIfAborted()
      parseConnectorAuthorizationLaunch(launch, product.id)
      while (true) {
        await abortableDelay(AUTHORIZATION_POLL_INTERVAL_MS, signal)
        const value = await invoke(api, 'connectors.authorization.status', signal)
        signal.throwIfAborted()
        const { status } = parseConnectorAuthorization(value, product.id)
        if (status === 'AUTHORIZED') { setAuthorizationError(false); await refreshCatalog(); return }
        if (status === 'EXPIRED' || status === 'REQUIRED') break
      }
      throw new Error('connector authorization did not complete')
    } catch {
      if (!lifetime.aborted) setAuthorizationError(true)
    } finally {
      authorizationOperation.current = false
      if (!lifetime.aborted) setAuthorizationPending(false)
    }
  }
  const revoke = async (): Promise<void> => {
    const api = productApi()
    if (api === undefined || authorizationOperation.current || refreshOperation.current || refreshState !== 'idle') return
    const signal = lifecycle.current.signal
    authorizationOperation.current = true
    setAuthorizationPending(true)
    try {
      const result = await invoke(api, 'connectors.authorization.revoke', signal)
      signal.throwIfAborted()
      if (parseConnectorAuthorization(result, product.id).status !== 'REQUIRED') throw new Error('Connector revocation was not confirmed')
      setAuthorizationError(false)
      await refreshCatalog()
    } catch {
      if (!signal.aborted) setAuthorizationError(true)
    } finally {
      authorizationOperation.current = false
      if (!signal.aborted) setAuthorizationPending(false)
    }
  }
  return <>
    {managedAuthorization && <section ref={configurationArea}
      className={css.connectorSection} aria-busy={refreshing}>
      <h2>{t('connectorConfiguration')}</h2>
      {refreshFailed && <div className={css.detailActions}>
        <span className={css.catalogError} role="alert">{t('connectorRefreshFailed')}</span>
        <Button ref={configurationAction} variant="outline" size="sm" aria-disabled={refreshing} aria-busy={refreshing}
          className={refreshing ? 'product-control-pending' : undefined} onClick={() => { void refreshCatalog() }}>{t('refresh')}</Button>
      </div>}
      {managedAuthorization && !refreshFailed && <div className={`${css.detailActions} ${css.connectorAuthorizationActions}`}>
        <Button ref={configurationAction} variant={product.authorizationStatus === 'AUTHORIZED' ? 'outline' : 'primary'} size="sm"
          className={authorizationPending || refreshing ? 'product-control-pending' : undefined}
          aria-disabled={authorizationPending || refreshing} aria-busy={authorizationPending || refreshing}
          onClick={() => { void (product.authorizationStatus === 'AUTHORIZED' ? revoke() : authorize()) }}>
          <ProductActionLabel pending={authorizationPending}
            label={t(product.authorizationStatus === 'AUTHORIZED' ? 'revokeAuthorization' : product.authorizationStatus === 'EXPIRED' ? 'reauthorize' : 'authorize')}
            pendingLabel={t(product.authorizationStatus === 'AUTHORIZED' ? 'authorizationWorking' : 'authorizationWaiting')}
            reserveLabels={[t('authorize'), t('reauthorize'), t('revokeAuthorization'), t('authorizationWorking'), t('authorizationWaiting')]} />
        </Button>
        <span className={css.catalogError} aria-hidden={!authorizationError}
          role={authorizationError ? 'alert' : undefined}>{t('authorizationFailed')}</span>
      </div>}
    </section>}
    <section ref={toolsArea} hidden={refreshFailed} className={css.connectorSection} aria-busy={refreshing}>
      <h2 ref={toolsHeading} tabIndex={-1}>{t('connectorTools')}</h2>
      {product.tools.length > 0 && <div className={css.toolSummary}>
        <span>{t('readCapabilityCount').replace('{count}', String(readTools.length))}</span>
        {writeTools.length > 0
          && <span>{t('writeCapabilityCount').replace('{count}', String(writeTools.length))}</span>}
      </div>}
      {product.tools.length === 0 && <p className={css.catalogStatus}>{t('empty')}</p>}
      <div hidden={product.tools.length === 0}>
        <ConnectorTools tools={product.tools} t={t} />
      </div>
    </section>
  </>
}
