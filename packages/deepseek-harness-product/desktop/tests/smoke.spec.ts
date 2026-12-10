import { describe, expect, it } from 'vitest'
import { invokeSmokeProduct } from '../src/smoke.ts'

describe('packaged runtime smoke product bridge', () => {
  it('fails closed when Host startup adds an unmodeled product operation', async () => {
    await expect(invokeSmokeProduct('library.entries.get')).rejects.toThrow(
      'desktop runtime: unexpected product operation library.entries.get',
    )
  })
})
