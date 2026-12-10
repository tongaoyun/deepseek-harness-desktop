import { addAbortListener } from 'node:events'

/** Wait for a product operation while the caller is active.
 * @param start Starts the asynchronous operation.
 * @param signal Optional caller lifetime.
 * @returns The operation result while the caller is active.
 */
export function waitForProductOperation<T>(start: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted()
  if (!signal) return start()
  return wait(start, signal)
}

async function wait<T>(start: () => Promise<T>, signal: AbortSignal): Promise<T> {
  const cancelled = Promise.withResolvers<never>()
  using _listener = addAbortListener(signal, () => { cancelled.reject(signal.reason) })
  const operation = new Promise<T>((resolve) => { resolve(start()) })
  const value = await Promise.race([cancelled.promise, operation])
  signal.throwIfAborted()
  return value
}
