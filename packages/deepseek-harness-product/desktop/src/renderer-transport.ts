/** Bounded renderer requests carrying structured failures across the isolated-world bridge. */
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { ProductInternalError, isProductFailure, type ProductFailure } from '@deepseek-harness/product/errors'

/** Structured reply retained across Electron's isolated-world bridge. */
export type ProductResponse = { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly failure: ProductFailure }

/** Carry structured replies through preload; callers decode failures in their own world.
 * @param invoke - Main-process transport.
 * @param cancel - Cancellation routed to the same request identity.
 * @param method - Product operation name.
 * @param payload - Operation input.
 * @param requestId - Caller identity, or a generated UUID.
 * @param timeoutMs - Caller deadline in milliseconds, from 1 to 1800000; defaults to 60000.
 * @returns Validated success or public failure; timeout cancels and returns a retryable failure.
 */
export async function invokeProductOperation(
  invoke: (method: string, payload: unknown, requestId: string) => Promise<unknown>,
  cancel: (requestId: string) => void,
  method: string, payload?: unknown, requestId: string = randomUUID(), timeoutMs = 60_000,
): Promise<ProductResponse> {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 1_800_000) throw new ProductInternalError('Invalid product request timeout', 'PRODUCT_INVALID_REQUEST')
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const response = await Promise.race([invoke(method, payload, requestId), new Promise<ProductResponse>((resolve) => {
      timer = setTimeout(() => {
        cancel(requestId)
        resolve({ ok: false, failure: { code: 'PRODUCT_REQUEST_TIMEOUT', message: 'Product request timed out',
          retryable: true, resources: [] } })
      }, timeoutMs)
    })])
    if (typeof response !== 'object' || response === null || !('ok' in response)) throw new ProductInternalError('Invalid product response', 'PRODUCT_INVALID_RESPONSE')
    if (response.ok === true && 'result' in response) return { ok: true, result: response.result }
    if (response.ok === false && 'failure' in response && isProductFailure(response.failure)) return { ok: false, failure: response.failure }
    throw new ProductInternalError('Invalid product response', 'PRODUCT_INVALID_RESPONSE')
  } finally { clearTimeout(timer) }
}
