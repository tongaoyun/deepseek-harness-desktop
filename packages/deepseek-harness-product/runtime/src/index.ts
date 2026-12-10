import type { Context } from '@deepseek-ai/cordis'
import { assertProductPayload } from '@deepseek-harness/product/protocol'
import { ProductError, productFailure } from '@deepseek-harness/product/errors'
import { ProductData } from './data.ts'
import { CompanyContent } from './company-content.ts'
import { DeepSeekHarnessProductIpc } from './deepseek-harness-product-ipc.ts'
import { readLibraryArchive } from './library-archive.ts'
import { renderLibraryOffice } from './library-preview.ts'

export const inject = [...CompanyContent.inject, 'workspaceFiles', 'sandboxPolicy']
export const name = 'product-runtime'
/** Loader entry owns process listeners, bridge requests, and all runtime registrations. */
export function apply(ctx: Context): void {
  const product = new DeepSeekHarnessProductIpc()
  new ProductData(ctx, product)
  let closed = false
  const operations = new Map<number, { controller: AbortController; settled: Promise<unknown> }>()
  const send = (message: object) => {
    if (closed || !process.connected) return
    const failed = () => {
      ctx.logger.error('Product control response could not reach Electron. The operation may have completed; reopen the page to inspect its state before retrying.')
    }
    if (process.send === undefined) { failed(); return }
    try {
      process.send(message, (error) => { if (error != null) failed() })
    } catch (_error) {
      // Sending a response cannot undo completed work or replay its operation.
      failed()
    }
  }
  const onMessage = (message: unknown): void => {
    if (product.handle(message)) return
    if (typeof message === 'object' && message !== null && 'type' in message && message.type === 'extension-control-cancel'
      && 'namespace' in message && message.namespace === 'product' && 'requestId' in message && typeof message.requestId === 'number') {
      operations.get(message.requestId)?.controller.abort(new ProductError('PRODUCT_REQUEST_CANCELLED', 'Product request cancelled', true))
      return
    }
    if (typeof message !== 'object' || message === null || !('type' in message)
      || message.type !== 'extension-control' || !('namespace' in message) || message.namespace !== 'product'
      || !('requestId' in message) || !Number.isSafeInteger(message.requestId)
      || !('method' in message) || typeof message.method !== 'string') return
    const requestId = message.requestId
    if (closed || operations.has(requestId as number)) return
    const controller = new AbortController()
    const settled = (async () => {
      const payload = assertProductPayload('payload' in message ? message.payload : undefined)
      if (message.method === 'library.files.archive.read') return readLibraryArchive(ctx, payload, controller.signal)
      if (message.method === 'library.files.renderOffice') return renderLibraryOffice(ctx, product, payload, controller.signal)
      throw new Error('Unsupported product runtime operation')
    })().then((result) => { send({ type: 'extension-control', requestId, result }) },
      (error: unknown) => { const failure = productFailure(error); send({ type: 'extension-control', requestId, error: failure.message, failure }) })
      .finally(() => { operations.delete(requestId as number) })
    operations.set(requestId as number, { controller, settled })
  }
  process.on('message', onMessage)
  new CompanyContent(ctx, product)
  ctx.effect(() => async () => {
    closed = true
    process.off('message', onMessage)
    product.close('Product plugin unloaded')
    for (const operation of operations.values()) operation.controller.abort(new Error('Product plugin unloaded'))
    await Promise.allSettled([...operations.values()].map(operation => operation.settled))
  }, 'product-runtime.ipc')
}
