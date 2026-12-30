import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { CompanyConnectors, CONNECTOR_SERVICES, type CompanyConnectorConfig } from './company-connectors.ts'
import { registerLibraryTools } from './library-tools.ts'
import { hostChannel } from '@deepseek-harness/product/host-channel'
import { assertProductPayload, COMPANY_MODEL_KEY } from '@deepseek-harness/product/protocol'
import { ProductInternalError, ProductError, productFailure } from '@deepseek-harness/product/errors'
import { CompanyContent } from './company-content.ts'
import { DeepSeekHarnessProductIpc } from './deepseek-harness-product-ipc.ts'
import { readLibraryArchive } from './library-archive.ts'
import { renderLibraryOffice } from './library-preview.ts'

export const inject = [...CompanyContent.inject, 'workspaceFiles', 'fs', 'sandboxPolicy']
export const name = 'product-runtime'

/** Product runtime settings. */
export interface Config {
  /** Company connector checks and tool deadlines. */
  readonly connectors: CompanyConnectorConfig
}

/** Validated product runtime settings. */
export const Config: z<Partial<Config>, Config> = z.object({
  connectors: z.object({
    refreshIntervalMs: z.natural().min(10_000).max(3_600_000).default(300_000),
    toolCallTimeoutMs: z.natural().min(1000).max(1_800_000).default(120_000),
  }).default({ refreshIntervalMs: 300_000, toolCallTimeoutMs: 120_000 }),
})

/** Loader entry owns process listeners, bridge requests, and all runtime registrations. */
export function apply(ctx: Context, config: Config): void {
  const channel = hostChannel()
  const product = new DeepSeekHarnessProductIpc(channel)
  let closed = false
  let connectors: CompanyConnectors | undefined
  const operations = new Map<number, { controller: AbortController; settled: Promise<unknown> }>()
  const send = (message: object) => {
    if (closed) return
    // Sending a response cannot undo completed work or replay its operation.
    channel?.send(message, (error) => {
      if (error !== null) ctx.logger.error('Product control response could not reach Electron. The operation may have completed; reopen the page to inspect its state before retrying.')
    })
  }
  const onMessage = (message: unknown): void => {
    if (product.handle(message)) return
    if (typeof message === 'object' && message !== null && 'type' in message && message.type === 'control-cancel'
      && 'requestId' in message && typeof message.requestId === 'number') {
      operations.get(message.requestId)?.controller.abort(new ProductError('PRODUCT_REQUEST_CANCELLED', 'Product request cancelled', true))
      return
    }
    if (typeof message !== 'object' || message === null || !('type' in message)
      || message.type !== 'control' || !('requestId' in message) || !Number.isSafeInteger(message.requestId)
      || !('method' in message) || typeof message.method !== 'string') return
    const requestId = message.requestId
    if (closed || operations.has(requestId as number)) return
    const controller = new AbortController()
    const settled = (async () => {
      const payload = assertProductPayload('payload' in message ? message.payload : undefined)
      if (message.method === 'library.files.archive.read') return readLibraryArchive(ctx, payload, controller.signal)
      if (message.method === 'library.files.renderOffice') return renderLibraryOffice(ctx, product, payload, controller.signal)
      if (message.method === 'connectors.refresh') { await connectors?.refresh(); return true }
      if (message.method === 'auth.clearCredentials') { Reflect.deleteProperty(process.env, COMPANY_MODEL_KEY); return true }
      throw new ProductInternalError('Unsupported product runtime operation', 'PRODUCT_UNSUPPORTED_OPERATION')
    })().then((result) => { send({ type: 'control-result', requestId, result }) },
      (error: unknown) => { send({ type: 'control-result', requestId, failure: productFailure(error) }) })
      .finally(() => { operations.delete(requestId as number) })
    operations.set(requestId as number, { controller, settled })
  }
  const unsubscribe = channel?.subscribe(onMessage)
  new CompanyContent(ctx, product)
  if (channel !== undefined) {
    ctx.inject([...CONNECTOR_SERVICES], (scope) => {
      connectors = new CompanyConnectors(scope, product, config.connectors)
      scope.effect(() => () => { connectors = undefined }, 'company connectors')
    })
    ctx.inject(['tools'], (scope) => { registerLibraryTools(scope, product) })
  }
  ctx.effect(() => async () => {
    closed = true
    unsubscribe?.()
    product.close('Product plugin unloaded')
    for (const operation of operations.values()) operation.controller.abort(new ProductInternalError('Product plugin unloaded', 'PRODUCT_CLOSED'))
    await Promise.allSettled([...operations.values()].map(operation => operation.settled))
  }, 'product-runtime.ipc')
}
