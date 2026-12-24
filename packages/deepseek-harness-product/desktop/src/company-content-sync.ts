import { contentPackageVersion } from '@deepseek-harness/product/content-paths'
/** Main owns refresh coalescing, employee isolation and durable Session bindings. */
import { waitForProductOperation } from '@deepseek-harness/product'
import { createHash } from 'node:crypto'
import { contentDirectory, hasFileCode, readContentFile } from '@deepseek-harness/product/content-files'
import { join } from 'node:path'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { z } from 'zod'
import { ProductInternalError, ProductError } from '@deepseek-harness/product/errors'
import type { CompanyContentRoots } from '@deepseek-harness/product/protocol'
import type { CompanyResourceVersion } from '@deepseek-harness/product/company-content'
import { installCompanyIndex, installCompanyContent, installCompanyResource, restoreCompanyContent } from './company-content.ts'

const coordinate = z.object({
  version: z.string().regex(/^(?:0|\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/u),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
}).strict()
const binding = coordinate.extend({ sessionId: z.string().min(1).max(256) }).strict()
const digest = (id: string) => createHash('sha256').update(id).digest('hex')

/** One authenticated employee's catalog. Closing aborts and joins every owned operation. */
export class CompanyContentSync {
  private readonly lifecycle = new AbortController()
  private readonly operations = new Set<Promise<unknown>>()
  private readonly employeeRoot: string
  private roots!: CompanyContentRoots
  private confirmed = false
  private pending: Promise<void> | undefined
  private lastChecked = -Infinity
  private readonly queues = new Map<string, Promise<unknown>>()
  private readonly versions = new Map<string, { controller: AbortController; pending: Promise<string>; readers: number }>()

  constructor(private readonly options: {
    root: string
    employeeId: string
    refreshIntervalMs: number
    load: (signal: AbortSignal) => Promise<unknown>
    loadResource: (ref: Pick<CompanyResourceVersion, 'resourceKey' | 'version' | 'sha256'>, signal: AbortSignal) => Promise<unknown>
  }) { this.employeeRoot = join(options.root, digest(options.employeeId)) }

  /** Read verified local content immediately and start the first check in background.
   * @returns Directories usable by the native catalogs during network work.
   */
  prepare(): Promise<CompanyContentRoots> {
    return this.track(async () => {
      this.roots = await installCompanyContent(this.options.root, this.options.employeeId, null, this.lifecycle.signal)
      try {
        const latest = coordinate.parse(await this.readJson(join(this.employeeRoot, 'latest.json')))
        this.roots = await this.restore(latest)
        this.confirmed = true
      } catch (error) {
        // A damaged latest pointer does not hide task history or replace any task binding.
        if (!hasFileCode(error, 'ENOENT')) this.lastChecked = -Infinity
      }
      void this.refresh().catch(() => { /* Page checks report the failure and offer retry. */ })
      return this.read()
    })
  }

  /** Return the locally installed catalog without fetching credentials or remote content. */
  read(): CompanyContentRoots {
    this.lifecycle.signal.throwIfAborted()
    return this.roots
  }

  /** Resolve a team's exact expert version without switching the current catalog or Session binding.
   * @param slug - Expert identifier validated by the main-process IPC parser.
   * @param sha256 - Full package digest validated by the main-process IPC parser.
   * @param signal - Caller cancellation, combined with this employee's lifecycle.
   * @returns Verified immutable package root, downloading a missing version through employee authentication.
   */
  async expertVersion(slug: string, sha256: string, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted()
    this.lifecycle.signal.throwIfAborted()
    const key = JSON.stringify([slug, sha256])
    let read = this.versions.get(key)
    if (!read) {
      const controller = new AbortController()
      const control = AbortSignal.any([controller.signal, this.lifecycle.signal])
      const pending = this.track(async () => {
        const ref = { resourceKey: 'experts/' + slug, version: contentPackageVersion(sha256), sha256 }
        const { roots } = await installCompanyResource(this.options.root, this.options.employeeId, ref, this.options.loadResource, control)
        return join(roots.expertsRoot, slug)
      })
      read = { pending, controller, readers: 0 }
      this.versions.set(key, read)
      const release = () => { if (this.versions.get(key) === read) this.versions.delete(key) }
      void pending.then(release, release)
    }
    read.readers++
    try { return await waitForCompanyContent(read.pending, signal) }
    finally {
      if (--read.readers === 0 && this.versions.get(key) === read) {
        this.versions.delete(key)
        read.controller.abort(signal?.reason)
      }
    }
  }

  /** Check once per configured monotonic interval; concurrent catalog requests share work.
   * @param signal - Cancel this caller without aborting other catalog readers.
   * @returns Completion after the validated catalog and its pointer commit together.
   */
  refresh(signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted()
    this.lifecycle.signal.throwIfAborted()
    if (this.pending) return waitForCompanyContent(this.pending, signal)
    if (performance.now() - this.lastChecked < this.options.refreshIntervalMs) return Promise.resolve()
    const operation = this.track(async () => {
      const value = await this.options.load(this.lifecycle.signal)
      const roots = await installCompanyIndex(this.options.root, this.options.employeeId, value,
        this.options.loadResource, this.lifecycle.signal)
      await this.writeJson(join(this.employeeRoot, 'latest.json'), { version: roots.version, sha256: roots.sha256 })
      this.lifecycle.signal.throwIfAborted()
      this.roots = roots
      this.confirmed = true
      this.lastChecked = performance.now()
    })
    this.pending = operation
    void operation.finally(() => { if (this.pending === operation) this.pending = undefined }).catch(() => undefined)
    return waitForCompanyContent(operation, signal)
  }

  /** Follow the latest content until a Session starts, then keep that binding.
   * @param signal - Cancel waiting without replacing an already committed binding.
   * @param request - Trusted Host Session facts, never supplied by Renderer.
   * @returns Immutable directories; children use their parent's exact content.
   */
  pin(request: { sessionId: string; parentSessionId?: string | undefined; started: boolean },
    signal?: AbortSignal): Promise<CompanyContentRoots> {
    signal?.throwIfAborted()
    const operationSignal = signal === undefined ? this.lifecycle.signal : AbortSignal.any([signal, this.lifecycle.signal])
    const action = (this.queues.get(request.sessionId) ?? Promise.resolve()).then(() => this.track(async () => {
      operationSignal.throwIfAborted()
      const directory = join(this.employeeRoot, 'sessions')
      await contentDirectory(directory, true)
      const path = join(directory, `${digest(request.sessionId)}.json`)
      let saved: z.infer<typeof binding> | undefined
      try { saved = binding.parse(await this.readJson(path, operationSignal)) }
      catch (error) { if (!hasFileCode(error, 'ENOENT')) throw error }
      if (saved) {
        if (saved.sessionId !== request.sessionId) throw new ProductInternalError('公司内容任务版本不匹配', 'PRODUCT_INVALID_CONTENT')
        // An unstarted conversation follows the latest catalog; children keep their parent's content.
        if (request.started || request.parentSessionId) return await this.restore(saved, operationSignal)
      }
      let roots: CompanyContentRoots
      if (request.parentSessionId) {
        const parent = binding.parse(await this.readJson(join(directory, `${digest(request.parentSessionId)}.json`), operationSignal))
        if (parent.sessionId !== request.parentSessionId) throw new ProductInternalError('公司内容父任务版本不匹配', 'PRODUCT_INVALID_CONTENT')
        roots = await this.restore(parent, operationSignal)
      } else {
        if (request.started) throw new ProductError('COMPANY_CONTENT_BINDING_MISSING',
          '此任务缺少公司内容版本记录，请新建对话；原任务历史已保留。', false,
          [{ kind: 'session', id: request.sessionId }])
        if (!saved && !this.confirmed) await this.refresh(operationSignal)
        roots = await this.restore(this.read(), operationSignal)
      }
      if (saved?.version === roots.version && saved.sha256 === roots.sha256) return roots
      await this.writeJson(path, { sessionId: request.sessionId, version: roots.version, sha256: roots.sha256 }, operationSignal)
      return roots
    }))
    const tail = action.catch(() => undefined)
    this.queues.set(request.sessionId, tail)
    void tail.finally(() => { if (this.queues.get(request.sessionId) === tail) this.queues.delete(request.sessionId) })
    return waitForCompanyContent(action, signal)
  }

  /** Cancel remote and filesystem work, then await all owned requests and queued pins. */
  async close(): Promise<void> {
    this.lifecycle.abort(new ProductInternalError('公司内容同步已结束', 'PRODUCT_CLOSED'))
    await Promise.allSettled([...this.operations, ...this.queues.values()])
  }

  private track<T>(operation: () => Promise<T>): Promise<T> {
    const pending = Promise.resolve().then(() => {
      this.lifecycle.signal.throwIfAborted()
      return operation()
    })
    this.operations.add(pending)
    void pending.finally(() => this.operations.delete(pending)).catch(() => undefined)
    return pending
  }

  private async restore(value: { version: string; sha256: string }, signal = this.lifecycle.signal): Promise<CompanyContentRoots> {
    try {
      return await restoreCompanyContent(this.options.root, this.options.employeeId,
        value.version, value.sha256, signal)
    } catch (error) {
      signal.throwIfAborted()
      throw new ProductError('COMPANY_CONTENT_CACHE_INVALID',
        '此任务的公司内容缓存缺失或损坏，已阻止执行；原任务历史和版本记录已保留。', false,
        [{ kind: 'company-content', id: value.sha256 }], { cause: error })
    }
  }

  private async readJson(path: string, signal = this.lifecycle.signal): Promise<unknown> {
    return JSON.parse((await readContentFile(path, 2048, signal)).toString('utf8'))
  }

  private async writeJson(path: string, value: unknown, signal = this.lifecycle.signal): Promise<void> {
    signal.throwIfAborted()
    await writeFileAtomic(path, JSON.stringify(value), { mode: 0o600, dirMode: 0o700 })
  }
}

/** Wait for desktop-owned content work without cancelling other readers.
 * @param pending - Initialization, cleanup or synchronization owned by the desktop.
 * @param signal - Cancels only this wait; omission waits for completion.
 * @returns The shared result while this caller remains active.
 */
export function waitForCompanyContent<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending
  return waitForProductOperation(() => pending, signal).catch((error: unknown) => {
    if (signal.aborted && error === signal.reason && !(error instanceof Error)) throw new ProductInternalError('Company content request cancelled', 'PRODUCT_CANCELLED')
    throw error
  })
}
