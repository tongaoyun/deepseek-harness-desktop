/** Product protocol adapter over the desktop's namespace-only transport. */
import type { ProductSession } from '@deepseek-harness/product/protocol'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { isProductFailure, ProductError } from '@deepseek-harness/product/errors'

/** Credential-free product transport available to renderer consumers. */
export interface ProductApi {
  invoke(method: string, payload?: unknown, requestId?: string, timeoutMs?: number): Promise<unknown>
  cancel(requestId: string): void
  getSession(): Promise<ProductSession>
  subscribe(listener: (event: { readonly type: string; readonly payload?: unknown }) => void): () => void
}
interface Transport {
  invoke(namespace: string, method: string, payload?: unknown, requestId?: string, timeoutMs?: number): Promise<unknown>
  cancel(namespace: string, requestId: string): void
  subscribe(namespace: string, listener: (event: unknown) => void): () => void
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
    cancelled.reject(signal.reason instanceof Error ? signal.reason : new Error('Product request cancelled', { cause: signal.reason }))
    try { api.cancel(requestId) } catch { /* The request is already being torn down. */ }
  }
  signal.addEventListener('abort', cancel, { once: true })
  try {
    const value = await Promise.race([api.invoke(method, payload, requestId, timeoutMs), cancelled.promise])
    signal.throwIfAborted()
    return value
  } finally { signal.removeEventListener('abort', cancel) }
}

function parseEmployeeSession(value: unknown): ProductSession {
  if (typeof value !== 'object' || value === null || !('authenticated' in value) || typeof value.authenticated !== 'boolean') throw new Error('Invalid employee session response')
  if ('employeeId' in value && value.employeeId !== undefined && typeof value.employeeId !== 'string') throw new Error('Invalid employee identity')
  if ('displayName' in value && value.displayName !== undefined && typeof value.displayName !== 'string') throw new Error('Invalid employee display name')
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
  if (!api) failed?.(new Error('Product transport unavailable'))
  else void api.getSession().then((session) => {
    if (previous === undefined) accept(session, true)
  }, (error) => { if (live && previous === undefined) failed?.(error) })
  return () => { live = false; unsubscribe?.() }
}

/** Bind product methods to the desktop namespace transport.
 * @returns Product adapter, or undefined outside an extended desktop.
 */
export function productApi(): ProductApi | undefined {
  const transport = (globalThis as { dshDesktop?: { extensions?: Transport } }).dshDesktop?.extensions
  if (transport === undefined) return undefined
  const invoke: ProductApi['invoke'] = async (method, payload, requestId, timeoutMs) => {
    const response = await transport.invoke('product', method, payload, requestId, ...timeoutMs === undefined ? [] : [timeoutMs])
    if (typeof response !== 'object' || response === null || !('ok' in response)) throw new Error('Invalid product transport response')
    if (response.ok === true && 'result' in response) return response.result
    if (response.ok === false && 'failure' in response && isProductFailure(response.failure)) {
      const failure = response.failure
      throw new ProductError(failure.code, failure.message, failure.retryable, failure.resources)
    }
    throw new Error('Invalid product transport response')
  }
  return {
    invoke,
    cancel: (requestId) => { transport.cancel('product', requestId) },
    async getSession() {
      return parseEmployeeSession(await invoke('auth.getSession'))
    },
    subscribe: listener => transport.subscribe('product', (event) => {
      if (typeof event === 'object' && event !== null && 'type' in event && typeof event.type === 'string') listener({ type: event.type,
        ...'payload' in event ? { payload: event.payload } : {} })
    }),
  }
}
