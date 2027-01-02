/** Product desktop authentication, resource lifecycle, and credential-owning dispatch. */
import { readFileSync, rmSync } from 'node:fs'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { join } from 'node:path'
import { app, dialog, safeStorage, screen, session as electronSession, shell } from 'electron'
import { openSignIn, SIGN_IN_PREFERENCES, SignInDeclinedError } from './sign-in-window.ts'
import { createUpdates, supportsEnterpriseUpdates } from './updates.ts'
import type { DesktopExtension, DesktopExtensionContext } from './extension.ts'
import { DeepSeekHarnessProductBridge, ModelAccessUnavailableError, type ProductBridgeOptions, type ProductRuntimeBootstrap } from '@deepseek-harness/product/bridge'
import { DeepSeekHarnessApiError, waitForProductOperation } from '@deepseek-harness/product'
import { ProductInternalError, ProductError } from '@deepseek-harness/product/errors'
import { EMPLOYEE_AUTH_CLASS_NAME, EMPLOYEE_AUTH_CSS } from '@deepseek-harness/product/auth-screen'
import { ensureDingTalkSession, DingTalkAuthorizationInvalidError, DingTalkAuthorizationTimeoutError } from '@deepseek-harness/product/dingtalk-auth'
import { COMPANY_MODEL_KEY, COMPANY_MODELS, DINGTALK_AUTHORIZATION_TIMEOUT_MS, isProductRuntimeMethod, type ProductSession } from '@deepseek-harness/product/protocol'
import { getOrCreateAnonymousUserId } from '@deepseek-ai/dsh-anonymous-user-id'
import { resolveDeepSeekHarnessProductConfig } from './deepseek-harness-product-config.ts'
import { DesktopSupport } from './desktop-support.ts'
import { CompanyContentSync, waitForCompanyContent } from './company-content-sync.ts'
import { z } from 'zod'
import type { ConnectorCatalogue } from '@deepseek-harness/product/connectors'
import { prepareNativeCapabilities } from './native-capabilities.ts'
import { LibraryUploads } from './library-upload.ts'
import { LibraryFiles } from './library-files.ts'
import { ConnectorProxy } from './connector-proxy.ts'
function startupPage(title: string, hint: string): string {
  const html = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="color-scheme" content="light dark">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>DeepSeek Harness</title><style>body{margin:0}${EMPLOYEE_AUTH_CSS}</style></head>
<body><div class="${EMPLOYEE_AUTH_CLASS_NAME}"><main><div data-product-auth-mark="pending" aria-hidden="true"></div>
<h1>${title}</h1><p>${hint}</p></main></div></body></html>`
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
}

const StoredDeepSeekHarnessSessionSchema = z.object({
  version: z.literal(2),
  serverUrl: z.url(),
  session: z.object({
    authenticated: z.literal(true), employeeId: z.string().min(1).max(256),
    displayName: z.string().max(256).optional(),
    expiresAt: z.string().regex(/^\d+$/), loginExpiresAt: z.string().regex(/^\d+$/),
  }).strict(),
  encryptedCredentials: z.string().min(1),
}).strict()
const StoredCredentialsSchema = z.object({ token: z.string().min(1).max(128), refreshToken: z.string().min(1).max(128) }).strict()

/** Restore main-owned credentials only for their issuing server. */
function readStoredDeepSeekHarnessSession(serverUrl: string): { session: ProductSession; token: string; refreshToken: string } | undefined {
  if (!safeStorage.isEncryptionAvailable()) return undefined
  try {
    const raw = StoredDeepSeekHarnessSessionSchema.parse(
      JSON.parse(readFileSync(join(app.getPath('userData'), 'deepseek-harness-session.json'), 'utf8')))
    if (raw.serverUrl !== serverUrl) return undefined
    const credentials = StoredCredentialsSchema.parse(JSON.parse(
      safeStorage.decryptString(Buffer.from(raw.encryptedCredentials, 'base64'))))
    return { session: { authenticated: true, employeeId: raw.session.employeeId, expiresAt: raw.session.expiresAt,
      loginExpiresAt: raw.session.loginExpiresAt,
      ...raw.session.displayName === undefined ? {} : { displayName: raw.session.displayName } }, ...credentials }
  } catch {
    return undefined
  }
}

/** Atomically replace OS-encrypted credentials; a failed write preserves the last complete login. */
async function persistDeepSeekHarnessSession(serverUrl: string, session: ProductSession, token: string | undefined,
  refreshToken: string | undefined): Promise<void> {
  const path = join(app.getPath('userData'), 'deepseek-harness-session.json')
  if (!session.authenticated || !token || !refreshToken) { rmSync(path, { force: true }); return }
  if (!safeStorage.isEncryptionAvailable()) throw new ProductInternalError('Operating-system credential encryption is unavailable', 'PRODUCT_UNAVAILABLE')
  const encryptedCredentials = safeStorage.encryptString(JSON.stringify({ token, refreshToken })).toString('base64')
  const stored = StoredDeepSeekHarnessSessionSchema.parse({ version: 2, serverUrl, session, encryptedCredentials })
  await writeFileAtomic(path, JSON.stringify(stored), { mode: 0o600, dirMode: 0o700 })
}

/** Create credential-owning desktop services.
 * @param context Trusted shell access to its primary window and Host transport.
 * @returns Product extension; close joins owned work and releases all resources before reporting cleanup failures.
 */
export function createExtension(context: DesktopExtensionContext): DesktopExtension {
  const lifecycle = new AbortController()
  const operations = new Set<Promise<unknown>>()
  const config = resolveDeepSeekHarnessProductConfig({
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
  })
  const storedDeepSeekHarnessSession = readStoredDeepSeekHarnessSession(config.serverUrl)
  const sessionToken = storedDeepSeekHarnessSession?.token
  const libraryFilePolicy = config.libraryFiles
  const libraryFiles = new LibraryFiles({
    directory: join(app.getPath('userData'), 'library-files'),
    policy: libraryFilePolicy,
    getEmployeeId: () => productBridge.getSession().employeeId,
    renderOffice: (payload, signal) => context.requestHost('library.files.renderOffice',
      { ...payload, fileRequestTimeoutMs: libraryFilePolicy.fileRequestTimeoutMs }, signal,
      libraryFilePolicy.fileRequestTimeoutMs),
    saveDialog: async (filename) => {
      const window = context.getWindow()
      const options = { defaultPath: filename }
      const result = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options)
      return result.canceled ? undefined : result.filePath
    },
    directoryDialog: async () => {
      const window = context.getWindow()
      const options: import('electron').OpenDialogOptions = { properties: ['openDirectory', 'createDirectory'] }
      const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options)
      return result.canceled ? undefined : result.filePaths[0]
    },
  })
  let libraryFileEmployeeId = storedDeepSeekHarnessSession?.session.employeeId
  let employeeLifecycle = new AbortController()
  let hostEmployeeId: string | undefined
  const updates = createUpdates(() => closed || context.isQuitting(), lifecycle.signal)
  let companyContent: { readonly sync: CompanyContentSync; readonly ready: Promise<void> } | undefined
  let companyContentCleanup = Promise.resolve()
  const closeCompanyContent = (): Promise<void> => {
    const previous = companyContent
    companyContent = undefined
    if (!previous) return Promise.resolve()
    const closing = previous.sync.close()
    companyContentCleanup = Promise.all([companyContentCleanup, closing]).then(() => undefined)
    void companyContentCleanup.catch(() => { /* The closing caller reports failure; future initialization remains blocked. */ })
    return closing
  }
  const libraryUploads = new LibraryUploads(() => productBridge.getSession().employeeId, async (signal, mode) => {
    const window = context.getWindow()
    const options: import('electron').OpenDialogOptions = { properties: mode === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections'] }
    const selected = await waitForProductOperation(() => window
      ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options), signal)
    return selected.canceled ? undefined : selected.filePaths
  }, libraryFilePolicy.uploadMaxBytes, libraryFilePolicy.transferLifetimeMs, (payload, signal) => context.requestHost('library.files.archive.read', payload, signal, libraryFilePolicy.fileRequestTimeoutMs))
  const supportPolicy = config.support
  const support = new DesktopSupport({ policy: supportPolicy,
    installationId: getOrCreateAnonymousUserId(),
    metadata: () => ({ desktopVersion: app.getVersion(), platform: process.platform, architecture: process.arch,
      displayScalePercents: screen.getAllDisplays().map(display => Math.round(display.scaleFactor * 100)),
      encryptedStorage: safeStorage.isEncryptionAvailable() }),
  })
  let sessionWrite: Promise<void> = Promise.resolve()
  let logoutState: 'ready' | 'pending' | 'failed' = 'ready'
  const productBridgeOptions: ProductBridgeOptions = {
    support: (method, input, api, session, signal) => support.invoke(method, input, api, session, signal),
    libraryFiles: (method, input, api, session, signal) => {
      const lifetime = signal ?? lifecycle.signal
      if (method.startsWith('library.files.upload') || method === 'library.files.archive.select') {
        const employee = session.employeeId
        if (employee === undefined) throw new ProductInternalError('Authenticated employee required', 'PRODUCT_UNAUTHENTICATED')
        return libraryUploads.invoke(method, input, api, employee, lifetime)
      }
      return libraryFiles.invoke(method, input, api, session, lifetime)
    },
    persistSession: (session, token, refreshToken) => {
      const employeeId = session.authenticated ? session.employeeId : undefined
      const pending: Promise<void>[] = []
      if (employeeId !== libraryFileEmployeeId) {
        pending.push(closeCompanyContent())
        libraryFileEmployeeId = employeeId
        employeeLifecycle.abort(new ProductInternalError('Employee identity changed', 'PRODUCT_STALE_SESSION'))
        employeeLifecycle = new AbortController()
        libraryUploads.resetIdentity()
        pending.push(libraryFiles.resetIdentity())
      }
      const write = sessionWrite.catch(() => {}).then(() => persistDeepSeekHarnessSession(config.serverUrl, session, token, refreshToken))
      sessionWrite = write
      pending.push(write)
      const operation = Promise.allSettled(pending).then((results) => {
        const errors: unknown[] = []
        for (const result of results) if (result.status === 'rejected') errors.push(result.reason)
        if (errors.length > 0) throw /* plain-error: AggregateError keeps every failure of one cleanup. */ new AggregateError(errors, 'Employee session persistence or resource cleanup failed')
      })
      lastPersistOperation = operation
      operations.add(operation)
      void operation.finally(() => operations.delete(operation)).catch(() => undefined)
      return operation
    },
    serverUrl: config.serverUrl,
    sessionToken,
    refreshToken: storedDeepSeekHarnessSession?.refreshToken,
    initialSession: storedDeepSeekHarnessSession?.session,
  }
  const productBridge = new DeepSeekHarnessProductBridge(productBridgeOptions)
  const connectorProxy = new ConnectorProxy((connector, init, signal) => {
    if (hostEmployeeId === undefined || productBridge.getSession().employeeId !== hostEmployeeId) {
      return Promise.reject(new ProductError('PRODUCT_HOST_IDENTITY_CHANGED', '员工身份已变化，请重启桌面端后继续。', false))
    }
    return productBridge.forwardConnector(connector, init, signal)
  })
  type AuthAttempt = {
    readonly controller: AbortController
    readonly owners: Set<symbol>
    focus?: (() => void) | undefined
    promise: Promise<void>
  }
  let lastPersistOperation: Promise<void> = Promise.resolve()
  let deepseekHarnessAuthAttempt: AuthAttempt | undefined
  const authenticationOperations = new Set<Promise<void>>()
  const showStartupPage = async (title: string, hint: string, signal: AbortSignal): Promise<import('electron').BrowserWindow | undefined> => {
    const window = context.getWindow()
    if (window === undefined || window.isDestroyed()) return undefined
    await window.loadURL(startupPage(title, hint))
    signal.throwIfAborted()
    if (window.isDestroyed() || context.getWindow() !== window) return undefined
    if (window.isMinimized()) window.restore()
    window.show()
    window.focus()
    return window
  }
  const ensureDeepSeekHarnessAuth = async (startup = true, signal?: AbortSignal): Promise<void> => {
    const caller = AbortSignal.any([lifecycle.signal, ...signal ? [signal] : []])
    caller.throwIfAborted()
    if (deepseekHarnessAuthAttempt === undefined) {
      const controller = new AbortController()
      const lifetime = AbortSignal.any([controller.signal, lifecycle.signal])
      const attempt: AuthAttempt = {
        controller, owners: new Set<symbol>(), promise: Promise.resolve(),
      }
      deepseekHarnessAuthAttempt = attempt
      let releaseSignIn: ((() => void) & { focus?: () => void }) | undefined
      let released = false
      const serverOrigin = new URL(config.serverUrl).origin
      attempt.promise = ensureDingTalkSession(productBridge, async (url, authorization) => {
        const callback = new URL(url).searchParams.get('redirect_uri')
        if (callback !== null && new URL(callback).origin !== serverOrigin) {
          throw new ProductError('INVALID_SERVER_RESPONSE', 'Invalid DingTalk callback origin', false)
        }
        const window = startup ? await showStartupPage('正在连接钉钉', '正在打开登录页', authorization) : undefined
        const handle = await openSignIn(window ? { startup: window } : { parent: context.getWindow() }, url,
          {
            returned: () => {
              if (window) void showStartupPage('正在登录', '正在进入工作区', authorization).catch(() => { /* The login continues without this page. */ })
            },
            declined: () => { controller.abort(new SignInDeclinedError()) },
          }, authorization)
        if (released || lifetime.aborted) {
          handle()
          return
        }
        releaseSignIn = handle
        attempt.focus = handle.focus
      }, { timeoutMs: DINGTALK_AUTHORIZATION_TIMEOUT_MS, signal: lifetime })
        .then(() => undefined)
        .finally(() => {
          released = true
          releaseSignIn?.()
          if (deepseekHarnessAuthAttempt === attempt) deepseekHarnessAuthAttempt = undefined
          authenticationOperations.delete(attempt.promise)
        })
      authenticationOperations.add(attempt.promise)
    } else {
      deepseekHarnessAuthAttempt.focus?.()
    }
    const attempt = deepseekHarnessAuthAttempt
    const owner = Symbol()
    attempt.owners.add(owner)
    try {
      await waitForProductOperation(() => attempt.promise, caller)
    } finally {
      attempt.owners.delete(owner)
      if (attempt.owners.size === 0 && deepseekHarnessAuthAttempt === attempt) {
        deepseekHarnessAuthAttempt = undefined
        attempt.controller.abort(new ProductInternalError('DingTalk sign-in is no longer requested', 'PRODUCT_CANCELLED'))
      }
    }
  }
  const prepareDeepSeekHarnessBootstrap = async (): Promise<{
    bootstrap: ProductRuntimeBootstrap
    employeeId: string
    signal: AbortSignal
  } | undefined> => {
    let operation = '钉钉登录'
    const stopped = (): boolean => context.isQuitting() || lifecycle.signal.aborted
    while (!stopped()) {
      try {
        operation = '钉钉登录'
        await ensureDeepSeekHarnessAuth()
        const employeeId = productBridge.getSession().employeeId
        if (!employeeId) throw new ProductInternalError('Authenticated employee is required', 'PRODUCT_UNAUTHENTICATED')
        const signal = employeeLifecycle.signal
        operation = '加载工作区配置'
        const bootstrap = await productBridge.loadRuntimeBootstrap()
        signal.throwIfAborted()
        return { bootstrap, employeeId, signal }
      } catch (error) {
        if (stopped()) return undefined
        const invalid = error instanceof DingTalkAuthorizationInvalidError
        const expired = error instanceof DingTalkAuthorizationTimeoutError
        const declined = error instanceof SignInDeclinedError
        const unauthorized = error instanceof DeepSeekHarnessApiError
          && error.status === 401 && error.code === 'EMPLOYEE_UNAUTHORIZED'
        if (unauthorized) continue
        const unavailable = error instanceof ProductError && (error.code === 'PRODUCT_NETWORK_UNAVAILABLE'
          || error instanceof DeepSeekHarnessApiError && (error.status >= 500 || error.status === 429))
        const unassigned = error instanceof ModelAccessUnavailableError
        if (!invalid && !expired && !declined && !unavailable && !unassigned) throw error
        const explain = () => {
          if (unassigned) return { message: error.message, detail: '请联系管理员确认账号权限并绑定个人密钥。配置生效后点击“重试”。' }
          if (invalid) return { message: '钉钉授权已失效', detail: '请点击“重试”重新发起授权。' }
          if (expired) return { message: '钉钉登录已超时', detail: '请重试并完成钉钉授权。' }
          if (declined) return { message: '钉钉登录未完成', detail: '请重试。如果授权后仍无法登录，请联系管理员确认账号已加入公司组织。' }
          return { message: `${operation}失败，暂时无法连接服务`, detail: '请检查网络连接后重试。工作区尚未启动，已有任务和登录数据已保留。' }
        }
        const options = {
          type: 'warning' as const, title: '暂时无法进入工作区',
          ...explain(),
          buttons: ['重试', '退出'], defaultId: 0, cancelId: 1,
        }
        const window = context.getWindow()
        if (window && !window.isDestroyed()) {
          if (window.isMinimized()) window.restore()
          window.show()
          window.focus()
        }
        const result = await waitForProductOperation(() => window && !window.isDestroyed()
          ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options), lifecycle.signal).catch((error: unknown) => {
          if (!lifecycle.signal.aborted) throw error
          return { response: 1 }
        })
        if (stopped()) return undefined
        if (result.response !== 0) { app.quit(); return undefined }
      }
    }
    return undefined
  }

  let closed = false
  let closePromise: Promise<void> | undefined
  let preparePromise: Promise<NodeJS.ProcessEnv | undefined> | undefined
  let supportTimer: ReturnType<typeof setInterval> | undefined
  const track = <T>(signal: AbortSignal | undefined, operation: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const combined = AbortSignal.any([lifecycle.signal, ...signal === undefined ? [] : [signal]])
    const pending = Promise.resolve().then(() => { combined.throwIfAborted(); return operation(combined) })
    operations.add(pending)
    void pending.finally(() => operations.delete(pending)).catch(() => undefined)
    return pending
  }
  const ensureCompanyContent = async (employeeId: string, signal: AbortSignal): Promise<CompanyContentSync> => {
    signal.throwIfAborted()
    if (companyContent === undefined) {
      const identity = employeeLifecycle.signal
      const assertIdentity = (): void => {
        identity.throwIfAborted()
        const session = productBridge.getSession()
        if (!session.authenticated || session.employeeId !== employeeId) {
          throw new ProductError('PRODUCT_HOST_IDENTITY_CHANGED', '员工身份已变化，请重启桌面端后继续。', false)
        }
      }
      const sync = new CompanyContentSync({ root: join(app.getPath('userData'), 'company-content-v2'), employeeId,
        refreshIntervalMs: config.companyContentRefreshIntervalMs,
        loadResource: async (ref, signal) => {
          assertIdentity()
          const value = await productBridge.loadCompanyResource(ref, signal)
          assertIdentity()
          return value
        },
        load: async (signal) => {
          assertIdentity()
          const value = await productBridge.loadCompanyContent(signal)
          assertIdentity()
          return value
        } })
      const cleanup = companyContentCleanup
      const ready = track(identity, async (signal) => {
        try {
          await waitForCompanyContent(cleanup, signal)
          assertIdentity()
          await sync.prepare()
          signal.throwIfAborted()
        } catch (error) {
          if (companyContent?.sync === sync) {
            try { await closeCompanyContent() }
            catch (cleanupError) { throw /* plain-error: AggregateError keeps every failure of one cleanup. */ new AggregateError([error, cleanupError], 'Company content preparation and cleanup failed') }
          }
          throw error
        }
      })
      companyContent = { sync, ready }
    }
    const owner = companyContent
    await waitForCompanyContent(owner.ready, signal)
    signal.throwIfAborted()
    return owner.sync
  }
  const reportDevice = (): void => {
    if (!productBridge.getSession().authenticated) return
    void track(undefined, signal => productBridge.invoke('support.device.report', {}, signal)).catch(() => {
      // DesktopSupport logs the failure; reporting must not block conversations.
    })
  }
  return {
    ...supportsEnterpriseUpdates() ? {
      checkUpdates: () => { void updates.manual() },
    } : {},
    prepareHost(profile): Promise<NodeJS.ProcessEnv | undefined> {
      if (preparePromise !== undefined) return preparePromise
      const operation = track(undefined, async (signal) => {
        await libraryFiles.prepare()
        signal.throwIfAborted()
        const prepared = await prepareDeepSeekHarnessBootstrap()
        if (closed || prepared === undefined) return undefined
        const { bootstrap, employeeId } = prepared
        const identitySignal = AbortSignal.any([signal, prepared.signal])
        identitySignal.throwIfAborted()
        if (hostEmployeeId !== undefined && hostEmployeeId !== employeeId) {
          throw new ProductError('PRODUCT_HOST_IDENTITY_CHANGED', '员工身份已变化，请重启桌面端后继续。', false)
        }
        const sync = await ensureCompanyContent(employeeId, identitySignal)
        const roots = sync.read()
        identitySignal.throwIfAborted()
        await prepareNativeCapabilities(profile, { signal: identitySignal })
        identitySignal.throwIfAborted()
        reportDevice()
        if (supportTimer === undefined) {
          supportTimer = setInterval(reportDevice, supportPolicy.heartbeatIntervalMs)
          supportTimer.unref()
        }
        hostEmployeeId = employeeId
        updates.offer()
        return {
          DSH_COMPANY_EXPERTS_ROOT: roots.expertsRoot,
          DEEPSEEK_HARNESS_SESSION_TOKEN: undefined,
          [COMPANY_MODEL_KEY]: bootstrap.modelApiKey,
          [COMPANY_MODELS]: JSON.stringify({ baseURL: bootstrap.modelBaseURL, models: bootstrap.models }),
        }
      })
      const prepared = operation.catch((error: unknown) => {
        if (lifecycle.signal.aborted || closed) return undefined
        throw error
      })
      preparePromise = prepared
      void prepared.finally(() => { if (preparePromise === prepared) preparePromise = undefined }).catch(() => undefined)
      return prepared
    },
    async invoke(method: unknown, payload?: unknown, signal?: AbortSignal): Promise<unknown> {
      return track(signal, async (signal) => {
        if (closed) throw new ProductInternalError('Product extension is closed', 'PRODUCT_CLOSED')
        if (logoutState !== 'ready' && (method === 'auth.ensureDingTalk' || method === 'auth.beginDingTalk'
          || method === 'auth.signOut' && logoutState === 'pending')) {
          throw new ProductInternalError('请先完成退出登录。', 'PRODUCT_UNAVAILABLE')
        }
        if (method === 'auth.ensureDingTalk') {
          await ensureDeepSeekHarnessAuth(false, signal)
          return productBridge.getSession()
        }
        if (method === 'auth.signOut' && deepseekHarnessAuthAttempt) {
          signal.throwIfAborted()
          const attempt = deepseekHarnessAuthAttempt
          deepseekHarnessAuthAttempt = undefined
          attempt.controller.abort(new ProductInternalError('DingTalk sign-in cancelled by sign-out', 'PRODUCT_CANCELLED'))
        }
        if (method === 'auth.signOut') {
          signal.throwIfAborted()
          logoutState = 'pending'
          connectorProxy.clear()
          void context.requestHost('auth.clearCredentials').catch(() => undefined)
          void context.requestHost('connectors.refresh').catch(() => undefined)
          const logout = productBridge.invoke(method, payload, signal)
          const [result, cleanup, cookies] = await Promise.allSettled([logout, lastPersistOperation,
            Promise.resolve().then(() => electronSession.fromPartition(SIGN_IN_PREFERENCES.partition).clearStorageData())])
          logoutState = 'failed'
          if (result.status === 'rejected') throw result.reason
          if (cleanup.status === 'rejected' || cookies.status === 'rejected') {
            throw new ProductInternalError('本地登录信息清理失败，请重试退出登录。', 'PRODUCT_UNAVAILABLE')
          }
          logoutState = 'ready'
          return result.value
        }
        const result = await productBridge.invoke(method, payload, signal)
        if (method === 'connectors.authorize') {
          await waitForProductOperation(() => shell.openExternal(z.url().parse(result)), signal)
          return true
        }
        if (method === 'connectors.list' || method === 'connectors.revoke') {
          void context.requestHost('connectors.refresh').catch(() => {
            // The Host repeats the check on its own schedule; the employee's result is already complete.
          })
        }
        return result
      })
    },
    async invokeRuntime(method: unknown, payload?: unknown, signal?: AbortSignal): Promise<unknown> {
      const identitySignal = employeeLifecycle.signal
      return track(AbortSignal.any([identitySignal, ...signal === undefined ? [] : [signal]]), async (signal) => {
        if (closed || !isProductRuntimeMethod(method)) return Promise.reject(new ProductInternalError('Unsupported runtime operation', 'PRODUCT_UNSUPPORTED_OPERATION'))
        const session = productBridge.getSession()
        if (!session.authenticated) throw new ProductError('EMPLOYEE_UNAUTHORIZED', '请先登录钉钉。', false)
        if (hostEmployeeId === undefined || session.employeeId !== hostEmployeeId) {
          throw new ProductError('PRODUCT_HOST_IDENTITY_CHANGED', '员工身份已变化，请重启桌面端后继续。', false)
        }
        if (method === 'runtime.connectors.list') {
          const connectors = await productBridge.loadConnectors(signal)
          const servers = await connectorProxy.publish(connectors)
          signal.throwIfAborted()
          return { servers, names: Object.fromEntries(connectors.map(({ id, name }) => [id, name])) } satisfies ConnectorCatalogue
        }
        if (method.startsWith('runtime.companyContent.')) {
          const sync = await ensureCompanyContent(hostEmployeeId, signal)
          signal.throwIfAborted()
          if (method === 'runtime.companyContent.read') return sync.read()
          if (method === 'runtime.companyContent.refresh') { await sync.refresh(signal); signal.throwIfAborted(); return sync.read() }
          if (method === 'runtime.companyContent.expertVersion') {
            const request = z.object({ slug: z.string().max(80).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
              sha256: z.string().regex(/^[a-f0-9]{64}$/u) }).strict().parse(payload)
            const result = await sync.expertVersion(request.slug, request.sha256, signal)
            signal.throwIfAborted()
            return result
          }
          const request = z.object({ sessionId: z.string().min(1).max(256),
            parentSessionId: z.string().min(1).max(256).optional(), started: z.boolean() }).strict().parse(payload)
          const result = await sync.pin(request, signal)
          signal.throwIfAborted()
          return result
        }
        const result = await productBridge.invokeRuntime(method, payload, signal)
        signal.throwIfAborted()
        return result
      })
    },
    subscribe: (listener: (event: unknown) => void) => productBridge.subscribe(listener),
    focus: () => { reportDevice() },
    async close(): Promise<void> {
      if (closePromise !== undefined) return closePromise
      closePromise = (async () => {
        closed = true
        if (supportTimer !== undefined) clearInterval(supportTimer)
        lifecycle.abort(new ProductInternalError('Product extension is closed', 'PRODUCT_CLOSED'))
        const errors: unknown[] = []
        const cleanup = async (close: () => void | Promise<void>): Promise<void> => {
          try { await close() } catch (error: unknown) { errors.push(error) }
        }
        await cleanup(() => { libraryUploads.close() })
        await cleanup(() => connectorProxy.close())
        await cleanup(closeCompanyContent)
        await cleanup(() => productBridge.dispose())
        await cleanup(() => support.close())
        await cleanup(() => libraryFiles.close())
        await Promise.allSettled([...operations])
        await Promise.allSettled([...authenticationOperations])
        if (errors.length > 0) throw /* plain-error: AggregateError keeps every failure of one cleanup. */ new AggregateError(errors, 'Product extension cleanup failed')
      })()
      return closePromise
    },
  }
}
