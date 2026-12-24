/** Native plugins read the latest catalog; each Agent resolves an immutable Session binding. */
import { Service, type Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-session-query'
import { z } from 'zod'
import { waitForProductOperation } from '@deepseek-harness/product'
import type { CompanyContentRoots, CompanyContentSource } from '@deepseek-harness/product/protocol'
import type { DeepSeekHarnessProductIpc } from './deepseek-harness-product-ipc.ts'
import { ProductInternalError } from '@deepseek-harness/product/errors'

const rootsSchema = z.object({ version: z.string().min(1).max(80), sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  expertsRoot: z.string().min(1) }).strict()

interface BindingRequest {
  readonly controller: AbortController
  readonly result: Promise<CompanyContentRoots>
  readers: number
}

declare module '@deepseek-ai/cordis' {
  interface Context { companyContent: CompanyContent }
}

/** Credential-free company content source exposed only inside the product Host. */
export class CompanyContent extends Service implements CompanyContentSource {
  static inject = ['sessions', 'sessionQuery']
  private readonly lifecycle = new AbortController()
  private readonly pendingBindings = new Map<string, BindingRequest>()
  private readonly operations = new Set<Promise<unknown>>()
  private readonly versions = new WeakMap<Agent, CompanyContentRoots>()

  constructor(ctx: Context, private readonly product: Pick<DeepSeekHarnessProductIpc, 'invoke'>) {
    super(ctx, 'companyContent')
    ctx.on('agent/created', async ({ agent, signal }) => {
      try { await this.installVersion(agent, signal) }
      catch (_error) {
        // Content failure blocks execution, while the native Session keeps its history and draft.
        this.lifecycle.signal.throwIfAborted()
        signal?.throwIfAborted()
      }
    })
    ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
      await this.installVersion(agent, signal)
      return next()
    })
    ctx.effect(() => async () => {
      this.lifecycle.abort(new ProductInternalError('Company content plugin unloaded', 'PRODUCT_CLOSED'))
      await Promise.allSettled([...this.operations])
    }, 'company-content.lifecycle')
  }

  private async installVersion(agent: Agent, signal?: AbortSignal): Promise<void> {
    const version = await this.forSession(agent.id, signal)
    const prompted = this.versions.has(agent)
    this.versions.set(agent, version)
    if (prompted) return
    const prompt = agent.ctx.get('systemPrompt')
    if (!prompt) throw new ProductInternalError('Company content requires the native system prompt service', 'PRODUCT_UNAVAILABLE')
    agent.ctx.effect(() => prompt.context({ name: 'company-content-version', order: 120, required: true,
      text: () => {
        const current = this.versions.get(agent) ?? version
        return `Company content version: ${current.version}; SHA-256: ${current.sha256}.`
      },
    }), 'company-content.session-version')
  }

  /** Read installed content without a network check.
   * @param signal - Optional reader cancellation; omission uses the plugin lifetime.
   * @returns Validated local catalog roots.
   */
  read(signal?: AbortSignal): Promise<CompanyContentRoots> {
    return this.track(signal, async control => rootsSchema.parse(
      await this.product.invoke('runtime.companyContent.read', undefined, control)))
  }

  /** Refresh through main while keeping the last successful catalog available.
   * @param signal - Optional caller cancellation; shared synchronization remains owned by main.
   */
  async refresh(signal?: AbortSignal): Promise<void> {
    await this.track(signal, control => this.product.invoke('runtime.companyContent.refresh', undefined, control))
  }

  /** Resolve a personal team's pinned company expert through the main-owned version cache.
   * @param slug - Expert package identifier.
   * @param sha256 - Full immutable package digest saved with the team.
   * @param signal - Caller cancellation, combined with the plugin lifetime.
   * @returns Verified package root; missing versions and damaged caches fail without using the latest expert.
   */
  expertVersion(slug: string, sha256: string, signal?: AbortSignal): Promise<string> {
    return this.track(signal, async control => z.string().min(1).parse(
      await this.product.invoke('runtime.companyContent.expertVersion', { slug, sha256 }, control)))
  }

  private async track<T>(signal: AbortSignal | undefined, operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const control = signal === undefined ? this.lifecycle.signal : AbortSignal.any([signal, this.lifecycle.signal])
    const pending = Promise.resolve().then(async () => {
      control.throwIfAborted()
      const value = await operation(control)
      control.throwIfAborted()
      return value
    })
    this.operations.add(pending)
    try { return await pending }
    finally { this.operations.delete(pending) }
  }

  /** Resolve one real Session; resumed tasks and child Agents keep their original content.
   * @param sessionId - Native Session identity supplied by its Agent.
   * @param signal - Cancel this reader; the last reader also cancels main-process verification.
   * @returns Roots revalidated by main; only concurrent requests share a check.
   */
  async forSession(sessionId: string, signal: AbortSignal = this.lifecycle.signal): Promise<CompanyContentRoots> {
    signal = AbortSignal.any([signal, this.lifecycle.signal])
    signal.throwIfAborted()
    let pending = this.pendingBindings.get(sessionId)
    if (!pending) {
      const session = this.ctx.sessions.get(SessionId(sessionId))
      if (!session) throw new ProductInternalError('Company content requires an existing Session', 'PRODUCT_UNAVAILABLE')
      const controller = new AbortController()
      const operationSignal = AbortSignal.any([controller.signal, this.lifecycle.signal])
      const result = (async () => {
        using observation = await this.ctx.sessionQuery.observeSession(session.id, { signal: operationSignal })
        operationSignal.throwIfAborted()
        const value = await this.product.invoke('runtime.companyContent.pin', { sessionId,
          ...session.header.parentSession === undefined ? {} : { parentSessionId: session.header.parentSession },
          started: (await observation.data.readEvents()).some(event => event.type === 'request/header'),
        }, operationSignal)
        operationSignal.throwIfAborted()
        return rootsSchema.parse(value)
      })()
      pending = { controller, result, readers: 0 }
      const request = pending
      this.pendingBindings.set(sessionId, request)
      this.operations.add(result)
      void result.finally(() => {
        this.operations.delete(result)
        if (this.pendingBindings.get(sessionId) === request) this.pendingBindings.delete(sessionId)
      }).catch(() => undefined)
    }
    pending.readers++
    const result = pending.result
    try { return await waitForProductOperation(() => result, signal) }
    finally {
      if (--pending.readers === 0) {
        if (this.pendingBindings.get(sessionId) === pending) this.pendingBindings.delete(sessionId)
        pending.controller.abort(new ProductInternalError('Company content has no remaining readers', 'PRODUCT_CLOSED'))
      }
    }
  }
}
