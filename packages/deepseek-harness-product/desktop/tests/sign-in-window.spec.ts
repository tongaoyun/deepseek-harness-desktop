/** DingTalk sign-in window: isolation, navigation limits and closing. */
import type { BrowserWindow } from 'electron'
import { beforeEach, expect, it, vi } from 'vitest'
import { openSignIn, SIGN_IN_PREFERENCES } from '../src/sign-in-window.ts'

const callback = 'http://company.test/traefik/auth/callback'
const authorization = `https://login.dingtalk.com/oauth2/auth?redirect_uri=${encodeURIComponent(callback)}`
const fixture = await vi.hoisted(async () => {
  const { EventEmitter } = await import('node:events')
  class Window extends EventEmitter {
    destroyed = false
    webContents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler: vi.fn(), session: { setPermissionRequestHandler: vi.fn() } })
    loadURL = fixture.load
    constructor(readonly options?: Record<string, unknown>) { super(); fixture.opened.push(this) }
    isDestroyed(): boolean { return this.destroyed }
    destroy(): void { this.destroyed = true; this.emit('closed') }
  }
  const fixture = { Window, opened: [] as Window[],
    load: vi.fn(async (_url: string) => {}), openExternal: vi.fn(async (_url: string) => {}) }
  return fixture
})
vi.mock('electron', () => ({ BrowserWindow: fixture.Window, shell: { openExternal: fixture.openExternal } }))
beforeEach(() => { fixture.opened.length = 0; vi.clearAllMocks(); fixture.load.mockReset().mockResolvedValue() })

const live = new AbortController().signal

it('opens an isolated window and closes it without reporting a decline when released', async () => {
  const declined = vi.fn()
  const release = await openSignIn({ parent: undefined }, authorization, declined, live)
  const window = fixture.opened[0]!
  expect(window.options).toMatchObject({ webPreferences: SIGN_IN_PREFERENCES })
  expect(SIGN_IN_PREFERENCES.partition).not.toMatch(/^persist:/u)
  release()
  expect(window.destroyed).toBe(true)
  expect(declined).not.toHaveBeenCalled()
})

it.each([
  ['https://login.dingtalk.com/oauth2/challenge.htm', true, true],
  [`${callback}?code=1`, true, true],
  ['https://dingtalk.com.evil.test/', true, false],
  ['https://evildingtalk.com/', true, false],
  ['http://login.dingtalk.com/', true, false],
  ['http://company.test/traefik/other', true, false],
  ['https://frame.test/', false, true],
])('limits navigation to %s', async (url, isMainFrame, allowed) => {
  await openSignIn({ parent: undefined }, authorization, vi.fn(), live)
  for (const name of ['will-navigate', 'will-redirect']) {
    const preventDefault = vi.fn()
    fixture.opened[0]!.webContents.emit(name, { url, isMainFrame, preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(allowed ? 0 : 1)
  }
})

it('reports a refused or failed callback and a closed window', async () => {
  const declined = vi.fn()
  await openSignIn({ parent: undefined }, authorization, declined, live)
  const window = fixture.opened[0]!
  window.webContents.emit('did-navigate', {}, `${callback}?code=1`, 200)
  expect(declined).not.toHaveBeenCalled()
  window.webContents.emit('did-navigate', {}, `${callback}?error=access_denied`, 200)
  window.webContents.emit('did-navigate', {}, `${callback}?code=1`, 401)
  window.emit('closed')
  expect(declined).toHaveBeenCalledTimes(3)
})

it('grants only the local connection and opens other links in the system browser', async () => {
  await openSignIn({ parent: undefined }, authorization, vi.fn(), live)
  const contents = fixture.opened[0]!.webContents
  type Permit = (contents: unknown, name: string, reply: (granted: boolean) => void) => void
  const permit = contents.session.setPermissionRequestHandler.mock.calls[0]![0] as Permit
  const reply = vi.fn()
  for (const name of ['loopback-network', 'media']) permit(contents, name, reply)
  expect(reply.mock.calls).toEqual([[true], [false]])
  const open = contents.setWindowOpenHandler.mock.calls[0]![0] as (details: { url: string }) => unknown
  expect(open({ url: 'https://page.dingtalk.com/terms' })).toEqual({ action: 'deny' })
  expect(open({ url: 'file:///etc/passwd' })).toEqual({ action: 'deny' })
  expect(fixture.openExternal.mock.calls).toEqual([['https://page.dingtalk.com/terms']])
})

it('keeps the startup window open and stops listening after release', async () => {
  const declined = vi.fn()
  const startup = new fixture.Window()
  const release = await openSignIn({ startup: startup as unknown as BrowserWindow }, authorization, declined, live)
  release()
  startup.webContents.emit('did-navigate', {}, `${callback}?error=access_denied`, 200)
  expect(startup.destroyed).toBe(false)
  expect(declined).not.toHaveBeenCalled()
})

it('tolerates a replaced first navigation, closes after a load failure, and stops on cancellation', async () => {
  fixture.load.mockRejectedValueOnce(Object.assign(new Error('aborted'), { code: 'ERR_ABORTED' }))
  await expect(openSignIn({ parent: undefined }, authorization, vi.fn(), live)).resolves.toBeTypeOf('function')
  fixture.load.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'ERR_INTERNET_DISCONNECTED' }))
  await expect(openSignIn({ parent: undefined }, authorization, vi.fn(), live)).rejects.toMatchObject({ code: 'PRODUCT_NETWORK_UNAVAILABLE' })
  expect(fixture.opened[1]!.destroyed).toBe(true)
  const attempt = new AbortController()
  fixture.load.mockReturnValueOnce(new Promise(() => {}))
  const pending = openSignIn({ parent: undefined }, authorization, vi.fn(), attempt.signal)
  attempt.abort(new Error('signed out'))
  await expect(pending).rejects.toThrow('signed out')
  expect(fixture.opened[2]!.destroyed).toBe(true)
})
