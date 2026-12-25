/** Company update entry in the official menus. */
import { readFileSync } from 'node:fs'
import { Menu, type MenuItemConstructorOptions } from 'electron'
import { expect, it, vi } from 'vitest'
import { replaceUpdateMenu } from '../src/updates.ts'

vi.mock('electron', () => ({ app: {}, BrowserWindow: {}, dialog: {}, shell: {}, MenuItem: vi.fn(), Menu: { buildFromTemplate: (template: unknown) => template } }))

it('routes every official update item to company downloads and leaves other items unchanged', () => {
  const labels = [...readFileSync(new URL('../../../../apps/desktop/src/locale.ts', import.meta.url), 'utf8')
    .matchAll(/^ {2}checkUpdatesMenu: '(.+)',$/gmu)].map(match => match[1]!)
  expect(labels.length).toBeGreaterThan(1)
  const check = vi.fn()
  const official = vi.fn()
  replaceUpdateMenu(check)
  for (const label of labels) {
    const items = (): MenuItemConstructorOptions[] => [{ label: 'About', click: official }, { label, click: official }]
    // macOS nests the items in the application menu; Windows builds them directly for a popup.
    const nested = Menu.buildFromTemplate([{ label: 'App', submenu: items() }]) as unknown as { submenu: { click(): void }[] }[]
    const popup = Menu.buildFromTemplate(items()) as unknown as { click(): void }[]
    for (const built of [nested[0]!.submenu, popup]) {
      check.mockClear(); official.mockClear()
      built[1]!.click()
      expect(check).toHaveBeenCalledOnce()
      expect(official).not.toHaveBeenCalled()
      built[0]!.click()
      expect(official).toHaveBeenCalledOnce()
    }
  }
})
