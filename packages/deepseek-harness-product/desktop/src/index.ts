/** Product desktop entry: signs the employee in and supplies product services before the official shell starts. */
import { app, BrowserWindow, ipcMain, Menu, MenuItem, session, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { fileURLToPath } from 'node:url'
import { ProductInternalError, productFailure } from '@deepseek-harness/product/errors'
import { HostLink } from './host-link.ts'
import { createExtension } from './product-extension.ts'
import { PRODUCT_IPC, isApplicationUrl } from './renderer-ipc.ts'

/** Accept only the official application document's top frame. */
function assertApplication(event: IpcMainEvent | IpcMainInvokeEvent): void {
  const frame = event.senderFrame
  if (frame === null || frame.parent !== null || !isApplicationUrl(frame.url)) throw new ProductInternalError('Product operation refused', 'PRODUCT_PERMISSION_DENIED')
}

/**
 * Prepare the employee, company content and Host launch environment. The official shell starts after this resolves;
 * it never resolves when the employee leaves during sign-in, because the application is then quitting.
 * @param profile - Desktop profile directory and dsh installation anchor.
 */
export async function start(profile: { readonly directory: string; readonly installAnchor: string }): Promise<void> {
  let quitting = false
  let signIn: BrowserWindow | undefined
  let preparing = true
  const applicationWindows = (): BrowserWindow[] =>
    BrowserWindow.getAllWindows().filter(window => !window.isDestroyed() && isApplicationUrl(window.webContents.getURL()))
  const signInWindow = (): BrowserWindow => {
    if (signIn !== undefined && !signIn.isDestroyed()) return signIn
    signIn = new BrowserWindow({ width: 1120, height: 760, show: false, title: 'DeepSeek Harness',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
    signIn.once('closed', () => {
      signIn = undefined
      if (preparing) app.quit()
    })
    return signIn
  }
  const host = new HostLink((method, payload, signal) => extension.invokeRuntime(method, payload, signal))
  const extension = createExtension({
    getWindow: () => preparing ? signInWindow() : applicationWindows()[0],
    isQuitting: () => quitting,
    requestHost: (method, payload, signal, timeoutMs) => host.request(method, payload, signal, timeoutMs),
  })

  const requests = new Map<string, AbortController>()
  ipcMain.handle(PRODUCT_IPC.invoke, async (event, method: unknown, payload: unknown, requestId: unknown) => {
    assertApplication(event)
    if (typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 128 || requests.has(requestId)) {
      throw new ProductInternalError('Invalid product request identity', 'PRODUCT_INVALID_REQUEST')
    }
    const controller = new AbortController()
    requests.set(requestId, controller)
    try { return { ok: true, result: await extension.invoke(method, payload, controller.signal) } }
    catch (error) { return { ok: false, failure: productFailure(error) } }
    finally { requests.delete(requestId) }
  })
  ipcMain.on(PRODUCT_IPC.cancel, (event, requestId: unknown) => {
    assertApplication(event)
    if (typeof requestId === 'string') requests.get(requestId)?.abort(new ProductInternalError('Product request cancelled', 'PRODUCT_CANCELLED'))
  })
  session.defaultSession.registerPreloadScript({ type: 'frame', filePath: fileURLToPath(new URL('./preload.cjs', import.meta.url)) })
  extension.subscribe((event) => {
    for (const window of applicationWindows()) window.webContents.send(PRODUCT_IPC.event, event)
  })
  app.on('browser-window-focus', () => { extension.focus() })

  const { updateMenu } = extension
  if (updateMenu !== undefined) {
    const install = Menu.setApplicationMenu.bind(Menu)
    Menu.setApplicationMenu = (menu) => {
      menu?.items[0]?.submenu?.insert(1, new MenuItem(updateMenu))
      install(menu)
    }
  }

  let closed = false
  app.on('will-quit', (event) => {
    quitting = true
    if (closed) return
    event.preventDefault()
    for (const controller of requests.values()) controller.abort(new ProductInternalError('Desktop is shutting down', 'PRODUCT_CLOSED'))
    void Promise.allSettled([extension.close(), host.close()]).then((results) => {
      for (const result of results) if (result.status === 'rejected') console.error('Product desktop cleanup failed', result.reason)
      closed = true
      // Electron ignores a quit requested before the prevented will-quit event returns.
      setImmediate(() => { app.quit() })
    })
  })

  const channel = await host.listen()
  const environment = await extension.prepareHost(profile)
  if (environment === undefined) return new Promise<never>(() => { /* The application is quitting. */ })
  for (const [name, value] of Object.entries({ ...environment, ...channel })) {
    if (value === undefined) Reflect.deleteProperty(process.env, name)
    else process.env[name] = value
  }
  preparing = false
  // Keep one window open until the official shell creates its own.
  app.once('browser-window-created', () => { signIn?.destroy() })
}
