import { join } from 'node:path'
import { expect, it } from 'vitest'
import { productDevelopmentEnvironment } from '../scripts/environment.ts'

it('isolates product development state from inherited desktop paths', () => {
  expect(productDevelopmentEnvironment('/workspace', {
    DSH_HOME: '/official/home', DSH_DESKTOP_USER_DATA_DIR: '/official/user-data',
  })).toEqual({
    DSH_HOME: join('/workspace', 'apps/desktop/.desktop-build/product-development/home'),
    DSH_DESKTOP_USER_DATA_DIR: join('/workspace', 'apps/desktop/.desktop-build/product-development/electron-user-data'),
  })
})

it('passes explicit product directories to the official launcher', () => {
  expect(productDevelopmentEnvironment('/workspace', {
    DSH_PRODUCT_HOME: '/product/home', DSH_PRODUCT_USER_DATA: '/product/user-data',
  })).toEqual({ DSH_HOME: '/product/home', DSH_DESKTOP_USER_DATA_DIR: '/product/user-data' })
})
