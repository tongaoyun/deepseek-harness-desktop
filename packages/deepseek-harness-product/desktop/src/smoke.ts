import type { ProductRuntimeMethod } from '@deepseek-harness/product/protocol'

/** Fail closed if profile startup requests an employee operation without credentials. */
export function invokeSmokeProduct(method: ProductRuntimeMethod): Promise<unknown> {
  return Promise.reject(new Error(`desktop runtime: unexpected product operation ${method}`))
}
