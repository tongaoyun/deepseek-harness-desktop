/** Correlated Host-to-main extension requests for product data. */

import { addAbortListener } from 'node:events'
import { randomUUID } from 'node:crypto'
import type { HostChannel } from '@deepseek-harness/product/host-channel'
import { ProductInternalError, ProductError, isProductFailure, type ProductFailure } from '@deepseek-harness/product/errors'
import type { ProductRuntimeMethod } from '@deepseek-harness/product/protocol'

const PRODUCT_REQUEST_TIMEOUT_MS = 60_000

interface ProductResultMessage {
  readonly type: 'result'
  readonly requestId: string
  readonly result?: unknown
  readonly failure?: ProductFailure
}

interface PendingRequest {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
  readonly abortListener: Disposable | undefined
}

/** Private product RPC client over the desktop channel. */
export class DeepSeekHarnessProductIpc {
  private readonly pending = new Map<string, PendingRequest>()
  private readonly unsubscribeClose: (() => void) | undefined
  private closed = false

  /** @param channel - Desktop channel, or undefined outside the product desktop. */
  constructor(private readonly channel: HostChannel | undefined) {
    this.unsubscribeClose = channel?.onClose?.(() => { this.close('Desktop channel closed') })
  }

  /** Request one allowlisted product operation from Electron main.
   * @param method - Product operation accepted by the main-process bridge.
   * @param payload - Operation input without credentials.
   * @param signal - Optional caller cancellation propagated to Electron main.
   * @param timeoutMs - Optional trusted operation deadline, at most 30 minutes.
   * @returns The main-process result.
   */
  invoke(method: ProductRuntimeMethod, payload?: unknown, signal?: AbortSignal, timeoutMs?: number): Promise<unknown> {
    if (timeoutMs !== undefined && (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 1_800_000)) {
      return Promise.reject(new ProductError('LIBRARY_REQUEST_INVALID', 'Invalid file request timeout', false))
    }
    if (this.closed || this.channel?.connected !== true) {
      return Promise.reject(new ProductInternalError('deepseek-harness product: Electron main is unavailable', 'PRODUCT_UNAVAILABLE'))
    }
    if (signal?.aborted === true) {
      return Promise.reject(signal.reason instanceof Error ? signal.reason : new ProductInternalError('deepseek-harness product: request cancelled', 'PRODUCT_CANCELLED'))
    }
    const requestId = randomUUID()
    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.failRequest(requestId, new ProductInternalError(`deepseek-harness product: ${method} timed out`, 'PRODUCT_TIMEOUT'), true)
      }, timeoutMs ?? PRODUCT_REQUEST_TIMEOUT_MS)
      timer.unref()
      const abortListener = signal === undefined ? undefined : addAbortListener(signal, () => {
        this.failRequest(requestId, signal.reason instanceof Error ? signal.reason : new ProductInternalError('deepseek-harness product: request cancelled', 'PRODUCT_CANCELLED'), true)
      })
      this.pending.set(requestId, { resolve, reject, timer, abortListener })
      try {
        this.channel?.send({ type: 'invoke', requestId, method, payload }, (error) => {
          if (error !== null) this.failRequest(requestId, error)
        })
      } catch (error) { this.failRequest(requestId, error instanceof Error ? error : new ProductInternalError(String(error), 'PRODUCT_TRANSPORT_FAILED')) }
    })
  }

  /** Settle a correlated response received by the Host process.
   * @param message - Candidate parent-process message.
   * @returns Whether this client consumed the message.
   */
  handle(message: unknown): boolean {
    if (!isProductResultMessage(message)) return false
    const pending = this.takeRequest(message.requestId)
    if (pending === undefined) return true
    if (message.failure === undefined) pending.resolve(message.result)
    else {
      const { code, message: text, retryable, resources } = message.failure
      pending.reject(new ProductError(code, text, retryable, resources))
    }
    return true
  }

  /** Reject every outstanding request and prevent new work.
   * @param reason - Lifecycle reason reported to pending callers.
   */
  close(reason = 'Host stopped'): void {
    if (this.closed) return
    this.closed = true
    this.unsubscribeClose?.()
    for (const requestId of this.pending.keys()) {
      this.failRequest(requestId, new ProductInternalError(`deepseek-harness product: ${reason}`, 'PRODUCT_TRANSPORT_FAILED'), true)
    }
  }

  private takeRequest(requestId: string): PendingRequest | undefined {
    const pending = this.pending.get(requestId)
    if (pending !== undefined) {
      this.pending.delete(requestId)
      clearTimeout(pending.timer)
      pending.abortListener?.[Symbol.dispose]()
    }
    return pending
  }

  private failRequest(requestId: string, error: Error, cancel = false): void {
    const pending = this.takeRequest(requestId)
    if (pending === undefined) return
    pending.reject(error)
    if (cancel) this.cancel(requestId)
  }

  private cancel(requestId: string): void {
    // Cancellation is advisory; a closed channel cannot undo local settlement.
    try { this.channel?.send({ type: 'cancel', requestId }) } catch (_error) { /* The caller already settled. */ }
  }
}

function isProductResultMessage(value: unknown): value is ProductResultMessage {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const candidate = value as Record<string, unknown>
  return candidate.type === 'result'
    && typeof candidate.requestId === 'string'
    && candidate.requestId.length >= 8
    && candidate.requestId.length <= 128
    && (candidate.failure === undefined || isProductFailure(candidate.failure))
}
