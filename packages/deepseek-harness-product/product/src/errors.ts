import { HarnessError } from '@deepseek-ai/dsh-error'

/** Serializable product failures across renderer, main, Host, and remote boundaries. */
export interface ProductFailure {
  readonly code: string
  readonly message: string
  readonly retryable: boolean
  readonly resources: readonly { readonly kind: string; readonly id: string }[]
}

/** Product diagnostic retaining private causes and a serializable public failure. */
export class ProductError extends HarnessError implements ProductFailure {
  constructor(code: string, message: string, readonly retryable = false,
    readonly resources: ProductFailure['resources'] = [],
    options?: ErrorOptions) {
    super(message, code, options)
  }
  /** Credential-free diagnostic for IPC and HTTP consumers. */
  get publicFailure(): ProductFailure {
    return { code: this.code, message: this.message, retryable: this.retryable, resources: this.resources }
  }
}

/** Every private product failure class. */
export const PRODUCT_INTERNAL_ERROR_CODES = [
  'PRODUCT_CANCELLED',
  'PRODUCT_CLOSED',
  'PRODUCT_CONFLICT',
  'PRODUCT_INVALID_CONFIG',
  'PRODUCT_INVALID_CONTENT',
  'PRODUCT_INVALID_REQUEST',
  'PRODUCT_INVALID_RESPONSE',
  'PRODUCT_LIMIT_REACHED',
  'PRODUCT_MODEL_ACCESS_DENIED',
  'PRODUCT_PERMISSION_DENIED',
  'PRODUCT_STALE_SESSION',
  'PRODUCT_STALE_STATE',
  'PRODUCT_TIMEOUT',
  'PRODUCT_TRANSPORT_FAILED',
  'PRODUCT_UNAUTHENTICATED',
  'PRODUCT_UNAVAILABLE',
  'PRODUCT_UNSUPPORTED_OPERATION',
] as const

/** One private product failure code. */
export type ProductInternalErrorCode = typeof PRODUCT_INTERNAL_ERROR_CODES[number]

/** Private product failure; {@link productFailure} redacts it before it crosses a process or HTTP interface. */
export class ProductInternalError extends HarnessError {
  declare readonly code: ProductInternalErrorCode

  constructor(message: string, code: ProductInternalErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'ProductInternalError'
  }
}

/** Publish a known failure, or redact an unknown local exception.
 * @param error - Local or remote operation failure.
 * @returns Public diagnostic without private exception details.
 */
export function productFailure(error: unknown): ProductFailure {
  if (isProductFailure(error)) return { code: error.code, message: error.message, retryable: error.retryable, resources: error.resources }
  return { code: 'PRODUCT_OPERATION_FAILED', message: 'Product operation failed',
    retryable: true, resources: [] }
}

/** Validate published failures at process and HTTP interfaces.
 * @param value - Untrusted response or error.
 * @returns Whether it contains the complete public diagnostic fields.
 */
export function isProductFailure(value: unknown): value is ProductFailure {
  return typeof value === 'object' && value !== null && 'code' in value && typeof value.code === 'string'
    && 'message' in value && typeof value.message === 'string' && 'retryable' in value && typeof value.retryable === 'boolean'
    && 'resources' in value && Array.isArray(value.resources) && value.resources.every((resource: unknown) =>
    typeof resource === 'object' && resource !== null && 'kind' in resource && typeof resource.kind === 'string'
      && 'id' in resource && typeof resource.id === 'string')
}
