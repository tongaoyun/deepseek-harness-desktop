/** Minimal COLA API client. Business rules stay on deepseek-harness-server. */
import { addAbortListener } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { ProductInternalError, ProductError, isProductFailure, type ProductFailure } from './errors.ts'

/** Minimal COLA envelope returned by DeepSeekHarness server APIs. */
export interface ColaResponse<T> {
  readonly success: boolean
  readonly data?: T
  readonly errCode?: string | null
  readonly errMessage?: string | null
}

/** The server's top-level COLA PageResponse contract. */
export interface PageResponse<T> {
  readonly success: boolean
  readonly data: readonly T[]
  readonly errCode?: string | null
  readonly errMessage?: string | null
  readonly pageIndex: number
  readonly pageSize: number
  readonly totalCount: number
  readonly totalPages: number
}

/** Transport dependencies for the product API client. */
export interface ProductHttpClientOptions {
  readonly requestTimeoutMs?: number
  readonly baseUrl: string
  readonly getSessionToken: () => string | undefined
  readonly getEmployeeId?: () => string | undefined
  readonly fetch?: typeof globalThis.fetch
}

/** Metadata for an authenticated original streamed into an owned sink. */
export interface ProductFileStream {
  readonly mediaType: string
  readonly byteLength: number
}

/** Typed failure returned when a product API request is not successful. */
export class DeepSeekHarnessApiError extends ProductError {
  constructor(readonly status: number, code: string, message: string, resources: ProductError['resources'] = [],
    diagnostic?: Pick<ProductFailure, 'retryable'>) {
    super(code, message, diagnostic?.retryable ?? (status >= 500 || status === 429 || code === 'ORGANIZATION_SYNC_EXPIRED'),
      resources)
  }
}

/** Small COLA-aware HTTP client for product APIs. */
export class DeepSeekHarnessApiClient {
  private readonly lifecycle = new AbortController()
  private readonly requestFetch: typeof globalThis.fetch
  private readonly baseUrl: string

  constructor(private readonly options: ProductHttpClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/$/, '')
    this.requestFetch = options.fetch ?? globalThis.fetch
  }

  private async fetchResponse(path: string, init: RequestInit, accept: string,
    timeoutMs: number | undefined = this.options.requestTimeoutMs ?? 60_000, streaming = false) {
    const headers = new Headers(init.headers)
    headers.set('accept', accept)
    const token = this.options.getSessionToken()
    if (token !== undefined) {
      headers.set('authorization', `Bearer ${token}`)
      const employeeId = this.options.getEmployeeId?.()
      if (employeeId !== undefined && employeeId !== '') headers.set('x-deepseek-harness-employee-id', employeeId)
      const method = (init.method ?? 'GET').toUpperCase()
      if (method !== 'GET' && method !== 'HEAD') {
        headers.set('x-requested-with', 'XMLHttpRequest')
      }
    }
    const signal = AbortSignal.any([this.lifecycle.signal, ...streaming ? [] : [AbortSignal.timeout(timeoutMs)],
      ...(init.signal ? [init.signal] : [])])
    signal.throwIfAborted()
    try {
      const response = await this.requestFetch(`${this.baseUrl}${path}`, { ...init, headers, signal, redirect: 'error' })
      return { response, signal }
    } catch (cause) {
      this.lifecycle.signal.throwIfAborted()
      init.signal?.throwIfAborted()
      if (!(cause instanceof TypeError) && !signal.aborted) throw cause
      throw new ProductError('PRODUCT_NETWORK_UNAVAILABLE',
        'Unable to reach the product service. The request outcome is unknown.', true, [], { cause })
    }
  }

  private async send<T extends ColaResponse<unknown>>(path: string, init: RequestInit = {}): Promise<T> {
    const { response, signal } = await this.fetchResponse(path, init, 'application/json')
    // DELETE endpoints may intentionally return 204 with no COLA envelope.
    // Treat that status as a successful empty response while preserving the
    // normal envelope validation for every response carrying a body.
    let body: unknown
    try {
      body = response.status === 204 ? { success: true } : await response.json()
    } catch (cause) {
      this.lifecycle.signal.throwIfAborted()
      init.signal?.throwIfAborted()
      if (cause instanceof SyntaxError) throw invalidResponse()
      if (!(cause instanceof TypeError) && !signal.aborted) throw cause
      throw new ProductError('PRODUCT_NETWORK_UNAVAILABLE',
        'Unable to read the product service response. The request outcome is unknown.', true, [], { cause })
    }
    signal.throwIfAborted()
    if (!isEnvelope(body)) throw invalidResponse()
    if (!response.ok || !body.success) throw serverError(response.status, body)
    return body as T
  }

  /** Cancel remote work owned by the product bridge and reject later requests. */
  close(): void { this.lifecycle.abort(new ProductInternalError('Product client is closed', 'PRODUCT_CLOSED')) }

  /** Send one authenticated JSON request and unwrap its COLA data value.
   * @param path - Relative API path.
   * @param init - Fetch request options.
   * @returns Unwrapped response data.
   */
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const body = await this.send<ColaResponse<T>>(path, init)
    if (body.data === undefined) throw new DeepSeekHarnessApiError(502, 'INVALID_SERVER_RESPONSE', 'server response data is missing')
    return body.data
  }

  /** Send an authenticated request whose successful response has no body.
   * @param path - Relative API path.
   * @param init - Fetch request options.
   */
  async requestNoContent(path: string, init: RequestInit = {}): Promise<void> {
    await this.send<ColaResponse<unknown>>(path, init)
  }

  /** Stream an authenticated file to an owned sink with bounded memory.
   * @param path - Server-relative API path.
   * @param maxBytes - Maximum total file bytes.
   * @param write - Sink called sequentially for each received chunk.
   * @param signal - Caller cancellation.
   * @param timeoutMs - Optional main-owned file timeout override.
   * @returns Media type and complete byte count; credentials remain in this client.
   */
  async streamBytes(path: string, maxBytes: number, write: (chunk: Uint8Array) => Promise<void>,
    signal?: AbortSignal, timeoutMs?: number): Promise<ProductFileStream> {
    if (!path.startsWith('/api/') || path.startsWith('//') || !Number.isSafeInteger(maxBytes) || maxBytes < 1) {
      throw new ProductError('LIBRARY_REQUEST_INVALID', 'Invalid original file request', false)
    }
    if (timeoutMs !== undefined && (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2 ** 31 - 1)) {
      throw new ProductError('LIBRARY_REQUEST_INVALID', 'Invalid original file timeout', false)
    }
    const { response, signal: lifetime } = await this.fetchResponse(path, signal ? { signal } : {}, '*/*', timeoutMs)
    if (response.body === null) throw new DeepSeekHarnessApiError(502, 'INVALID_SERVER_RESPONSE', 'Original file body is missing')
    if (!response.ok) {
      const data = await readBoundedBody(response, 64 * 1024, lifetime)
      let body: unknown
      try { body = JSON.parse(new TextDecoder().decode(data)) }
      catch { throw invalidResponse() }
      if (!isEnvelope(body)) throw invalidResponse()
      throw serverError(response.status, body)
    }
    const byteLength = await streamResponseBody(response, maxBytes, lifetime, write,
      new ProductError('LIBRARY_PREVIEW_TOO_LARGE', 'Original file exceeds the file size limit', false))
    return { mediaType: response.headers.get('content-type') ?? 'application/octet-stream', byteLength }
  }

  /** Forward one connector request and return the response unread, whatever its status.
   * The server bounds the wait for headers and idle streams, so an active stream has no total deadline here.
   * @param path - Server-relative connector path.
   * @param init - Method, body, allowlisted headers and the request lifetime, which also ends the response body.
   * @returns Response whose body belongs to the caller.
   */
  async forward(path: string, init: RequestInit & { readonly signal: AbortSignal }): Promise<Response> {
    const accept = new Headers(init.headers).get('accept') ?? '*/*'
    return (await this.fetchResponse(path, init, accept, undefined, true)).response
  }

  /** Read the employee bootstrap document.
   * @param signal - Employee request lifetime.
   * @returns Unwrapped bootstrap data.
   */
  bootstrap<T>(signal?: AbortSignal): Promise<T> { return this.request<T>('/api/v1/bootstrap', signal === undefined ? {} : { signal }) }
  /** Start a DingTalk browser authorization request.
   * @param signal - Optional caller cancellation.
   * @returns Authorization request data.
   */
  beginDingTalk<T>(signal?: AbortSignal): Promise<T> {
    return this.request<T>('/api/v1/dingtalk-auth/authorization-requests', { method: 'POST', ...(signal === undefined ? {} : { signal }) })
  }
  /** Poll one DingTalk authorization request.
   * @param state - Authorization state.
   * @param signal - Optional caller cancellation.
   * @returns Authorization result data.
   */
  pollDingTalk<T>(state: string, signal?: AbortSignal): Promise<T> { return this.request<T>(`/api/v1/dingtalk-auth/authorization-requests/${encodeURIComponent(state)}`, signal === undefined ? {} : { signal }) }
  /** Refresh the current employee session.
   * @param refreshToken - Main-owned remembered-login credential.
   * @param signal - Employee request lifetime.
   * @returns Refreshed session data.
   */
  refreshSession<T>(refreshToken: string, signal?: AbortSignal): Promise<T> { return this.request<T>('/api/v1/employee-auth/session/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }), ...(signal === undefined ? {} : { signal }) }) }

  /** Revoke with the original identity even if another employee signs in during backoff.
   * @param refreshToken - Credential belonging to the outgoing session.
   */
  async revokeSession(refreshToken: string): Promise<void> {
    const token = this.options.getSessionToken()
    const employee = this.options.getEmployeeId?.()
    const client = new DeepSeekHarnessApiClient({ ...this.options,
      getSessionToken: () => token, getEmployeeId: () => employee, requestTimeoutMs: 5000 })
    const signal = this.lifecycle.signal
    for (let attempt = 0; ; attempt++) {
      try {
        await client.requestNoContent('/api/v1/employee-auth/session', { method: 'DELETE',
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refreshToken }), signal })
        return
      } catch (error) {
        const transient = error instanceof ProductError && error.code === 'PRODUCT_NETWORK_UNAVAILABLE'
          || error instanceof DeepSeekHarnessApiError && error.status >= 500
        if (!transient || attempt >= 2 || signal.aborted) throw error
        await delay(250 * 2 ** attempt, undefined, { signal })
      }
    }
  }
  /** Read one validated page from a product directory.
   * @param path - Directory endpoint path.
   * @param page - One-based page number.
   * @param size - Number of records requested.
   * @param signal - Optional cancellation for the directory request.
   * @returns Unwrapped page response.
   */
  async list<T>(path: string, page = 1, size = 100, signal?: AbortSignal): Promise<PageResponse<T>> {
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(size) || size < 1 || size > 100) {
      throw new ProductInternalError('deepseek-harness product: page must be >= 1 and size must be between 1 and 100', 'PRODUCT_INVALID_REQUEST')
    }
    const separator = path.includes('?') ? '&' : '?'
    const body = await this.send<PageResponse<T>>(`${path}${separator}page=${String(page)}&size=${String(size)}`, signal === undefined ? {} : { signal })
    if (!Array.isArray(body.data)
      || !Number.isSafeInteger(body.pageIndex) || body.pageIndex < 1
      || !Number.isSafeInteger(body.pageSize) || body.pageSize < 1 || body.pageSize > 100
      || !Number.isSafeInteger(body.totalCount) || body.totalCount < 0
      || !Number.isSafeInteger(body.totalPages) || body.totalPages < 0
      || body.totalPages !== Math.ceil(body.totalCount / body.pageSize)
      || body.data.length > body.pageSize) {
      throw new DeepSeekHarnessApiError(502, 'INVALID_PAGE_RESPONSE', 'server page metadata is invalid')
    }
    if (body.pageIndex !== page || body.pageSize !== size) {
      throw new ProductError('INVALID_SERVER_RESPONSE', 'Page response does not match the request', false)
    }
    return body
  }
}

function isEnvelope(value: unknown): value is ColaResponse<unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && 'success' in value && typeof value.success === 'boolean'
    && (!('errCode' in value) || value.errCode === null || typeof value.errCode === 'string')
    && (!('errMessage' in value) || value.errMessage === null || typeof value.errMessage === 'string')
}

function invalidResponse(): DeepSeekHarnessApiError {
  return new DeepSeekHarnessApiError(502, 'INVALID_SERVER_RESPONSE', 'Invalid product service response')
}

function serverError(status: number, body: ColaResponse<unknown>): DeepSeekHarnessApiError {
  const code = body.errCode ?? 'SERVER_ERROR'
  const message = body.errMessage ?? `HTTP ${String(status)}`
  const failure = { ...typeof body.data === 'object' && body.data !== null ? body.data : {}, code, message }
  return isProductFailure(failure)
    ? new DeepSeekHarnessApiError(status, code, message, failure.resources, failure)
    : new DeepSeekHarnessApiError(status, code, message)
}

async function readBoundedBody(response: Response, maxBytes: number, signal: AbortSignal): Promise<Uint8Array> {
  const chunks: Uint8Array[] = []
  const length = await streamResponseBody(response, maxBytes, signal, (chunk) => { chunks.push(chunk) },
    new ProductError('PRODUCT_RESPONSE_TOO_LARGE', 'Product response exceeds the response size limit', false))
  const data = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) { data.set(chunk, offset); offset += chunk.byteLength }
  return data
}

/** Stream a complete bounded HTTP body; cancellation cannot be blocked by other signal listeners.
 * @param response - Response whose unlocked body belongs to this operation; a missing body is empty.
 * @param maxBytes - Maximum complete body size, including multibyte content.
 * @param signal - Request lifetime; cancellation stops outstanding reads.
 * @param write - Synchronous or asynchronous sequential sink; each write settles before the reader is released.
 * @param sizeError - Owning operation's failure for declared or observed overflow.
 * @returns Complete byte count; failure releases the reader without waiting for transport cleanup.
 */
async function streamResponseBody(response: Response, maxBytes: number, signal: AbortSignal,
  write: (chunk: Uint8Array) => void | Promise<void>, sizeError: Error): Promise<number> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let complete = false
  const cancel = (): void => {
    void reader?.cancel(signal.reason).catch(() => {
      // Transport cleanup must not replace the read or sink failure or delay releasing the lock.
    })
  }
  try {
    signal.throwIfAborted()
    if (Number(response.headers.get('content-length')) > maxBytes) throw sizeError
    reader = response.body?.getReader()
    if (!reader) return 0
    using _listener = addAbortListener(signal, cancel)
    let length = 0
    for (;;) {
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      length += value.byteLength
      if (length > maxBytes) throw sizeError
      await write(value)
    }
    signal.throwIfAborted()
    complete = true
    return length
  } finally {
    if (reader) {
      if (!complete) cancel()
      reader.releaseLock()
    } else {
      void response.body?.cancel().catch(() => {
        // No reader was acquired; preserve cancellation or the declared-size failure.
      })
    }
  }
}
