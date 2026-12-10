import { expect, it, vi } from 'vitest'
import { waitForProductOperation } from '../src/operation.ts'

it('does not start an operation after cancellation', () => {
  const controller = new AbortController()
  controller.abort(new Error('Cancelled'))
  const open = vi.fn(() => Promise.resolve({ filePaths: ['/fixture'] }))
  expect(() => waitForProductOperation(open, controller.signal)).toThrow('Cancelled')
  expect(open).not.toHaveBeenCalled()
})

it('settles cancellation before the operation answers and observes its late rejection', async () => {
  const controller = new AbortController()
  const dialog = Promise.withResolvers<{ filePaths: string[] }>()
  const result = waitForProductOperation(() => dialog.promise, controller.signal)
  const failure = expect(result).rejects.toThrow('Cancelled')
  controller.abort(new Error('Cancelled'))
  await failure
  dialog.reject(new Error('Native picker closed'))
  await expect(dialog.promise).rejects.toThrow('Native picker closed')
})

it('returns an active result and releases its cancellation listener', async () => {
  const controller = new AbortController()
  const remove = vi.spyOn(controller.signal, 'removeEventListener')
  const choice = { canceled: false, filePaths: ['/fixture'] }
  await expect(waitForProductOperation(() => Promise.resolve(choice), controller.signal)).resolves.toBe(choice)
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
})

it('cancels even when an earlier observer stops abort event propagation', async () => {
  const owner = new AbortController()
  owner.signal.addEventListener('abort', (event) => { event.stopImmediatePropagation() })
  const dialog = Promise.withResolvers<string>()
  const result = waitForProductOperation(() => dialog.promise, owner.signal)
  owner.abort(new Error('Owner closed'))
  dialog.resolve('late choice')
  await expect(result).rejects.toThrow('Owner closed')
})

it('propagates synchronous operation failures and disposes the listener', async () => {
  const owner = new AbortController()
  const remove = vi.spyOn(owner.signal, 'removeEventListener')
  const failure = new Error('Operation could not start')
  await expect(waitForProductOperation(() => { throw failure }, owner.signal)).rejects.toBe(failure)
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function))
})


it('keeps cancellation authoritative when starting the operation also throws', async () => {
  const owner = new AbortController()
  const result = waitForProductOperation(() => {
    owner.abort(new Error('Owner stopped'))
    throw new Error('Picker could not open')
  }, owner.signal)
  await expect(result).rejects.toThrow('Owner stopped')
})
