/** Company update entry in the official menus. */
import { readFileSync } from 'node:fs'
import { Menu, type MenuItemConstructorOptions } from 'electron'
import { expect, it, vi } from 'vitest'
import { isNewer, latestSchema, replaceUpdateMenu } from '../src/updates.ts'

it.each([
  ['0.4.0', '0.4.0-rc.1.20261228.1.1', true],
  ['0.4.0-rc.2', '0.4.0', false],
  ['0.4.0', '0.4.0', false],
  ['0.4.0', '0.4.1', false],
  ['0.4.0-rc.1', '0.4.0-beta.9', true],
  ['0.4.0-beta.1', '0.4.0-alpha.9', true],
  ['0.4.1-test.20261228.10.1', '0.4.1-test.20261228.9.1', true],
  ['0.4.0', 'unknown', false],
] as const)('compares feed %s with installed %s', (version, current, expected) => {
  expect(isNewer(latestSchema.parse({ version }).version, current)).toBe(expected)
})

it.each(['v0.4.0', '0.4.0-rc.01', '0.4.0/extra', '0.04.0'])('rejects malformed feed %s', (version) => {
  expect(latestSchema.safeParse({ version }).success).toBe(false)
})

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
