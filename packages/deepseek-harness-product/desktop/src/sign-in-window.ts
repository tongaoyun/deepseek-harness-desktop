/** DingTalk authorization inside a desktop window that has no access to product or workspace data. */
import { BrowserWindow, shell, type WebContents } from 'electron'
import { waitForProductOperation } from '@deepseek-harness/product'
import { ProductError, ProductInternalError } from '@deepseek-harness/product/errors'

/** Memory-only session: no product preload, and no DingTalk login kept after the application quits. */
export const SIGN_IN_PREFERENCES = {
  partition: 'deepseek-harness-sign-in', sandbox: true, contextIsolation: true, nodeIntegration: false,
} as const

/** The page offers the account signed in to the local DingTalk client through a loopback connection. */
const NETWORK_PERMISSIONS: ReadonlySet<string> = new Set(['local-network', 'local-network-access', 'loopback-network'])

/** The employee declined authorization, closed the window, or the server rejected the account. */
export class SignInDeclinedError extends ProductInternalError {
  constructor() {
    super('DingTalk sign-in did not complete', 'PRODUCT_CANCELLED')
    this.name = 'SignInDeclinedError'
  }
}

/** Longest wait for the server to confirm one callback. */
const CONFIRM_TIMEOUT_MS = 30_000

/** Outcome of one authorization page. */
export interface SignInEvents {
  /** DingTalk returned; the login is being confirmed and the page is no longer needed. */
  readonly returned: () => void
  /** The page ended without a login. */
  readonly declined: () => void
}

/** Limit navigation to DingTalk, and confirm the server callback in the background instead of showing its page. */
function guard(contents: WebContents, authorizationUrl: string, events: SignInEvents, signal: AbortSignal): () => void {
  const rawCallback = new URL(authorizationUrl).searchParams.get('redirect_uri')
  let callbackKey: string | undefined
  if (rawCallback !== null) {
    try {
      const parsed = new URL(rawCallback)
      callbackKey = parsed.origin + parsed.pathname
    } catch {
      callbackKey = undefined
    }
  }
  let active = true
  let confirming = false
  const confirm = async (url: URL): Promise<void> => {
    const confirmSignal = AbortSignal.any([signal, AbortSignal.timeout(CONFIRM_TIMEOUT_MS)])
    const accepted = await contents.session.fetch(url.href, { redirect: 'error', signal: confirmSignal })
      .then(response => response.ok, () => false)
    if (active && (!accepted || url.searchParams.has('error'))) events.declined()
  }
  const restrict = (event: { readonly url: string; readonly isMainFrame: boolean; preventDefault(): void }): void => {
    if (!event.isMainFrame) return
    let url: URL
    try { url = new URL(event.url) } catch { event.preventDefault(); return }
    if (url.protocol === 'https:' && /(?:^|\.)dingtalk\.com$/u.test(url.hostname)) return
    event.preventDefault()
    // An authorization code works once, so a repeated return must not be sent again.
    if (confirming || callbackKey === undefined || url.origin + url.pathname !== callbackKey) return
    confirming = true
    events.returned()
    void confirm(url)
  }
  const onCrash = (): void => { if (active) events.declined() }
  contents.on('will-navigate', restrict)
  contents.on('will-redirect', restrict)
  contents.on('render-process-gone', onCrash)
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url).catch(() => { /* The sign-in page stays usable. */ })
    return { action: 'deny' }
  })
  contents.session.setPermissionRequestHandler((_contents, permission, reply, details) => {
    let allowedOrigin = true
    if (details?.requestingUrl) {
      try {
        const reqUrl = new URL(details.requestingUrl)
        allowedOrigin = reqUrl.protocol === 'https:' && /(?:^|\.)dingtalk\.com$/u.test(reqUrl.hostname)
      } catch { allowedOrigin = false }
    }
    reply(allowedOrigin && NETWORK_PERMISSIONS.has(permission))
  })
  return () => {
    active = false
    contents.off('will-navigate', restrict)
    contents.off('will-redirect', restrict)
    contents.off('render-process-gone', onCrash)
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.session.setPermissionRequestHandler(null)
  }
}

function createSignInWindow(parent: BrowserWindow | undefined): BrowserWindow {
  return new BrowserWindow({
    width: 760, height: 680, title: '钉钉登录', autoHideMenuBar: true, webPreferences: SIGN_IN_PREFERENCES,
    ...parent === undefined ? {} : { parent },
  })
}

/**
 * Show one authorization page.
 * @param target Startup window to reuse, or the workspace window that owns a temporary sign-in window.
 * @param authorizationUrl DingTalk address issued by the product server.
 * @param events Outcome callbacks; a temporary window is hidden as soon as DingTalk returns.
 * @param signal Lifetime of the authorization attempt.
 * @returns Releases the page; a temporary window is closed.
 * @throws {ProductError} when the page cannot be loaded.
 */
export async function openSignIn(target: { readonly startup: BrowserWindow } | { readonly parent: BrowserWindow | undefined },
  authorizationUrl: string, events: SignInEvents, signal: AbortSignal): Promise<(() => void) & { focus?: () => void }> {
  signal.throwIfAborted()
  const window = 'startup' in target ? target.startup : createSignInWindow(target.parent)
  const contents = window.webContents
  const page = { returned: false }
  const unguard = guard(contents, authorizationUrl, {
    returned: () => {
      page.returned = true
      if (!('startup' in target)) window.hide()
      events.returned()
    },
    declined: events.declined,
  }, signal)
  // Closing the startup window quits the application, so only a temporary window counts as declining.
  if (!('startup' in target)) window.once('closed', events.declined)
  const release = Object.assign((): void => {
    window.off('closed', events.declined)
    if (window.isDestroyed()) return
    unguard()
    if (!('startup' in target)) window.destroy()
  }, {
    focus: (): void => {
      if (window.isDestroyed() || page.returned) return
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
    },
  })
  try {
    await waitForProductOperation(() => contents.session.clearStorageData(), signal)
    signal.throwIfAborted()
    await waitForProductOperation(() => window.loadURL(authorizationUrl), signal)
  } catch (error) {
    // DingTalk may return before the page finishes loading, which cancels the first navigation.
    if (!signal.aborted && (page.returned || (error as { code?: unknown }).code === 'ERR_ABORTED')) return release
    release()
    signal.throwIfAborted()
    throw new ProductError('PRODUCT_NETWORK_UNAVAILABLE', '无法打开钉钉登录页，请检查网络后重试。', true, [], { cause: error })
  }
  return release
}
