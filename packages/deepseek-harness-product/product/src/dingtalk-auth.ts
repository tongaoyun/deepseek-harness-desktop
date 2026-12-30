import type { ProductSession } from './protocol.ts'
import { DeepSeekHarnessApiError } from './http-client.ts'
import { waitForProductOperation } from './operation.ts'
import { setTimeout as delay } from 'node:timers/promises'
import { ProductError, ProductInternalError } from './errors.ts'

/** Product bridge operations required by the DingTalk OAuth flow. */
export interface DingTalkAuthInvoker {
  invoke(method: 'auth.getSession' | 'auth.refresh' | 'auth.beginDingTalk' | 'auth.pollDingTalk', payload?: unknown, signal?: AbortSignal): Promise<unknown>
  getSession(): ProductSession
}

/** Validated browser authorization request returned by the server. */
class DingTalkAuthorization {
  readonly state: string
  readonly authorizationUrl: string

  constructor(state: string, authorizationUrl: string) {
    this.state = state
    this.authorizationUrl = authorizationUrl
    Object.freeze(this)
  }
}

/** Signals that one browser authorization attempt expired and may be started again. */
export class DingTalkAuthorizationTimeoutError extends ProductInternalError {
  constructor() {
    super('deepseek-harness DingTalk: authorization timed out', 'PRODUCT_TIMEOUT')
    this.name = 'DingTalkAuthorizationTimeoutError'
  }
}

/** The server no longer accepts the current authorization state. */
export class DingTalkAuthorizationInvalidError extends ProductInternalError {
  constructor() {
    super('DingTalk authorization is invalid', 'PRODUCT_INVALID_RESPONSE')
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Validate the OAuth state and normalize the browser URL before either desktop flow uses it.
 * @param value Authorization response from the product server.
 * @returns Only the fields needed for opening and polling the authorization.
 */
export function parseDingTalkAuthorization(value: unknown): DingTalkAuthorization {
  if (value instanceof DingTalkAuthorization) return value
  if (!record(value) || typeof value.state !== 'string' || value.state.length < 8
    || typeof value.authorizationUrl !== 'string') throw new ProductInternalError('deepseek-harness DingTalk: invalid authorization response', 'PRODUCT_INVALID_RESPONSE')
  const url = new URL(value.authorizationUrl)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !/(?:^|\.)dingtalk\.com$/u.test(url.hostname)) throw new ProductInternalError('deepseek-harness DingTalk: invalid authorization URL', 'PRODUCT_INVALID_RESPONSE')
  return new DingTalkAuthorization(value.state, url.href)
}

/**
 * Refresh an existing enterprise session or complete one browser-based OAuth attempt.
 * @param bridge - Product bridge used for session refresh and OAuth polling.
 * @param openExternal - Check the attempt signal after navigation and before opening the browser.
 * @param options - Complete sign-in timeout, polling interval and caller cancellation.
 * @returns The authenticated employee session.
 */
export async function ensureDingTalkSession(
  bridge: DingTalkAuthInvoker,
  openExternal: (url: string, signal: AbortSignal) => Promise<void>,
  options: { readonly timeoutMs?: number; readonly pollMs?: number; readonly signal?: AbortSignal } = {},
): Promise<ProductSession> {
  options.signal?.throwIfAborted()
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 120_000)
  const signal = AbortSignal.any([timeout, ...options.signal ? [options.signal] : []])
  try {
    const sessionBeforeRefresh = bridge.getSession()
    try { await bridge.invoke('auth.refresh', undefined, signal) } catch (error) {
      signal.throwIfAborted()
      const unauthorized = error instanceof DeepSeekHarnessApiError
        && error.status === 401 && error.code === 'EMPLOYEE_UNAUTHORIZED'
      const invalidated = sessionBeforeRefresh.authenticated && !bridge.getSession().authenticated
      if (!unauthorized && !invalidated) throw error
    }
    signal.throwIfAborted()
    if (bridge.getSession().authenticated) return bridge.getSession()
    const attempt = parseDingTalkAuthorization(await bridge.invoke('auth.beginDingTalk', undefined, signal))
    await waitForProductOperation(() => openExternal(attempt.authorizationUrl, signal), signal)
    for (;;) {
      await delay(options.pollMs ?? 1_500, undefined, { signal })
      let poll: unknown
      try {
        poll = await bridge.invoke('auth.pollDingTalk', { state: attempt.state }, signal)
      } catch (error) {
        signal.throwIfAborted()
        const transient = (error instanceof ProductError && error.code === 'PRODUCT_NETWORK_UNAVAILABLE')
          || (error instanceof DeepSeekHarnessApiError && (error.status >= 500 || error.status === 429))
        if (transient) continue
        throw error
      }
      signal.throwIfAborted()
      if (bridge.getSession().authenticated) return bridge.getSession()
      if (record(poll) && poll.status === 'invalid') throw new DingTalkAuthorizationInvalidError()
      if (record(poll) && poll.status === 'expired') throw new DingTalkAuthorizationTimeoutError()
    }
  } catch (error) {
    options.signal?.throwIfAborted()
    if (timeout.aborted) throw new DingTalkAuthorizationTimeoutError()
    throw error
  }
}
