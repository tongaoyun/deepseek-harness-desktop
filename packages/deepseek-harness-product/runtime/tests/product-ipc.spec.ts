import { afterEach, expect, it, vi } from 'vitest'
import type { HostChannel } from '@deepseek-harness/product/host-channel'
import { DeepSeekHarnessProductIpc } from '../src/deepseek-harness-product-ipc.ts'

afterEach(() => { vi.useRealTimers() })

function channel(write: (message: { type: string; requestId: string }, callback?: (error: Error | null) => void) => void): HostChannel {
  return {
    connected: true,
    send: (message, callback) => { write(message as { type: string; requestId: string }, callback) },
    subscribe: () => () => {},
  }
}

it('cleans a synchronous IPC send failure before rejecting its caller', async () => {
  vi.useFakeTimers()
  const owner = new AbortController()
  const remove = vi.spyOn(owner.signal, 'removeEventListener')
  const ipc = new DeepSeekHarnessProductIpc(channel(() => { throw new Error('Closed channel') }))
  await expect(ipc.invoke('library.entries.get', undefined, owner.signal)).rejects.toThrow('Closed channel')
  expect(vi.getTimerCount()).toBe(0)
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
})

it.each(['abort', 'timeout', 'close'])('settles every request when cancellation send throws during %s', async (mode) => {
  vi.useFakeTimers()
  const ipc = new DeepSeekHarnessProductIpc(channel((message) => {
    if (message.type === 'cancel') throw new Error('Channel closed during cancel')
  }))
  const owner = new AbortController()
  owner.signal.addEventListener('abort', (event) => { event.stopImmediatePropagation() })
  const first = ipc.invoke('library.entries.get', undefined, owner.signal, 10)
  const valueForMode = () => {
    if (mode === 'abort') return 'Caller stopped'
    if (mode === 'timeout') return 'timed out'
    return 'Host stopped'
  }
  const firstFailure = expect(first).rejects.toThrow(valueForMode())
  if (mode === 'abort') owner.abort(new Error('Caller stopped'))
  else if (mode === 'timeout') await vi.advanceTimersByTimeAsync(10)
  else {
    const second = ipc.invoke('library.entries.get')
    const secondFailure = expect(second).rejects.toThrow('Host stopped')
    ipc.close()
    await secondFailure
  }
  if (mode === 'abort') await vi.advanceTimersByTimeAsync(10)
  await firstFailure
  expect(vi.getTimerCount()).toBe(0)
})

it('consumes asynchronous cancellation write errors without changing the caller failure', async () => {
  const ipc = new DeepSeekHarnessProductIpc(channel((message, callback) => {
    if (message.type === 'cancel') {
      expect(callback).toBeTypeOf('function')
      callback?.(new Error('Closed asynchronously'))
    }
  }))
  const owner = new AbortController()
  const pending = ipc.invoke('library.entries.get', undefined, owner.signal)
  owner.abort(new Error('Caller stopped'))
  await expect(pending).rejects.toThrow('Caller stopped')
  ipc.close()
})

it('correlates successful replies and ignores late replies after cancellation', async () => {
  vi.useFakeTimers()
  let requestId = ''
  const cancellations: string[] = []
  const ipc = new DeepSeekHarnessProductIpc(channel((message, callback) => {
    if (message.type === 'invoke') requestId = message.requestId
    if (message.type === 'cancel') cancellations.push(message.requestId)
    callback?.(null)
  }))
  const response = ipc.invoke('library.entries.get')
  expect(ipc.handle({ type: 'unrelated' })).toBe(false)
  expect(ipc.handle({ type: 'result', requestId, result: ['fixture'] })).toBe(true)
  await expect(response).resolves.toEqual(['fixture'])
  expect(vi.getTimerCount()).toBe(0)
  const owner = new AbortController()
  const cancelled = ipc.invoke('library.entries.get', undefined, owner.signal)
  owner.abort(new Error('Caller stopped'))
  await expect(cancelled).rejects.toThrow('Caller stopped')
  expect(ipc.handle({ type: 'result', requestId, result: ['late'] })).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
  ipc.close()
  expect(cancellations).toEqual([requestId])
  await expect(ipc.invoke('library.entries.get')).rejects.toThrow('unavailable')
})
