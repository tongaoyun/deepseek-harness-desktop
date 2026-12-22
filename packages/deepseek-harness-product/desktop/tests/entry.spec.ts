/** Product desktop entry: window hand-over to the official shell and shutdown order. */
import { setImmediate } from 'node:timers/promises'
import { beforeEach, expect, it, vi } from 'vitest'
import { start } from '../src/index.ts'

const fixture = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  return { app: Object.assign(new EventEmitter(), { quit: vi.fn() }),
    closeExtension: vi.fn(async () => {}), closeHost: vi.fn(async () => {}) }
})
vi.mock('electron', () => ({
  app: fixture.app, BrowserWindow: { getAllWindows: () => [] }, ipcMain: { on: vi.fn(), handle: vi.fn() },
  Menu: { setApplicationMenu: vi.fn() }, MenuItem: vi.fn(),
  session: { defaultSession: { registerPreloadScript: vi.fn() } },
}))
vi.mock('../src/product-extension.ts', () => ({ createExtension: () => ({
  subscribe: vi.fn(), focus: vi.fn(), close: fixture.closeExtension, prepareHost: async () => ({}),
}) }))
vi.mock('../src/host-link.ts', () => ({ HostLink: class { listen = async () => ({}); close = fixture.closeHost } }))

beforeEach(() => { fixture.app.removeAllListeners(); vi.clearAllMocks() })

it('cleans up once and requests the final quit after the prevented event returned', async () => {
  await start({ directory: '/profile', installAnchor: '/dsh/package.json' })
  const preventDefault = vi.fn()
  fixture.app.emit('will-quit', { preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
  for (let turn = 0; turn < 20; turn++) await Promise.resolve()
  expect(fixture.app.quit).not.toHaveBeenCalled()
  await setImmediate()
  expect(fixture.app.quit).toHaveBeenCalledOnce()
  fixture.app.emit('will-quit', { preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
  expect(fixture.closeExtension).toHaveBeenCalledOnce()
  expect(fixture.closeHost).toHaveBeenCalledOnce()
})
