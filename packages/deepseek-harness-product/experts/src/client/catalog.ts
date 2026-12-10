/** One plugin instance's expert catalog, ordered against committed writes and connection resets. */
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { EN_DIVISION } from '../names.ts'
import type { CatalogSnapshot, ExpertSummary } from '../expert-contract.ts'
import type { AgencyCatalogRemote } from './remote.ts'
import { SnapshotLifecycle } from './snapshot-lifecycle.ts'

/** Expert summary with its English division label. */
export interface ExpertView extends ExpertSummary { readonly divisionEn: string }
/** Shared catalog data and the Host settings revision. */
export interface CatalogState {
  readonly experts: readonly ExpertView[]
  readonly enabled: ReadonlySet<string>
  readonly revision: number
}
const empty = (): CatalogState => ({ experts: [], enabled: new Set(), revision: -1 })

/** Own a catalog for one mounted plugin; subscribers use the native snapshot engine. */
export class ExpertCatalog extends SnapshotLifecycle<CatalogState, CatalogSnapshot> {
  private companyPending?: Promise<CatalogState>

  constructor(private readonly remote: Pick<AgencyCatalogRemote, 'getCatalog'>) { super(empty()) }

  protected override invalidateReads(): void {
    super.invalidateReads()
    this.companyPending = undefined
  }

  reset(): void { this.resetTo(empty()) }
  dispose(): void { this.disposeTo(empty()) }

  /** Adopt the revision shared with expert-team settings after a team mutation.
   * @param revision Committed shared settings revision.
   * @param enabled Enabled expert identifiers.
   * @returns Latest catalog with the committed selection.
   */
  adoptRevision(revision: number, enabled: readonly string[]): CatalogState {
    const current = this.getSnapshot()
    if (current.revision < 0 || revision < current.revision) return current
    return this.acceptEnabled({ enabled: [...enabled], revision })
  }

  /** Apply a saved selection using currently available, non-conflicting experts.
   * @param value Committed enabled selection and settings revision.
   * @returns Latest accepted catalog.
   */
  acceptEnabled(value: { enabled: string[]; revision: number }): CatalogState {
    const current = this.getSnapshot()
    const available = new Set(current.experts.filter(expert => !expert.conflict).map(expert => expert.slug))
    return this.accept({ experts: [...current.experts], revision: value.revision,
      enabled: value.enabled.filter(slug => available.has(slug)) })
  }

  /** Share reads and queue at most one explicit company refresh behind a local read.
   * @param refreshCompany Refresh the company source after any active local read.
   * @returns Current catalog; reset and teardown reject outstanding reads with AbortError.
   */
  refresh(refreshCompany = false): Promise<CatalogState> {
    this.signal.throwIfAborted()
    if (this.companyPending) return this.companyPending
    if (!refreshCompany) return this.read(signal => this.remote.getCatalog(false, signal))
    const signal = this.signal
    const previous = this.pending
    const start = (): CatalogState | Promise<CatalogState> => {
      signal.throwIfAborted()
      return this.companyPending === pending ? this.read(lifetime => this.remote.getCatalog(true, lifetime)) : this.getSnapshot()
    }
    const request = previous ? previous.then(start, start) : this.read(lifetime => this.remote.getCatalog(true, lifetime))
    const pending = request.finally(() => { if (this.companyPending === pending) this.companyPending = undefined })
    this.companyPending = pending
    return pending
  }

  protected project(value: CatalogSnapshot, current: CatalogState): CatalogState {
    const experts = value.experts.map(expert => ({ ...expert, divisionEn: EN_DIVISION[expert.division] ?? expert.division }))
    if (value.revision === current.revision && deepEqualJson(experts, current.experts)
      && value.enabled.length === current.enabled.size && value.enabled.every(slug => current.enabled.has(slug))) return current
    return { experts, enabled: new Set(value.enabled), revision: value.revision }
  }
}
