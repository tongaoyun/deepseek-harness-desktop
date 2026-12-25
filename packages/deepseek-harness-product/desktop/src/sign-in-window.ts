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

/** Limit navigation to DingTalk and the server callback, and report a callback that did not sign in. */
function guard(contents: WebContents, authorizationUrl: string, declined: () => void): () => void {
  const callback = new URL(authorizationUrl).searchParams.get('redirect_uri')
  const isCallback = (url: URL): boolean => callback !== null && url.origin + url.pathname === callback
  const restrict = (event: { readonly url: string; readonly isMainFrame: boolean; preventDefault(): void }): void => {
    const url = new URL(event.url)
    if (event.isMainFrame && !isCallback(url)
      && !(url.protocol === 'https:' && /(?:^|\.)dingtalk\.com$/u.test(url.hostname))) event.preventDefault()
  }
  const navigated = (_event: unknown, address: string, status: number): void => {
    const url = new URL(address)
    if (isCallback(url) && (status >= 400 || url.searchParams.has('error'))) declined()
  }
  contents.on('will-navigate', restrict)
  contents.on('will-redirect', restrict)
  contents.on('did-navigate', navigated)
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url).catch(() => { /* The sign-in page stays usable. */ })
    return { action: 'deny' }
  })
  contents.session.setPermissionRequestHandler((_contents, permission, reply) => { reply(NETWORK_PERMISSIONS.has(permission)) })
  return () => {
    contents.off('will-navigate', restrict)
    contents.off('will-redirect', restrict)
    contents.off('did-navigate', navigated)
  }
}

/**
 * Show one authorization page.
 * @param target Startup window to reuse, or the workspace window that owns a temporary sign-in window.
 * @param authorizationUrl DingTalk address issued by the product server.
 * @param declined Called when the page ends without a login.
 * @param signal Lifetime of the authorization attempt.
 * @returns Releases the page; a temporary window is closed.
 * @throws {ProductError} when the page cannot be loaded.
 */
export async function openSignIn(target: { readonly startup: BrowserWindow } | { readonly parent: BrowserWindow | undefined },
  authorizationUrl: string, declined: () => void, signal: AbortSignal): Promise<() => void> {
  signal.throwIfAborted()
  const window = 'startup' in target ? target.startup : new BrowserWindow({
    width: 760, height: 680, title: '钉钉登录', autoHideMenuBar: true, webPreferences: SIGN_IN_PREFERENCES,
    ...target.parent === undefined ? {} : { parent: target.parent },
  })
  const contents = window.webContents
  const unguard = guard(contents, authorizationUrl, declined)
  // Closing the startup window quits the application, so only a temporary window counts as declining.
  if (!('startup' in target)) window.once('closed', declined)
  const release = (): void => {
    window.off('closed', declined)
    if (window.isDestroyed()) return
    unguard()
    if (!('startup' in target)) window.destroy()
  }
  try {
    await waitForProductOperation(() => window.loadURL(authorizationUrl), signal)
  } catch (error) {
    // Signing in before the page finishes loading replaces the first navigation.
    if (!signal.aborted && (error as { code?: unknown }).code === 'ERR_ABORTED') return release
    release()
    signal.throwIfAborted()
    throw new ProductError('PRODUCT_NETWORK_UNAVAILABLE', '无法打开钉钉登录页，请检查网络后重试。', true)
  }
  return release
}
