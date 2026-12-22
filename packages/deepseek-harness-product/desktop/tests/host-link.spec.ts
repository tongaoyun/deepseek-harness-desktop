/** Real socket exchange between the main-process link and the Host-side channel. */
import { connect } from 'node:net'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { HOST_CHANNEL_ENV, hostChannel, type HostChannel } from '@deepseek-harness/product/host-channel'
import { HostLink } from '../src/host-link.ts'

afterEach(() => { Reflect.deleteProperty(globalThis, Symbol.for('deepseek-harness.product.host-channel')) })

async function connected(invoke: ConstructorParameters<typeof HostLink>[0] = async () => undefined) {
  const link = new HostLink(invoke)
  onTestFinished(() => link.close())
  const environment = await link.listen()
  vi.stubEnv(HOST_CHANNEL_ENV, environment[HOST_CHANNEL_ENV])
  const channel = hostChannel()!
  return { link, channel, environment }
}

type Request = { type: string; requestId: number; method: string; payload: unknown }

function answer(channel: HostChannel, reply: (message: Request) => object | undefined) {
  return channel.subscribe((message) => {
    const response = reply(message as Parameters<typeof reply>[0])
    if (response !== undefined) channel.send(response)
  })
}

it('carries binary results, public failures and cancellation in both directions', async () => {
  const cancelled = Promise.withResolvers<undefined>()
  const { link, channel } = await connected(async (method, payload, signal) => {
    if (method === 'read') return { data: new Uint8Array([1, 2, 3]), payload }
    if (method === 'wait') {
      signal.addEventListener('abort', () => { cancelled.resolve(undefined) })
      return new Promise(() => {})
    }
    throw new Error('private diagnostic')
  })
  const results: unknown[] = []
  const received = vi.fn((message: unknown) => { results.push(message) })
  channel.subscribe(received)
  channel.send({ type: 'invoke', requestId: 'request-1', method: 'read', payload: { id: 'a' } })
  await vi.waitFor(() => { expect(results).toHaveLength(1) })
  expect(results[0]).toEqual({ type: 'result', requestId: 'request-1', result: { data: new Uint8Array([1, 2, 3]), payload: { id: 'a' } } })
  channel.send({ type: 'invoke', requestId: 'request-2', method: 'fail' })
  await vi.waitFor(() => { expect(results).toHaveLength(2) })
  expect(results[1]).toMatchObject({ failure: { code: 'PRODUCT_OPERATION_FAILED' } })
  expect(JSON.stringify(results[1])).not.toContain('private diagnostic')
  channel.send({ type: 'invoke', requestId: 'request-3', method: 'wait' })
  channel.send({ type: 'cancel', requestId: 'request-3' })
  await cancelled.promise

  const large = Buffer.alloc(3 * 1024 * 1024, 7)
  const stop = answer(channel, message => message.type === 'control'
    ? { type: 'control-result', requestId: message.requestId, result: message.payload } : undefined)
  const echoed = await link.request('render', large) as Uint8Array
  expect(Buffer.compare(Buffer.from(echoed), large)).toBe(0)
  stop()
  answer(channel, message => message.type === 'control' ? { type: 'control-result', requestId: message.requestId,
    failure: { code: 'LIBRARY_FILE_INVALID', message: 'Invalid', retryable: false, resources: [] } } : undefined)
  await expect(link.request('render')).rejects.toMatchObject({ code: 'LIBRARY_FILE_INVALID', retryable: false })
})

it('forwards caller cancellation and deadlines, and rejects work when the Host stops', async () => {
  const { link, channel } = await connected()
  const messages: { type: string }[] = []
  channel.subscribe((message) => { messages.push(message as { type: string }) })
  channel.send({ type: 'ready', requestId: 0 })
  await vi.waitFor(async () => { await expect(link.request('probe', undefined, undefined, 1)).rejects.toThrow('timed out') })
  const owner = new AbortController()
  const pending = expect(link.request('render', undefined, owner.signal)).rejects.toThrow('Caller stopped')
  owner.abort(new Error('Caller stopped'))
  await pending
  await vi.waitFor(() => { expect(messages.at(-1)).toMatchObject({ type: 'control-cancel' }) })
  await expect(link.request('render', undefined, undefined, 0)).rejects.toThrow('Invalid Host request timeout')
  const stopped = expect(link.request('render')).rejects.toThrow('Desktop Host stopped')
  await link.close()
  await stopped
  await expect(link.request('render')).rejects.toThrow('closed')
})

it('removes the credential from the Host environment and refuses other connections', async () => {
  const { link, channel, environment } = await connected()
  expect(process.env[HOST_CHANNEL_ENV]).toBeUndefined()
  expect(hostChannel()).toBe(channel)
  await vi.waitFor(async () => { await expect(link.request('probe', undefined, undefined, 1)).rejects.toThrow('timed out') })
  const { path, token } = JSON.parse(environment[HOST_CHANNEL_ENV]!) as { path: string; token: string }
  for (const value of [Buffer.alloc(32), Buffer.from(token, 'hex')]) {
    const closed = Promise.withResolvers<undefined>()
    const intruder = connect(path)
    intruder.on('error', () => {})
    intruder.once('close', () => { closed.resolve(undefined) })
    const frame = Buffer.alloc(4 + value.length)
    frame.writeUInt32BE(value.length)
    value.copy(frame, 4)
    intruder.write(frame)
    await closed.promise
  }
  expect(channel.connected).toBe(true)
})
