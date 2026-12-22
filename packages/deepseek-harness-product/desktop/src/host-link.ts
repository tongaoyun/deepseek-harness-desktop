/** Correlated operations between the Electron main process and the product plugin in the Host. */
import { HostChannelServer } from '@deepseek-harness/product/host-channel'
import { ProductInternalError, ProductError, isProductFailure, productFailure } from '@deepseek-harness/product/errors'

interface PendingRequest {
  readonly resolve: (value: unknown) => void
  readonly reject: (error: Error) => void
}

/** Owns the Host channel, outgoing deadlines and cancellation of incoming work. */
export class HostLink {
  readonly #channel: HostChannelServer
  readonly #outgoing = new Map<number, PendingRequest>()
  readonly #incoming = new Map<string, AbortController>()
  #sequence = 0

  /** @param invoke - Product operation requested by the Host. */
  constructor(private readonly invoke: (method: unknown, payload: unknown, signal: AbortSignal) => Promise<unknown>) {
    this.#channel = new HostChannelServer((message) => { this.#receive(message) }, () => { this.#disconnect() })
  }

  /** Start listening.
   * @returns Launch variables for the Host.
   */
  listen(): Promise<Record<string, string>> { return this.#channel.listen() }

  /** Run one operation in the Host.
   * @param method - Product runtime operation.
   * @param payload - Operation input.
   * @param signal - Caller cancellation forwarded to the Host.
   * @param timeoutMs - Deadline, 1 to 1800000 milliseconds; defaults to 60000.
   * @returns Operation result; rejects when the Host is absent, stops or misses the deadline.
   */
  async request(method: string, payload?: unknown, signal?: AbortSignal, timeoutMs = 60_000): Promise<unknown> {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 1_800_000) throw new ProductInternalError('Invalid Host request timeout', 'PRODUCT_INVALID_REQUEST')
    signal?.throwIfAborted()
    if (!this.#channel.connected) throw new ProductInternalError('Desktop Host is unavailable', 'PRODUCT_UNAVAILABLE')
    const requestId = ++this.#sequence
    const { promise, resolve, reject } = Promise.withResolvers<unknown>()
    this.#outgoing.set(requestId, { resolve, reject })
    const cancel = (reason: Error): void => {
      this.#channel.send({ type: 'control-cancel', requestId })
      reject(reason)
    }
    const abort = (): void => {
      const reason: unknown = signal?.reason
      cancel(reason instanceof Error ? reason : new ProductInternalError('Host request cancelled', 'PRODUCT_CANCELLED'))
    }
    const timer = setTimeout(() => { cancel(new ProductInternalError('Host request timed out', 'PRODUCT_TIMEOUT')) }, timeoutMs)
    signal?.addEventListener('abort', abort, { once: true })
    this.#channel.send({ type: 'control', requestId, method, payload }, (error) => { if (error !== null) reject(error) })
    try { return await promise } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      this.#outgoing.delete(requestId)
    }
  }

  /** Cancel all work and disconnect the Host. */
  async close(): Promise<void> {
    this.#disconnect()
    await this.#channel.close()
  }

  #receive(message: unknown): void {
    if (typeof message !== 'object' || message === null || !('type' in message) || !('requestId' in message)) return
    const { type, requestId } = message
    if (type === 'control-result' && typeof requestId === 'number') {
      const pending = this.#outgoing.get(requestId)
      if (!('failure' in message) || message.failure === undefined) pending?.resolve('result' in message ? message.result : undefined)
      else if (isProductFailure(message.failure)) {
        const { code, message: text, retryable, resources } = message.failure
        pending?.reject(new ProductError(code, text, retryable, resources))
      } else pending?.reject(new ProductInternalError('Invalid Host response', 'PRODUCT_INVALID_RESPONSE'))
      return
    }
    if (typeof requestId !== 'string') return
    if (type === 'cancel') { this.#incoming.get(requestId)?.abort(new ProductInternalError('Host request cancelled', 'PRODUCT_CANCELLED')); return }
    if (type !== 'invoke' || !('method' in message) || this.#incoming.has(requestId)) return
    const controller = new AbortController()
    this.#incoming.set(requestId, controller)
    void this.invoke(message.method, 'payload' in message ? message.payload : undefined, controller.signal)
      .then(result => ({ type: 'result', requestId, result }),
        (error: unknown) => ({ type: 'result', requestId, failure: productFailure(error) }))
      .then((response) => {
        this.#incoming.delete(requestId)
        this.#channel.send(response)
      })
  }

  #disconnect(): void {
    for (const controller of this.#incoming.values()) controller.abort(new ProductInternalError('Desktop Host stopped', 'PRODUCT_CLOSED'))
    this.#incoming.clear()
    for (const pending of this.#outgoing.values()) pending.reject(new ProductInternalError('Desktop Host stopped', 'PRODUCT_CLOSED'))
  }
}
