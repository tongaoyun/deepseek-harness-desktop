/** Product protocol adapter over the product desktop's preload transport. */
import type { ProductSession } from '@deepseek-harness/product/protocol'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { ProductInternalError, isProductFailure, ProductError } from '@deepseek-harness/product/errors'

/** Credential-free product transport available to renderer consumers. */
export interface ProductApi {
  invoke(method: string, payload?: unknown, requestId?: string, timeoutMs?: number): Promise<unknown>
  cancel(requestId: string): void
  getSession(): Promise<ProductSession>
  subscribe(listener: (event: { readonly type: string; readonly payload?: unknown }) => void): () => void
}
interface Transport {
  invoke(method: string, payload?: unknown, requestId?: string, timeoutMs?: number): Promise<unknown>
  cancel(requestId: string): void
  subscribe(listener: (event: unknown) => void): () => void
}

/** Invoke one product operation with one cancellation path shared by all views.
 * @param api - Product transport adapter.
 * @param method - Product operation name.
 * @param payload - Operation payload.
 * @param signal - Caller cancellation signal.
 * @param timeoutMs - Optional transport timeout.
 * @returns Operation result from the product bridge.
 */
export async function invokeProduct(api: ProductApi, method: string, payload: unknown, signal: AbortSignal,
  timeoutMs?: number): Promise<unknown> {
  signal.throwIfAborted()
  const requestId = randomUUID()
  const cancelled = Promise.withResolvers<never>()
  const cancel = (): void => {
    cancelled.reject(signal.reason instanceof Error ? signal.reason : new ProductInternalError('Product request cancelled', 'PRODUCT_CANCELLED', { cause: signal.reason }))
    try { api.cancel(requestId) } catch (_error) { /* The bridge may be closing; the caller still sees the cancellation. */ }
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const value = await Promise.race([api.invoke(method, payload, requestId, timeoutMs), cancelled.promise])
    signal.throwIfAborted()
    return value
  } finally { signal.removeEventListener('abort', cancel) }
}

function parseEmployeeSession(value: unknown): ProductSession {
  if (typeof value !== 'object' || value === null || !('authenticated' in value) || typeof value.authenticated !== 'boolean') throw new ProductInternalError('Invalid employee session response', 'PRODUCT_INVALID_RESPONSE')
  if ('employeeId' in value && value.employeeId !== undefined && typeof value.employeeId !== 'string') throw new ProductInternalError('Invalid employee identity', 'PRODUCT_INVALID_RESPONSE')
  if ('displayName' in value && value.displayName !== undefined && typeof value.displayName !== 'string') throw new ProductInternalError('Invalid employee display name', 'PRODUCT_INVALID_RESPONSE')
  return { authenticated: value.authenticated,
    ...'employeeId' in value && typeof value.employeeId === 'string' ? { employeeId: value.employeeId } : {},
    ...'displayName' in value && typeof value.displayName === 'string' ? { displayName: value.displayName } : {} }
}

/** Observe employee identity across initial load and subsequent notifications.
 * @param api Product desktop bridge, when available.
 * @param update Receives the session and identity change flags.
 * @param failed Receives initial read failures.
 * @returns Unsubscribe from further notifications.
 */
export function observeEmployeeSession(
  api: ProductApi | undefined,
  update: (session: ProductSession, identityChanged: boolean, initial: boolean) => void,
  failed?: (error: unknown) => void,
): () => void {
  let live = true
  let previous: ProductSession | undefined
  const accept = (session: ProductSession, initial: boolean) => {
    if (!live) return
    const changed = previous === undefined ? !initial
      : previous.authenticated !== session.authenticated || previous.employeeId !== session.employeeId
    previous = session
    update(session, changed, initial)
  }
  const unsubscribe = api?.subscribe((event) => {
    if (event.type === 'auth.required') accept({ authenticated: false }, false)
    if (event.type !== 'session.changed') return
    let session: ProductSession
    try { session = parseEmployeeSession(event.payload) }
    catch { return }
    accept(session, false)
  })
  if (!api) failed?.(new ProductInternalError('Product transport unavailable', 'PRODUCT_UNAVAILABLE'))
  else void api.getSession().then((session) => {
    if (previous === undefined) accept(session, true)
  }, (error: unknown) => { if (live && previous === undefined) failed?.(error) })
  return () => { live = false; unsubscribe?.() }
}

/** Bind product methods to the desktop transport.
 * @returns Product adapter, or undefined outside the product desktop.
 */
export function productApi(): ProductApi | undefined {
  const transport = (globalThis as { deepseekHarnessProduct?: Transport }).deepseekHarnessProduct
  if (transport === undefined) return undefined
  const invoke: ProductApi['invoke'] = async (method, payload, requestId, timeoutMs) => {
    const response = await transport.invoke(method, payload, requestId, ...timeoutMs === undefined ? [] : [timeoutMs])
    if (typeof response !== 'object' || response === null || !('ok' in response)) throw new ProductInternalError('Invalid product transport response', 'PRODUCT_INVALID_RESPONSE')
    if (response.ok === true && 'result' in response) return response.result
    if (response.ok === false && 'failure' in response && isProductFailure(response.failure)) {
      const failure = response.failure
      throw new ProductError(failure.code, failure.message, failure.retryable, failure.resources)
    }
    throw new ProductInternalError('Invalid product transport response', 'PRODUCT_INVALID_RESPONSE')
  }
  return {
    invoke,
    cancel: (requestId) => { transport.cancel(requestId) },
    async getSession() {
      return parseEmployeeSession(await invoke('auth.getSession'))
    },
    subscribe: listener => transport.subscribe((event) => {
      if (typeof event === 'object' && event !== null && 'type' in event && typeof event.type === 'string') listener({ type: event.type,
        ...'payload' in event ? { payload: event.payload } : {} })
    }),
  }
}
