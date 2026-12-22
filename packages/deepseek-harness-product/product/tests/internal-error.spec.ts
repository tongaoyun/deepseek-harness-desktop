import { expect, it } from 'vitest'
import { ProductInternalError, productFailure } from '../src/errors.ts'

it('keeps the internal error code and cause in process but redacts both for users', () => {
  const cause = new Error('socket detail')
  const error = new ProductInternalError('internal detail', 'PRODUCT_UNAUTHENTICATED', { cause })
  expect(error).toMatchObject({ name: 'ProductInternalError', code: 'PRODUCT_UNAUTHENTICATED', cause })
  const failure = productFailure(error)
  expect(failure.code).toBe('PRODUCT_OPERATION_FAILED')
  expect(JSON.stringify(failure)).not.toContain('detail')
})
