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
      setWindowOpenHandler: vi.fn(),
      session: { clearStorageData: vi.fn(async () => {}), setPermissionRequestHandler: vi.fn(), fetch: fixture.confirm } })
    loadURL = fixture.load
    constructor(readonly options?: Record<string, unknown>) { super(); fixture.opened.push(this) }
    hide = vi.fn()
    isDestroyed(): boolean { return this.destroyed }
    destroy(): void { this.destroyed = true; this.emit('closed') }
  }
  const fixture = { Window, opened: [] as Window[],
    confirm: vi.fn(async (_url: string, _init?: { signal: AbortSignal }) => ({ ok: true })),
    load: vi.fn(async (_url: string) => {}), openExternal: vi.fn(async (_url: string) => {}) }
  return fixture
})
vi.mock('electron', () => ({ BrowserWindow: fixture.Window, shell: { openExternal: fixture.openExternal } }))
beforeEach(() => {
  fixture.opened.length = 0
  vi.clearAllMocks()
  fixture.load.mockReset().mockResolvedValue()
  fixture.confirm.mockReset().mockResolvedValue({ ok: true })
})

const handlers = () => ({ returned: vi.fn(), declined: vi.fn() })
const live = new AbortController().signal

it('opens an isolated window and closes it without reporting a decline when released', async () => {
  const events = handlers()
  const release = await openSignIn({ parent: undefined }, authorization, events, live)
  const window = fixture.opened[0]!
  expect(window.options).toMatchObject({ webPreferences: SIGN_IN_PREFERENCES })
  expect(SIGN_IN_PREFERENCES.partition).not.toMatch(/^persist:/u)
  release()
  expect(window.destroyed).toBe(true)
  expect(events.declined).not.toHaveBeenCalled()
})

it.each([
  ['https://login.dingtalk.com/oauth2/challenge.htm', true, true],
  ['https://dingtalk.com.evil.test/', true, false],
  ['https://evildingtalk.com/', true, false],
  ['http://login.dingtalk.com/', true, false],
  ['http://company.test/traefik/other', true, false],
  ['https://frame.test/', false, true],
])('limits navigation to %s', async (url, isMainFrame, allowed) => {
  await openSignIn({ parent: undefined }, authorization, handlers(), live)
  for (const name of ['will-navigate', 'will-redirect']) {
    const preventDefault = vi.fn()
    fixture.opened[0]!.webContents.emit(name, { url, isMainFrame, preventDefault })
    expect(preventDefault).toHaveBeenCalledTimes(allowed ? 0 : 1)
  }
})

const back = (window: InstanceType<typeof fixture.Window>, query: string) => {
  const preventDefault = vi.fn()
  window.webContents.emit('will-redirect', { url: `${callback}?${query}`, isMainFrame: true, preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
}

it('confirms the callback in the background without showing its page', async () => {
  const events = handlers()
  await openSignIn({ parent: undefined }, authorization, events, live)
  const window = fixture.opened[0]!
  back(window, 'code=1')
  expect(window.hide).toHaveBeenCalledOnce()
  expect(events.returned).toHaveBeenCalledOnce()
  expect(fixture.confirm).toHaveBeenCalledWith(`${callback}?code=1`, { redirect: 'error', signal: expect.any(AbortSignal) as AbortSignal })
  await new Promise(setImmediate)
  expect(events.declined).not.toHaveBeenCalled()
})

it('keeps confirming when DingTalk returns before the page has loaded', async () => {
  const events = handlers()
  fixture.load.mockImplementationOnce(async () => {
    back(fixture.opened[0]!, 'code=1')
    throw Object.assign(new Error('blocked'), { code: 'ERR_FAILED' })
  })
  await expect(openSignIn({ parent: undefined }, authorization, events, live)).resolves.toBeTypeOf('function')
  expect(events.returned).toHaveBeenCalledOnce()
  expect(fixture.opened[0]!.destroyed).toBe(false)
})

it('sends a repeated callback only once', async () => {
  const events = handlers()
  await openSignIn({ parent: undefined }, authorization, events, live)
  back(fixture.opened[0]!, 'code=1')
  fixture.confirm.mockResolvedValue({ ok: false })
  back(fixture.opened[0]!, 'code=1')
  await new Promise(setImmediate)
  expect(fixture.confirm).toHaveBeenCalledOnce()
  expect(events.returned).toHaveBeenCalledOnce()
  expect(events.declined).not.toHaveBeenCalled()
})

it.each([
  ['refused', 'error=access_denied', async () => ({ ok: true })],
  ['rejected', 'code=1', async () => ({ ok: false })],
  ['unreachable', 'code=1', async () => { throw new Error('offline') }],
])('reports a %s callback', async (_name, query, confirm) => {
  const events = handlers()
  fixture.confirm.mockImplementationOnce(confirm)
  await openSignIn({ parent: undefined }, authorization, events, live)
  back(fixture.opened[0]!, query)
  await vi.waitFor(() => { expect(events.declined).toHaveBeenCalledOnce() })
})

it('reports a closed window', async () => {
  const events = handlers()
  await openSignIn({ parent: undefined }, authorization, events, live)
  fixture.opened[0]!.emit('closed')
  expect(events.declined).toHaveBeenCalledOnce()
})

it('grants only the local connection and opens other links in the system browser', async () => {
  await openSignIn({ parent: undefined }, authorization, handlers(), live)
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
  const events = handlers()
  const startup = new fixture.Window()
  const release = await openSignIn({ startup: startup as unknown as BrowserWindow }, authorization, events, live)
  back(startup, 'error=access_denied')
  release()
  startup.webContents.emit('will-redirect', { url: `${callback}?code=1`, isMainFrame: true, preventDefault: vi.fn() })
  await new Promise(setImmediate)
  expect(startup.hide).not.toHaveBeenCalled()
  expect(events.returned).toHaveBeenCalledOnce()
  expect(startup.destroyed).toBe(false)
  expect(events.declined).not.toHaveBeenCalled()
})

it('tolerates a replaced first navigation, closes after a load failure, and stops on cancellation', async () => {
  fixture.load.mockRejectedValueOnce(Object.assign(new Error('aborted'), { code: 'ERR_ABORTED' }))
  await expect(openSignIn({ parent: undefined }, authorization, handlers(), live)).resolves.toBeTypeOf('function')
  fixture.load.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'ERR_INTERNET_DISCONNECTED' }))
  await expect(openSignIn({ parent: undefined }, authorization, handlers(), live)).rejects.toMatchObject({ code: 'PRODUCT_NETWORK_UNAVAILABLE' })
  expect(fixture.opened[1]!.destroyed).toBe(true)
  const attempt = new AbortController()
  fixture.load.mockReturnValueOnce(new Promise(() => {}))
  const pending = openSignIn({ parent: undefined }, authorization, handlers(), attempt.signal)
  attempt.abort(new Error('signed out'))
  await expect(pending).rejects.toThrow('signed out')
  expect(fixture.opened[2]!.destroyed).toBe(true)
})

it('clears the reused login partition before each navigation', async () => {
  const startup = new fixture.Window()
  const clear = startup.webContents.session.clearStorageData
  for (let i = 0; i < 2; i++) {
    const release = await openSignIn({ startup: startup as unknown as BrowserWindow }, authorization, handlers(), live)
    expect(clear.mock.invocationCallOrder[i]).toBeLessThan(fixture.load.mock.invocationCallOrder[i]!)
    release()
  }
})
