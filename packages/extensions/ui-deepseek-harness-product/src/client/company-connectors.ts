/** Company connectors as a section of the official Installed plugins sidebar. */
import { z } from 'zod'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { PluginSectionEntry, PluginSectionSnapshot } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import { ConnectorViewSchema, type ConnectorView } from '@deepseek-harness/product/connectors'
import { invokeLibraryRequest, type LibraryText } from './library-data.ts'
import { observeEmployeeSession, productApi } from './product-api.ts'

const connectorsSchema = z.array(ConnectorViewSchema).readonly()
/** Entry shown when the first read fails, so the employee can open it and retry. */
export const FAILED_ENTRY = 'failed'

/** Connectors of the signed-in employee and the operation in progress. */
export interface CompanyConnectorsState {
  /** Confirmed list; absent before the first successful read and while no employee is signed in. */
  readonly connectors: readonly ConnectorView[] | undefined
  /** Whether the list is being read. */
  readonly pending: boolean
  /** Latest failed read or authorization change. */
  readonly failure: { readonly error: unknown } | undefined
  /** Whether a provider page was opened and its result is awaited. */
  readonly authorizing: boolean
}
/** Injected face of a connector's page. */
export interface CompanyConnectorsFace {
  readonly hooks: { readonly companyConnectors: SnapshotStore<CompanyConnectorsState> }
  /** Read the list again. */
  readonly reload: () => void
  /** Authorize the connector, or remove the employee's authorization; ignored while another change runs. */
  readonly change: (connector: ConnectorView) => void
}

const EMPTY: CompanyConnectorsState = { connectors: undefined, pending: false, failure: undefined, authorizing: false }

/** Create the section source and the face of its pages. Reads run only while the Plugins page subscribes, and start over
 * for another employee and when the employee returns from a provider's page.
 * @param t Product text in the active language.
 * @param locale Announces language changes.
 * @returns The section source and the pages' face.
 */
export function createCompanyConnectors(t: LibraryText, locale: Pick<HostObservable<unknown>, 'subscribe'>): {
  readonly source: HostObservable<PluginSectionSnapshot>
  readonly face: CompanyConnectorsFace
} {
  const store = createSnapshotStore<CompanyConnectorsState>(EMPTY)
  const listeners = new Set<() => void>()
  let employee: string | undefined
  let reading: AbortController | undefined
  let changing: AbortController | undefined
  let stop: (() => void) | undefined
  let cached: PluginSectionSnapshot | undefined

  const patch = (next: Partial<CompanyConnectorsState>): void => { store.set({ ...store.getSnapshot(), ...next }) }
  const cancel = (): void => {
    reading?.abort()
    changing?.abort()
    reading = changing = undefined
  }
  const reload = (): void => {
    if (employee === undefined) return
    reading?.abort()
    const controller = reading = new AbortController()
    patch({ pending: true })
    void invokeLibraryRequest('connectors.list', {}, controller.signal).then((value) => {
      if (controller.signal.aborted) return
      const connectors = connectorsSchema.parse(value)
      patch({ connectors, pending: false, failure: undefined,
        authorizing: store.getSnapshot().authorizing && connectors.some(connector => connector.state === 'authorize') })
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) patch({ pending: false, failure: { error } })
    })
  }
  const change = (connector: ConnectorView): void => {
    if (changing !== undefined) return
    const controller = changing = new AbortController()
    void invokeLibraryRequest(connector.revocable ? 'connectors.revoke' : 'connectors.authorize', { id: connector.id }, controller.signal)
      .then(() => {
        if (controller.signal.aborted) return
        if (connector.revocable) reload()
        else patch({ authorizing: true, failure: undefined })
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) patch({ failure: { error } })
      }).finally(() => { if (changing === controller) changing = undefined })
  }
  const returned = (): void => { if (store.getSnapshot().authorizing) reload() }
  const notify = (): void => {
    cached = undefined
    for (const listener of [...listeners]) listener()
  }
  const start = (): (() => void) => {
    const disposers = [
      store.subscribe(notify),
      locale.subscribe(notify),
      observeEmployeeSession(productApi(), (session) => {
        const next = session.authenticated ? session.employeeId : undefined
        if (next !== employee) {
          cancel()
          employee = next
          store.set(EMPTY)
        }
        reload()
      }),
    ]
    window.addEventListener('focus', returned)
    return () => {
      window.removeEventListener('focus', returned)
      for (const dispose of disposers) dispose()
      cancel()
    }
  }
  const build = (): PluginSectionSnapshot => {
    const { connectors, failure } = store.getSnapshot()
    const entries: readonly PluginSectionEntry[] = connectors?.map(({ id, name, state }) => ({ id, label: name, enabled: state === 'ready' }))
      ?? (failure ? [{ id: FAILED_ENTRY, label: t('connectorsUnread'), enabled: false }] : [])
    return { label: t('connectorsTitle'), entries }
  }
  return {
    source: {
      getSnapshot: () => cached ??= build(),
      subscribe: (listener) => {
        listeners.add(listener)
        cached = undefined
        stop ??= start()
        return () => {
          listeners.delete(listener)
          if (listeners.size > 0) return
          stop?.()
          stop = undefined
        }
      },
    },
    face: { hooks: { companyConnectors: store }, reload, change },
  }
}
