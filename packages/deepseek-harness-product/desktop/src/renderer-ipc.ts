/** Names shared by the product preload script and its main-process handlers. */
export const PRODUCT_IPC = {
  invoke: 'deepseek-harness-product:invoke',
  cancel: 'deepseek-harness-product:cancel',
  event: 'deepseek-harness-product:event',
} as const

/** Origin of the official desktop application document. */
const APPLICATION_ORIGIN = 'dsh-app://app'

/** Match a document URL against the official application origin.
 * @param url - Document URL.
 * @returns Whether product operations may be exposed to it.
 */
export function isApplicationUrl(url: string): boolean {
  return url === APPLICATION_ORIGIN || url.startsWith(`${APPLICATION_ORIGIN}/`)
}
