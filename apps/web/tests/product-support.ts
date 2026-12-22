/** Synthetic employee access for product browser tests using real native Remote services. */
import type { Browser, Locator, Page } from 'playwright'
import { join } from 'node:path'
import { expect } from 'vitest'
import { newEnglishPage, REPO_ROOT } from './support.ts'

/** Product interface bundle, enabled the way the desktop profile selects it. */
export const PRODUCT_UI_PACKAGES = [{ dir: join(REPO_ROOT, 'packages/extensions/ui-deepseek-harness-product'), enabled: true }]
/** Product interface and expert bundles; expert settings stay editable above them. */
export const PRODUCT_PACKAGES = [...PRODUCT_UI_PACKAGES, { dir: join(REPO_ROOT, 'packages/deepseek-harness-product/experts'), enabled: true }]

/** Open an English product test page with a credential-free employee session.
 * @param browser Browser owning the isolated page.
 * @param height Initial viewport height.
 * @returns Page authorized for product navigation; unexpected desktop operations fail.
 */
export async function newEmployeePage(browser: Browser, height = 1000): Promise<Page> {
  const page = await newEnglishPage(browser, height)
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, 'deepseekHarnessProduct', { value: {
      invoke: async (method: string) => {
        if (method !== 'auth.getSession')
          throw new Error(`Unexpected employee operation: ${method}`)
        return { ok: true, result: { authenticated: true, employeeId: 'product-reviewer', displayName: 'Product reviewer' } }
      },
      cancel: () => {}, subscribe: () => () => {},
    } })
  })
  return page
}

/** Check the full control against viewport and ancestor scroll clipping.
 * @param control Visible product control, sampled without scrolling it into view.
 * @returns Whether its bounds fit all clipping ancestors and the viewport.
 */
export function controlIsUnclipped(control: Locator): Promise<boolean> {
  return control.evaluate((node) => {
    const rect = node.getBoundingClientRect()
    for (let parent = node.parentElement; parent; parent = parent.parentElement) {
      const style = getComputedStyle(parent), bounds = parent.getBoundingClientRect()
      if (/auto|scroll|hidden|clip/.test(style.overflowY) && (rect.top < bounds.top || rect.bottom > bounds.bottom)) return false
      if (/auto|scroll|hidden|clip/.test(style.overflowX) && (rect.left < bounds.left || rect.right > bounds.right)) return false
    }
    return rect.top >= 0 && rect.bottom <= innerHeight && rect.left >= 0 && rect.right <= innerWidth
  })
}

/** Wait until the first composer takes its automatic focus, which would otherwise close a dialog's path editor.
 * @param page Loaded product page.
 */
export async function waitForInitialComposer(page: Page): Promise<void> {
  await expect.poll(() => page.locator('[data-composer-input][contenteditable="true"]').evaluateAll(nodes =>
    nodes.some(node => node === document.activeElement)), { timeout: 10_000 }).toBe(true)
}
