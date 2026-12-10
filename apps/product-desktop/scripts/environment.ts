import { join } from 'node:path'

/** Select isolated Harness and Electron state directories for the official development launcher. */
export function productDevelopmentEnvironment(root: string, environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const directory = join(root, 'apps/desktop/.desktop-build/product-development')
  return {
    DSH_HOME: environment.DSH_PRODUCT_HOME ?? join(directory, 'home'),
    DSH_DESKTOP_USER_DATA_DIR: environment.DSH_PRODUCT_USER_DATA ?? join(directory, 'electron-user-data'),
  }
}
