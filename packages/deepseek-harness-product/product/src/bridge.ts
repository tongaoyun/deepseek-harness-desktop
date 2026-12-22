/** Main-process product bridge. It owns credentials and exposes only product methods. */

import { waitForProductOperation } from './operation.ts'
import { parseDingTalkAuthorization } from './dingtalk-auth.ts'
import { DeepSeekHarnessApiClient, DeepSeekHarnessApiError } from './http-client.ts'
import { assertProductMethod, assertProductPayload,
  type LibraryFileMethod, type ProductEvent, type ProductMethod, type ProductRuntimeMethod, type ProductSession } from './protocol.ts'
import { invokeLibrary } from './library-bridge.ts'
import { ProductInternalError, ProductError } from './errors.ts'
import { z } from 'zod'
import { invokeContentSubmission } from './content-submission-bridge.ts'
import { beginConnectorAuthorization, connectorView, readConnectors, revokeConnectorAuthorization, type CatalogueConnector } from './connectors.ts'

/** Main-process-only inference bootstrap. Secrets in this object never cross the preload bridge. */
export interface ProductRuntimeBootstrap {
  readonly macArm64Build?: number
  readonly modelApiKey: string
  readonly modelBaseURL: string
  readonly models: readonly string[]
}

const runtimeBootstrapSchema = z.object({
  macArm64Build: z.number().int().positive().max(999999999999).optional().catch(undefined),
  modelApiKey: z.string().regex(/^[\x21-\x7e]+$/u),
  models: z.array(z.string().regex(/^[^\x00-\x20\x7f]+$/u).refine(model => model.trim() === model))
    .nonempty().refine(models => new Set(models).size === models.length),
  endpoints: z.object({ sub2api: z.string().min(1) }),
})

/** The signed-in employee has no enabled company model key. */
export class ModelAccessUnavailableError extends ProductInternalError {
  constructor() {
    super('当前账号未开通模型访问', 'PRODUCT_MODEL_ACCESS_DENIED')
    this.name = 'ModelAccessUnavailableError'
  }
}

function runtimeBootstrap(value: unknown): ProductRuntimeBootstrap {
  if (z.object({ modelApiKey: z.literal('') }).safeParse(value).success) throw new ModelAccessUnavailableError()
  const parsed = runtimeBootstrapSchema.safeParse(value)
  if (!parsed.success) throw new ProductInternalError('deepseek-harness product: invalid runtime bootstrap', 'PRODUCT_INVALID_RESPONSE')
  const { endpoints, modelApiKey, models } = parsed.data
  const endpoint = new URL(endpoints.sub2api)
  if (!['http:', 'https:'].includes(endpoint.protocol) || endpoint.username !== '' || endpoint.password !== ''
    || endpoint.search !== '' || endpoint.hash !== '') {
    throw new ProductInternalError('deepseek-harness product: invalid inference endpoint', 'PRODUCT_INVALID_RESPONSE')
  }
  // The Messages adapter appends /messages, not /v1/messages.
  if (endpoint.pathname === '/') endpoint.pathname = '/v1'
  return { modelApiKey, models, modelBaseURL: endpoint.href,
    ...(parsed.data.macArm64Build ? { macArm64Build: parsed.data.macArm64Build } : {}) }
}

/** Main-process dependencies used to construct the product bridge. */
export interface ProductBridgeOptions {
  /** Main-owned original streaming, file handles, and native download. */
  readonly libraryFiles?: (method: LibraryFileMethod, payload: Readonly<Record<string, unknown>>, api: DeepSeekHarnessApiClient,
    session: ProductSession, signal?: AbortSignal) => Promise<unknown>
  readonly serverUrl?: string | undefined
  readonly refreshToken?: string | undefined
  readonly sessionToken?: string | undefined
  readonly initialSession?: ProductSession | undefined
  /** Testable main-process HTTP transport. Renderer code never supplies this function. */
  readonly fetch?: typeof fetch
  readonly persistSession?: (session: ProductSession, sessionToken: string | undefined, refreshToken?: string) => void | Promise<void>
  /** Main-owned device metadata and employee-initiated feedback; no arbitrary transport is exposed. */
  readonly support?: (method: string, payload: Readonly<Record<string, unknown>>, api: DeepSeekHarnessApiClient,
    session: ProductSession, signal: AbortSignal) => Promise<unknown>
}

const SESSION_REFRESH_LEAD_SECONDS = 5 * 60
const SESSION_REFRESH_RETRY_SECONDS = 30
/** Main-process product API boundary exposed to the Renderer through preload. */
export class DeepSeekHarnessProductBridge {
  private refreshToken: string | undefined
  private sessionToken: string | undefined
  private identityLifecycle = new AbortController()
  private session: ProductSession
  private readonly listeners = new Set<(event: ProductEvent) => void>()
  private readonly api?: DeepSeekHarnessApiClient
  private readonly support?: ProductBridgeOptions['support']
  private readonly libraryFiles: ProductBridgeOptions['libraryFiles']
  private sessionSignOut: Promise<void> | undefined
  private sessionRefresh: Promise<void> | undefined
  private readonly refreshOperations = new Set<Promise<void>>()
  private sessionRefreshTimer: ReturnType<typeof setTimeout> | undefined
  private closed = false
  private authorizationAttempt: { readonly controller: AbortController; readonly signal: AbortSignal; state?: string } | undefined

  constructor(options: ProductBridgeOptions = {}) {
    this.libraryFiles = options.libraryFiles
    this.refreshToken = options.refreshToken
    this.sessionToken = options.sessionToken
    this.session = options.initialSession ?? (options.sessionToken === undefined ? { authenticated: false } : { authenticated: true })
    this.persistSession = options.persistSession
    this.support = options.support
    if (options.serverUrl !== undefined && options.serverUrl !== '') {
      this.api = new DeepSeekHarnessApiClient({ baseUrl: options.serverUrl, getSessionToken: () => this.sessionToken,
        getEmployeeId: () => this.session.employeeId,
        ...(options.fetch === undefined ? {} : { fetch: options.fetch }) })
    }
    this.scheduleSessionRefresh()
  }

  /** Return the current UI-safe employee session snapshot.
   * @returns Current product session.
   */
  getSession(): ProductSession { return this.session }

  /** Fetch only the published Mac build for a manual update check.
   * @returns The published build number, or undefined when none is published.
   */
  async loadMacBuild(): Promise<number | undefined> {
    const api = this.api
    if (!api) throw new ProductInternalError('Product server is unavailable', 'PRODUCT_UNAVAILABLE')
    return this.withEmployeeSession(undefined, async (signal) => {
      const build = await api.request<unknown>('/api/v1/bootstrap/build', { signal })
      return z.number().int().nonnegative().max(999999999999).parse(build) || undefined
    })
  }

  /** Read inference configuration for the Electron main process only.
   * @returns Employee-scoped model configuration kept outside the Renderer.
   */
  async loadRuntimeBootstrap(): Promise<ProductRuntimeBootstrap> {
    if (this.api === undefined) throw new ProductInternalError('deepseek-harness product: server URL is not configured', 'PRODUCT_UNAVAILABLE')
    const api = this.api
    return this.withEmployeeSession(undefined, async signal => runtimeBootstrap(await api.bootstrap<unknown>(signal)))
  }

  /** Read company-owned native content in main, keeping employee authentication private.
   * @param signal - Lifecycle cancellation for the shared main-process refresh.
   * @returns Current validated release payload, or null when no content is published.
   */
  async loadCompanyContent(signal?: AbortSignal): Promise<unknown> {
    if (this.api === undefined) throw new ProductInternalError('Product server is unavailable', 'PRODUCT_UNAVAILABLE')
    const api = this.api
    return this.withEmployeeSession(signal, signal => api.request<unknown>('/api/v1/company-content', { signal, headers: { 'X-Harness-Content-Protocol': '2' } }))
  }

  /** Read an immutable resource version through the existing employee session.
   * @param ref - Immutable resource coordinates validated by main.
   * @param signal - Employee lifecycle or sync cancellation.
   * @returns Package files whose digest is checked before local installation.
   */
  async loadCompanyResource(ref: { resourceKey: string; version: string; sha256: string }, signal?: AbortSignal): Promise<unknown> {
    if (this.api === undefined) throw new ProductInternalError('Product server is unavailable', 'PRODUCT_UNAVAILABLE')
    const api = this.api
    const query = new URLSearchParams(ref)
    return this.withEmployeeSession(signal, signal => api.request<unknown>('/api/v1/company-content/resource-versions?' + query.toString(), { signal }))
  }

  /** Read the connector catalogue for the main-process proxy.
   * @param signal - Caller cancellation.
   * @returns Visible connectors, including endpoints the Renderer never receives.
   */
  async loadConnectors(signal?: AbortSignal): Promise<readonly CatalogueConnector[]> {
    const api = this.api
    if (api === undefined) throw new ProductInternalError('Product server is unavailable', 'PRODUCT_UNAVAILABLE')
    return this.withEmployeeSession(signal, lifetime => readConnectors(api, lifetime))
  }

  /** Forward one MCP request with a fresh employee session.
   * @param connector - Connector and the catalogue version its tools were read from.
   * @param init - Method, body and allowlisted MCP headers.
   * @param signal - Local request lifetime; an identity change also ends the response body.
   * @returns Server response whose body belongs to the caller.
   */
  async forwardConnector(connector: { readonly id: string; readonly version: string }, init: RequestInit,
    signal: AbortSignal): Promise<Response> {
    const api = this.api
    if (api === undefined) throw new ProductInternalError('Product server is unavailable', 'PRODUCT_UNAVAILABLE')
    return this.withEmployeeSession(signal, (lifetime) => {
      const headers = new Headers(init.headers)
      headers.set('X-Harness-Connector-Version', connector.version)
      return api.forward(`/api/v1/connectors/${encodeURIComponent(connector.id)}/mcp`, { ...init, headers, signal: lifetime })
    })
  }

  /** Replace the current session and persist the opaque token outside the Renderer.
   * @param session - UI-safe employee session.
   * @param token - Short-lived access token retained by the main process.
   * @param refreshToken - Remembered-login credential retained by the main process.
   */
  setSession(session: ProductSession, token?: string, refreshToken?: string): void {
    this.commitSession(session, token, refreshToken, false)
  }

  /** A successful refresh may establish its token's missing employee identity
   * without cancelling the refresh or its concurrent sign-in waiters.
   */
  private commitSession(session: ProductSession, token: string | undefined, refreshToken: string | undefined,
    establishesEmployee: boolean): void {
    if (this.closed) return
    this.endAuthorization('Product employee session changed')
    const identityChanged = !session.authenticated || session.employeeId !== this.session.employeeId
    const credentialChanged = this.refreshToken !== refreshToken
    this.session = { ...session }
    this.sessionToken = token
    this.refreshToken = refreshToken
    if (identityChanged || credentialChanged) {
      if (!establishesEmployee) {
        this.identityLifecycle.abort(new ProductInternalError('Product employee identity changed', 'PRODUCT_STALE_SESSION'))
        this.identityLifecycle = new AbortController()
        this.sessionRefresh = undefined
        this.sessionSignOut = undefined
      }
    }
    const persisted = this.persistSession?.(this.session, this.sessionToken, this.refreshToken)
    if (persisted instanceof Promise) {
      void persisted.catch((error: unknown) => {
        console.error('deepseek-harness product: failed to persist session', error)
      })
    }
    this.scheduleSessionRefresh()
    this.emit({ type: 'session.changed', payload: this.session })
  }

  /** Subscribe to product session events.
   * @param listener - Callback invoked for each product event.
   * @returns An unsubscribe function.
   */
  subscribe(listener: (event: ProductEvent) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /** Cancel and await background requests, suppressing later events and timers. */
  async dispose(): Promise<void> {
    this.closed = true
    this.identityLifecycle.abort(new ProductInternalError('Product bridge closed', 'PRODUCT_CLOSED'))
    this.endAuthorization('Product bridge closed')
    this.listeners.clear()
    this.api?.close()
    this.cancelSessionRefreshTimer()
    await Promise.allSettled([...this.refreshOperations])
  }

  private endAuthorization(reason: string): void {
    const attempt = this.authorizationAttempt
    this.authorizationAttempt = undefined
    attempt?.controller.abort(new ProductInternalError(reason, 'PRODUCT_CANCELLED'))
  }

  /** Validate and dispatch one allowlisted product operation.
   * @param method - Candidate operation name.
   * @param payload - Candidate operation payload.
   * @param signal - Optional cancellation for Host-owned work or waiting on refresh;
   * an issued token rotation still completes for the current employee.
   * @returns The operation result.
   */
  async invoke(method: unknown, payload?: unknown, signal?: AbortSignal): Promise<unknown> {
    if (this.closed) throw new ProductInternalError('Product bridge has been disposed', 'PRODUCT_CLOSED')
    assertProductMethod(method)
    const input = assertProductPayload(payload)
    if (method === 'auth.getSession') return this.session
    if (this.api === undefined) throw new ProductInternalError('deepseek-harness product: server URL is not configured', 'PRODUCT_UNAVAILABLE')
    if (method === 'auth.beginDingTalk') {
      signal?.throwIfAborted()
      this.endAuthorization('DingTalk authorization was superseded')
      const controller = new AbortController()
      const lifetime = AbortSignal.any([controller.signal, this.identityLifecycle.signal, ...signal ? [signal] : []])
      lifetime.throwIfAborted()
      const attempt: NonNullable<typeof this.authorizationAttempt> = { controller, signal: lifetime }
      this.authorizationAttempt = attempt
      const result = await this.api.beginDingTalk<Record<string, unknown>>(lifetime)
      lifetime.throwIfAborted()
      const authorization = parseDingTalkAuthorization(result)
      attempt.state = authorization.state
      return authorization
    }
    if (method === 'auth.pollDingTalk') {
      const state = input.state
      if (typeof state !== 'string' || state.length < 8) throw new ProductInternalError('deepseek-harness product: authorization state is required', 'PRODUCT_INVALID_REQUEST')
      const attempt = this.authorizationAttempt
      if (attempt?.state !== state) throw new ProductInternalError('DingTalk authorization is no longer current', 'PRODUCT_STALE_SESSION')
      const lifetime = AbortSignal.any([attempt.signal, ...signal ? [signal] : []])
      lifetime.throwIfAborted()
      const result = await this.api.pollDingTalk<Record<string, unknown>>(state, lifetime)
      lifetime.throwIfAborted()
      const status = typeof result.status === 'string' ? result.status : undefined
      if (status === 'expired' || status === 'invalid') {
        this.endAuthorization('DingTalk authorization is no longer current')
        return { status, session: null }
      }
      const session = result.session
      if ((status !== 'authorized' && status !== 'completed') || typeof session !== 'object' || session === null || Array.isArray(session)) {
        return { status, session: null }
      }
      const receipt = employeeSessionReceipt(session)
      this.setSession(receipt.session, receipt.token, receipt.refreshToken)
      return { status, session: this.session.authenticated ? this.getSession() : null }
    }
    if (method === 'auth.signOut') {
      await waitForProductOperation(() => this.signOutEmployee(), signal)
      return this.session
    }
    if (method === 'auth.refresh') {
      return this.waitForRefresh(signal)
    }
    return this.withEmployeeSession(signal, lifetime => this.invokeAuthenticated(method, input, lifetime))
  }

  /** Dispatch one Host-owned product request.
   * @param method - Allowlisted Host product method.
   * @param payload - Optional method payload.
   * @param signal - Request cancellation.
   * @returns Host-safe product data.
   */
  async invokeRuntime(method: ProductRuntimeMethod, payload?: unknown, signal?: AbortSignal): Promise<unknown> {
    if (method.startsWith('runtime.library.preview.')) {
      if (this.closed) throw new ProductInternalError('Product bridge has been disposed', 'PRODUCT_CLOSED')
      return this.withEmployeeSession(signal, async (lifetime) => {
        if (this.api === undefined || this.libraryFiles === undefined) throw new ProductError('LIBRARY_PREVIEW_UNAVAILABLE', 'File transport is unavailable', true)
        return await this.libraryFiles(method as LibraryFileMethod, assertProductPayload(payload), this.api, this.session, lifetime)
      })
    }
    if (method === 'runtime.library.search' || method === 'runtime.library.text') {
      const api = this.api
      if (this.closed || api === undefined) throw new ProductInternalError('Product server is unavailable', 'PRODUCT_UNAVAILABLE')
      return this.withEmployeeSession(signal, lifetime => invokeLibrary(api, method, assertProductPayload(payload), lifetime))
    }
    return this.invoke(method, payload, signal)
  }

  private async invokeAuthenticated(
    method: ProductMethod,
    input: Readonly<Record<string, unknown>>,
    signal: AbortSignal,
  ): Promise<unknown> {
    if (this.api === undefined) throw new ProductInternalError('deepseek-harness product: server URL is not configured', 'PRODUCT_UNAVAILABLE')
    if (method.startsWith('support.')) {
      if (!this.session.authenticated || !this.session.employeeId) throw new ProductError('EMPLOYEE_UNAUTHORIZED', 'Employee sign-in is required')
      if (!this.support) throw new ProductError('FEATURE_UNAVAILABLE', 'Desktop support is unavailable')
      return this.support(method, input, this.api, this.session, signal)
    }
    if (method.startsWith('content.submissions.')) {
      if (!this.session.authenticated || !this.session.employeeId) throw new ProductError('EMPLOYEE_UNAUTHORIZED', 'Employee sign-in is required')
      return invokeContentSubmission(method, input, this.api, signal)
    }
    if (method === 'connectors.list') return (await readConnectors(this.api, signal)).map(connectorView)
    if (method === 'connectors.authorize') return beginConnectorAuthorization(this.api, input.id, signal)
    if (method === 'connectors.revoke') { await revokeConnectorAuthorization(this.api, input.id, signal); return true }
    if (method.startsWith('library.files.') && method !== 'library.files.list') {
      if (this.libraryFiles === undefined) throw new ProductError('LIBRARY_PREVIEW_UNAVAILABLE', 'File transport is unavailable', true)
      return this.libraryFiles(method as LibraryFileMethod, input, this.api, this.session, signal)
    }
    if (method.startsWith('library.')) return invokeLibrary(this.api, method, input, signal)
    throw new ProductInternalError('Unsupported authenticated product operation', 'PRODUCT_UNSUPPORTED_OPERATION')
  }

  private signOutEmployee(): Promise<void> {
    this.endAuthorization('DingTalk sign-in cancelled by sign-out')
    if (this.sessionSignOut) return this.sessionSignOut
    const token = this.refreshToken
    const lifetime = this.identityLifecycle.signal
    const operation = (async () => {
      if (token && this.api) {
        await this.api.request('/api/v1/employee-auth/session', { method: 'DELETE',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken: token }), signal: lifetime })
        lifetime.throwIfAborted()
        if (this.refreshToken !== token) return
      }
      this.clearSession()
    })().finally(() => {
      if (this.sessionSignOut === operation) this.sessionSignOut = undefined
      this.refreshOperations.delete(operation)
    })
    this.sessionSignOut = operation
    this.refreshOperations.add(operation)
    return operation
  }

  private async ensureFreshSession(): Promise<void> {
    if (!this.session.authenticated || this.sessionToken === undefined) {
      throw new DeepSeekHarnessApiError(401, 'EMPLOYEE_UNAUTHORIZED', 'Employee authentication is required')
    }
    const expiresAt = Number(this.session.expiresAt)
    if (!Number.isFinite(expiresAt)) return
    const remaining = expiresAt - Date.now() / 1_000
    if (remaining <= SESSION_REFRESH_LEAD_SECONDS) await this.refreshEmployeeSession()
  }

  private async waitForRefresh(signal?: AbortSignal): Promise<ProductSession> {
    const lifetime = AbortSignal.any([this.identityLifecycle.signal, ...signal ? [signal] : []])
    lifetime.throwIfAborted()
    try { await waitForProductOperation(() => this.refreshEmployeeSession(), lifetime) }
    catch (error) {
      signal?.throwIfAborted()
      if (!this.getSession().authenticated) {
        throw new DeepSeekHarnessApiError(401, 'EMPLOYEE_UNAUTHORIZED', 'Employee login has expired')
      }
      throw error
    }
    lifetime.throwIfAborted()
    return this.session
  }

  private refreshEmployeeSession(): Promise<void> {
    if (this.sessionRefresh !== undefined) return this.sessionRefresh
    if (this.api === undefined || !this.session.authenticated || this.refreshToken === undefined) {
      this.clearSession()
      return Promise.reject(new DeepSeekHarnessApiError(401, 'EMPLOYEE_UNAUTHORIZED', 'Employee authentication is required'))
    }
    const refreshLifetime = this.identityLifecycle.signal
    const tokenBeforeRefresh = this.sessionToken
    const refreshToken = this.refreshToken
    const refresh = this.api.refreshSession<unknown>(refreshToken, refreshLifetime).then((result) => {
      refreshLifetime.throwIfAborted()
      if (this.refreshToken !== refreshToken || this.sessionToken !== tokenBeforeRefresh) throw new ProductInternalError('Product employee session changed', 'PRODUCT_STALE_SESSION')
      const receipt = employeeSessionReceipt(result)
      if (receipt.refreshToken !== refreshToken || this.session.employeeId !== undefined
        && receipt.session.employeeId !== this.session.employeeId) throw new ProductInternalError('Product employee session changed', 'PRODUCT_STALE_SESSION')
      this.commitSession(receipt.session, receipt.token, receipt.refreshToken, this.session.employeeId === undefined)
    }).catch((error: unknown) => {
      if (!refreshLifetime.aborted && this.sessionToken === tokenBeforeRefresh) {
        this.handleAuthenticationFailure(error)
        if (this.session.authenticated) this.scheduleSessionRefresh(SESSION_REFRESH_RETRY_SECONDS * 1_000)
      }
      throw error
    }).finally(() => {
      if (this.sessionRefresh === refresh) this.sessionRefresh = undefined
      this.refreshOperations.delete(refresh)
    })
    this.sessionRefresh = refresh
    this.refreshOperations.add(refresh)
    return refresh
  }

  private cancelSessionRefreshTimer(): void {
    if (this.sessionRefreshTimer !== undefined) clearTimeout(this.sessionRefreshTimer)
    this.sessionRefreshTimer = undefined
  }

  private scheduleSessionRefresh(retryDelayMs?: number): void {
    this.cancelSessionRefreshTimer()
    if (this.closed || !this.session.authenticated || this.sessionToken === undefined) return
    const delay = retryDelayMs ?? Math.max(0, (Number(this.session.expiresAt) - SESSION_REFRESH_LEAD_SECONDS) * 1_000 - Date.now())
    if (!Number.isFinite(delay)) return
    this.sessionRefreshTimer = setTimeout(() => {
      this.sessionRefreshTimer = undefined
      void this.refreshEmployeeSession().catch(() => undefined)
    }, delay)
    this.sessionRefreshTimer.unref()
  }

  private handleAuthenticationFailure(error: unknown): void {
    if (error instanceof DeepSeekHarnessApiError && error.status === 401 && error.code === 'EMPLOYEE_UNAUTHORIZED') {
      this.clearSession()
    }
  }

  private clearSession(): void {
    if (!this.session.authenticated && this.sessionToken === undefined) return
    this.setSession({ authenticated: false })
    this.emit({ type: 'auth.required' })
  }

  private async withEmployeeSession<T>(signal: AbortSignal | undefined, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const lifetime = AbortSignal.any([this.identityLifecycle.signal, ...signal ? [signal] : []])
    lifetime.throwIfAborted()
    await waitForProductOperation(() => this.ensureFreshSession(), lifetime)
    lifetime.throwIfAborted()
    const token = this.sessionToken
    try {
      const result = await operation(lifetime)
      lifetime.throwIfAborted()
      return result
    } catch (error) {
      lifetime.throwIfAborted()
      if (this.sessionToken === token && error instanceof DeepSeekHarnessApiError && error.status === 401
        && error.code === 'EMPLOYEE_UNAUTHORIZED') {
        await this.waitForRefresh(signal)
      }
      throw error
    }
  }

  private emit(event: ProductEvent): void {
    for (const listener of this.listeners) {
      try { listener(event) } catch (error) { console.error('deepseek-harness product event listener failed', error) }
    }
  }

  private readonly persistSession: ProductBridgeOptions['persistSession']
}

function employeeSessionReceipt(value: unknown): { session: ProductSession; token: string; refreshToken: string } {
  const receipt = z.object({
    sessionToken: z.string().min(1).max(128), refreshToken: z.string().min(1).max(128),
    expiresAt: z.number().int().positive(), refreshExpiresAt: z.number().int().positive(),
    employee: z.object({ employeeId: z.string().min(1), employeeName: z.string(), teamId: z.string() }),
  }).parse(value)
  if (receipt.expiresAt <= Date.now() / 1000 || receipt.refreshExpiresAt < receipt.expiresAt) {
    throw new ProductInternalError('Product employee session receipt has expired', 'PRODUCT_STALE_SESSION')
  }
  return { token: receipt.sessionToken, refreshToken: receipt.refreshToken, session: { authenticated: true,
    employeeId: receipt.employee.employeeId, displayName: receipt.employee.employeeName,
    expiresAt: String(receipt.expiresAt), loginExpiresAt: String(receipt.refreshExpiresAt) } }
}
