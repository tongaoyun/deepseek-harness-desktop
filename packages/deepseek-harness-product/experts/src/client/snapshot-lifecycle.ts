/* oxlint-disable -- Imported community source keeps its upstream style. */
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'

/** Shared lifecycle and subscription ownership for client-side Remote snapshots. */
export abstract class SnapshotLifecycle<T extends { readonly revision: number } | null, V extends { readonly revision: number }> {
  protected readonly store: SnapshotStore<T>
  private readonly subscriptions = new AbortController()
  private controller = new AbortController()
  private revision = 0
  protected pending?: Promise<NonNullable<T>>

  protected abstract project(value: V, current: T): NonNullable<T>
  abstract refresh(): Promise<NonNullable<T>>
  protected invalidateReads(): void { this.pending = undefined }

  constructor(initial: T) { this.store = createSnapshotStore(initial) }

  get signal(): AbortSignal { return this.controller.signal }
  getSnapshot = (): T => this.store.getSnapshot()

  subscribe = (listener: () => void): (() => void) => {
    if (this.subscriptions.signal.aborted) return () => {}
    const unsubscribe = this.store.subscribe(listener)
    const stop = () => { unsubscribe(); this.subscriptions.signal.removeEventListener('abort', stop) }
    this.subscriptions.signal.addEventListener('abort', stop, { once: true })
    return stop
  }

  protected read(load: (signal: AbortSignal) => Promise<RemoteResult<V>>): Promise<NonNullable<T>> {
    this.signal.throwIfAborted()
    if (this.pending) return this.pending
    const generation = this.revision, signal = this.signal
    const superseding = () => {
      signal.throwIfAborted()
      if (generation === this.revision) return null
      const current = this.getSnapshot()
      if (!current) throw new DOMException('Directory read superseded', 'AbortError')
      return current
    }
    const pending = load(signal).then(result => {
      const current = superseding()
      if (current) return current
      if (!result.ok) throw result.error
      return this.publish(result.value)
    }, (error: unknown) => {
      const current = superseding()
      if (current) return current
      throw error
    }).finally(() => { if (this.pending === pending) this.pending = undefined })
    this.pending = pending
    return pending
  }

  accept(value: V): NonNullable<T> {
    const current = this.getSnapshot()
    if (current && (this.signal.aborted || current.revision > value.revision)) return current
    this.signal.throwIfAborted()
    this.pending = undefined
    return this.publish(value)
  }

  private publish(value: V): NonNullable<T> {
    const current = this.getSnapshot()
    this.revision++
    const next = this.project(value, current)
    if (next !== current) this.store.set(next)
    return next
  }

  async acceptMutation(value: V, started: T): Promise<NonNullable<T>> {
    this.signal.throwIfAborted()
    const current = this.getSnapshot()
    if (current === started) return this.accept(value)
    this.revision++
    this.pending = undefined
    if (current && current.revision >= value.revision) return current
    this.invalidateReads()
    return this.refresh()
  }

  protected resetTo(value: T): void {
    this.invalidateReads()
    this.controller.abort()
    this.controller = new AbortController()
    if (this.subscriptions.signal.aborted) this.controller.abort()
    this.revision++
    this.store.set(value)
  }

  protected disposeTo(value: T): void {
    this.subscriptions.abort()
    this.resetTo(value)
    this.controller.abort()
  }
}
