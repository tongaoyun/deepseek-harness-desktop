import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import {
  Button, FailureNotice, IconSettingsOutlineMedium, IconQuestionOutlineRegular,
  IconUserOutlineMedium, Menu, Modal, focusWithoutRing,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { EMPLOYEE_AUTH_CLASS_NAME, EMPLOYEE_AUTH_CSS } from '@deepseek-harness/product/auth-screen'
import { DINGTALK_AUTHORIZATION_TIMEOUT_MS } from '@deepseek-harness/product/protocol'
import { NS } from '../locales.ts'
import css from '../DeepSeekHarnessProduct.module.css'
import { DesktopFeedback } from './DesktopFeedback.tsx'
import { invokeProduct, observeEmployeeSession, productApi, type ProductApi } from './product-api.ts'
import type { EmployeeSignInActions } from './employee-sign-in.ts'
import { ProductActionLabel } from './ProductActionLabel.tsx'
import { useResultFocus } from './useResultFocus.ts'
import { ProductInternalError } from '@deepseek-harness/product/errors'

type EmployeeStatus = { readonly phase: 'checking' | 'unavailable' }
  | { readonly phase: 'ready'; readonly session: Awaited<ReturnType<ProductApi['getSession']>> }

/** The persistent sidebar owns employee status, DingTalk authorization, and product settings.
 * A missing or expired employee session opens one full-window login screen. Cancellation suppresses repeated notices.
 * Authorization retries retain their feedback, focused action and reserved label width.
 * If sign-in removes its directory entry, lost return focus uses the employee button or its page when the sidebar is inert.
 */
export function DeepSeekHarnessSettingsMenu({ wide, settingsShortcut, openSettings,
  openEmployeeSignIn, subscribeEmployeeSignIn, t }:
PropsRuntime<'settings.launcher'> & PropsLocale<typeof NS> & EmployeeSignInActions) {
  const [open, setOpen] = useState(false)
  const employeeButton = useRef<HTMLButtonElement>(null)
  const authorizationFocusArea = useRef<HTMLElement | null>(null)
  const authorizationReturn = useRef<() => void>(undefined)
  const preserveAuthorizationFocus = useResultFocus(authorizationFocusArea, () => {
    const employee = employeeButton.current
    if (employee?.isConnected && !employee.closest('[hidden], [inert]')) focusWithoutRing(employee, { preventScroll: true })
    else authorizationReturn.current?.()
  })
  const signOutRequest = useRef<AbortController>(undefined)
  const [signOutPending, setSignOutPending] = useState(false)
  const [signOutError, setSignOutError] = useState(false)
  useEffect(() => () => { signOutRequest.current?.abort() }, [])
  const signOut = useCallback(async (): Promise<void> => {
    if (signOutRequest.current) return
    const api = productApi()
    if (!api) { setSignOutError(true); return }
    const controller = new AbortController()
    signOutRequest.current = controller
    setSignOutPending(true)
    try {
      await invokeProduct(api, 'auth.signOut', undefined, controller.signal)
      controller.signal.throwIfAborted()
      setSignOutError(false)
    } catch {
      if (!controller.signal.aborted) setSignOutError(true)
    } finally {
      if (signOutRequest.current === controller) {
        signOutRequest.current = undefined
        if (!controller.signal.aborted) setSignOutPending(false)
      }
    }
  }, [])
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const feedbackAfterSignIn = useRef(false)
  const [employee, setEmployee] = useState<EmployeeStatus>({ phase: 'checking' })
  const [loginVisible, setLoginVisible] = useState(false)
  const [authPending, setAuthPending] = useState(false)
  const [authError, setAuthError] = useState(false)
  const authorization = useRef<AbortController>(undefined)
  const sessionRevision = useRef(0)
  const signInRequested = useRef(false)
  const requireSignIn = useCallback(() => {
    if (signInRequested.current) return
    signInRequested.current = true
    setOpen(false)
    setFeedbackOpen(false)
    setLoginVisible(true)
  }, [])
  const cancelAuthorization = useCallback(() => {
    preserveAuthorizationFocus()
    authorization.current?.abort()
    authorization.current = undefined
    setAuthPending(false)
    setAuthError(false)
    feedbackAfterSignIn.current = false
  }, [preserveAuthorizationFocus])
  const finishAuthorization = useCallback(() => {
    signInRequested.current = false
    preserveAuthorizationFocus()
    setLoginVisible(false)
    setAuthError(false)
    if (feedbackAfterSignIn.current) {
      feedbackAfterSignIn.current = false
      setFeedbackOpen(true)
    }
  }, [preserveAuthorizationFocus])
  const signIn = useCallback(async (): Promise<void> => {
    if (authorization.current !== undefined || signOutRequest.current || signOutError) return
    const api = productApi()
    if (api === undefined) { setAuthError(true); return }
    const controller = new AbortController()
    authorization.current = controller
    setAuthPending(true)
    try {
      await invokeProduct(api, 'auth.ensureDingTalk', undefined, controller.signal, DINGTALK_AUTHORIZATION_TIMEOUT_MS + 10_000)
      controller.signal.throwIfAborted()
      const revision = sessionRevision.current
      const session = await api.getSession()
      controller.signal.throwIfAborted()
      if (revision !== sessionRevision.current) return
      if (!session.authenticated) throw new ProductInternalError('Employee authorization did not complete', 'PRODUCT_UNAUTHENTICATED')
      setEmployee({ phase: 'ready', session })
      finishAuthorization()
    } catch {
      if (authorization.current === controller && !controller.signal.aborted) setAuthError(true)
    } finally {
      if (authorization.current === controller) {
        authorization.current = undefined
        setAuthPending(false)
      }
    }
  }, [finishAuthorization, signOutError])
  useEffect(() => subscribeEmployeeSignIn((returnFocus) => {
    signInRequested.current = true
    authorizationReturn.current = returnFocus
    setOpen(false)
    setLoginVisible(true)
    void signIn()
  }), [subscribeEmployeeSignIn, signIn])
  useEffect(() => {
    const unsubscribe = observeEmployeeSession(productApi(), (session, _changed, initial) => {
      if (!initial) sessionRevision.current += 1
      setEmployee({ phase: 'ready', session })
      if (!session.authenticated) { setFeedbackOpen(false); requireSignIn() }
      else if (initial) signInRequested.current = false
      else finishAuthorization()
    }, () =>{  setEmployee({ phase: 'unavailable' }) })
    return () => {
      unsubscribe()
      authorization.current?.abort()
      authorization.current = undefined
    }
  }, [finishAuthorization, requireSignIn])
  const signedIn = employee.phase === 'ready' && employee.session.authenticated
  const labelEmployee = () => {
    if (employee.phase === 'checking') return t('loading')
    if (employee.phase !== 'ready') return t('employeeStatusUnavailable')
    if (!employee.session.authenticated) return t('employeeSignedOut')
    return employee.session.displayName?.trim() || t('employeeSignedIn')
  }
  const employeeLabel = labelEmployee()
  const closeMenu = useCallback(() => { setOpen(false) }, [])
  const selectAction = useCallback((id: string) => {
    if (employeeButton.current) focusWithoutRing(employeeButton.current)
    setOpen(false)
    if (id === 'signin') openEmployeeSignIn()
    if (id === 'signout') void signOut()
    if (id === 'settings') openSettings()
    if (id === 'feedback') {
      if (signedIn) setFeedbackOpen(true)
      else { feedbackAfterSignIn.current = true; openEmployeeSignIn() }
    }
  }, [openEmployeeSignIn, openSettings, signOut, signedIn])
  const closeLogin = useCallback(() => { cancelAuthorization(); setLoginVisible(false) }, [cancelAuthorization])
  const retryLogout = useCallback(() => { void signOut() }, [signOut])
  const startSignIn = useCallback(() => { void signIn() }, [signIn])
  const closeFeedback = useCallback(() => { setFeedbackOpen(false) }, [])
  return <div className={css.menuRoot}>
    {signOutError && !loginVisible && <FailureNotice className={css.catalogError} message={t('signOutFailed')}
      retryLabel={t('retry')} retryBusy={signOutPending} onRetry={retryLogout} />}
    <Menu open={open} side="top" portal autoFocus className={css.menuAnchor} listClassName={css.menuList}
      anchor={<button ref={employeeButton} type="button" className={css.menuTrigger} data-collapsed={!wide} title={employeeLabel}
        aria-label={employeeLabel} aria-haspopup="menu" aria-expanded={open}
        disabled={employee.phase === 'checking'} onClick={() => { setOpen(value => !value) }}>
        <IconUserOutlineMedium size={16} />
        {wide && <span className={css.menuLabel}>{employeeLabel}</span>}
      </button>}
      items={[
        ...signedIn ? [] : [{ id: 'signin', label: t('signIn'), icon: <IconUserOutlineMedium size={16} /> }],
        { id: 'settings', label: t('settings'), icon: <IconSettingsOutlineMedium size={16} />,
          ...(settingsShortcut === undefined ? {} : { shortcut: settingsShortcut }) },
        { id: 'feedback', label: t('feedbackTitle'), icon: <IconQuestionOutlineRegular size={16} /> },
        ...signedIn ? [{ id: 'signout', label: t('signOut'), icon: <IconUserOutlineMedium size={16} />, disabled: signOutPending }] : [],
      ]}
      onClose={closeMenu}
      onSelect={selectAction} />
    <Modal open={loginVisible} title={t('authTitle')} headless backdropBlur={false}
      className={EMPLOYEE_AUTH_CLASS_NAME}
      onClose={closeLogin}>
      <style>{EMPLOYEE_AUTH_CSS}</style>
      <main ref={(node) => { authorizationFocusArea.current = node?.closest<HTMLElement>('[role="dialog"]') ?? null }}>
        <div data-product-auth-mark={authPending ? 'pending' : 'idle'} aria-hidden="true" />
        <h1><ProductActionLabel pending={authPending} label={t('authTitle')} pendingLabel={t('authConnecting')} /></h1>
        <p>{signOutPending ? t('signingOut') : signOutError ? t('signOutFailed') : t('authBrowserHint')}</p>
        <div data-product-auth-actions>
          <Button variant="outline" onClick={closeLogin}>{t('cancel')}</Button>
          {signOutError || signOutPending ? <Button variant="primary" disabled={signOutPending}
            data-modal-autofocus onClick={retryLogout}>{signOutPending ? t('signingOut') : t('retry')}</Button>
            : <Button variant="primary" aria-disabled={authPending} aria-busy={authPending}
              data-modal-autofocus className={authPending ? 'product-control-pending' : undefined}
              onClick={startSignIn}>
              <ProductActionLabel pending={authPending} label={t('signIn')} pendingLabel={t('signingIn')} />
            </Button>}
        </div>
        <p role={authError ? 'alert' : undefined} aria-hidden={!authError} data-product-auth-error>{t('signInFailed')}</p>
      </main>
    </Modal>
    <DesktopFeedback open={feedbackOpen} onClose={closeFeedback} t={t} />
  </div>
}
