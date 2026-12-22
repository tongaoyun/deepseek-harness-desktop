import React from 'react'
import type { ExpertClientState } from './client-state.ts'
import type { ExpertSummary } from '../expert-contract.ts'
import type { TeamSnapshot } from '../team-contract.ts'
import type { AgencyTeamsRemote } from './remote.ts'
import { isAborted } from './abort.ts'
import { useTeamLocale } from './team-locale.ts'
import { expertMessage, type ExpertMessage } from './expert-mutations.ts'

interface TeamDirectoryFeedback {
  onError?: (cause: unknown) => void
  onSuccess?: () => void
}

/**
 * Shared lifecycle for team and expert catalog data.
 *
 * TeamMenu and TeamsPanel are different views, but they consume the same
 * native stores. React observes their current snapshots directly, including
 * the first commit after replacing a store; refresh cancellation belongs to
 * this mounted view. Concurrent refreshes share one request and report busy
 * until both teams and their member catalog are confirmed.
 */
export function useTeamDirectory(options: TeamDirectoryFeedback & {
  cache: ExpertClientState
  /** Rebind the lifecycle when the native Remote instance changes. */
  remote: AgencyTeamsRemote
  /** Capture feedback ownership once per shared refresh. */
  onStart?: () => TeamDirectoryFeedback
}): {
  snapshot: TeamSnapshot | null
  experts: readonly ExpertSummary[]
  refreshing: boolean
  /** A preceding member read can supply feedback captured before that read. */
  refresh: (feedback?: TeamDirectoryFeedback) => Promise<void>
  getSignal: () => AbortSignal | undefined
} {
  const { cache, remote } = options
  const snapshot = React.useSyncExternalStore(cache.teams.subscribe, cache.teams.getSnapshot)
  const catalog = React.useSyncExternalStore(cache.catalog.subscribe, cache.catalog.getSnapshot)
  const experts = catalog.experts
  const lifetime = React.useRef<AbortController | undefined>(undefined)
  const refreshRequest = React.useRef<{ signal: AbortSignal; promise: Promise<void> } | undefined>(undefined)
  const [pending, setPending] = React.useState<AbortSignal>()
  const callbacks = React.useRef(options)
  React.useLayoutEffect(() => { callbacks.current = options })
  const getSignal = React.useCallback(() => {
    const signal = lifetime.current?.signal
    return signal && AbortSignal.any([signal, cache.teams.signal, cache.catalog.signal])
  }, [cache])

  const refresh = React.useCallback((feedback?: TeamDirectoryFeedback): Promise<void> => {
    const signal = getSignal()
    if (!signal || signal.aborted) return Promise.resolve()
    if (refreshRequest.current && !refreshRequest.current.signal.aborted) return refreshRequest.current.promise
    const completion = feedback ?? callbacks.current.onStart?.() ?? callbacks.current
    const request = { signal, promise: Promise.resolve().then(async () => {
      try {
        signal.throwIfAborted()
        await cache.teams.refresh()
        if (isAborted(signal)) return
        await cache.catalog.refresh()
        if (!isAborted(signal)) completion.onSuccess?.()
      } catch (cause) {
        if (!signal.aborted) completion.onError?.(cause)
      } finally {
        if (refreshRequest.current === request) {
          refreshRequest.current = undefined
          if (!signal.aborted) setPending(undefined)
        }
      }
    }) }
    refreshRequest.current = request
    setPending(signal)
    return request.promise
  }, [cache, getSignal])

  React.useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    void refresh()
    return () => {
      controller.abort()
      if (lifetime.current === controller) lifetime.current = undefined
    }
  }, [cache, remote, refresh])

  return React.useMemo(() => ({
    snapshot,
    experts,
    refreshing: pending !== undefined && !pending.aborted,
    refresh,
    getSignal,
  }), [snapshot, experts, pending, refresh, getSignal])
}

/** One team operation in flight: a synchronous lock plus the state shown on its controls.
 * @returns The running operation and the commands that start and settle it.
 */
export function useTeamOperation<Detail extends { readonly signal: AbortSignal }>(): {
  /** Running operation; null once settled or cancelled. */
  readonly pending: Detail | null
  /** Read the lock at the moment of an event, before React renders `pending`. */
  readonly isRunning: () => boolean
  readonly start: (detail: Detail) => void
  /** Settle the operation owned by this signal; a cancelled one no longer updates the view. */
  readonly settle: (signal: AbortSignal) => void
  /** Clear the shown state when the directory is replaced. */
  readonly clear: () => void
} {
  const lock = React.useRef<AbortSignal | null>(null)
  const [pending, setPending] = React.useState<Detail | null>(null)
  const isRunning = React.useCallback(() => lock.current !== null && !lock.current.aborted, [])
  const start = React.useCallback((detail: Detail) => {
    lock.current = detail.signal
    setPending(detail)
  }, [])
  const settle = React.useCallback((signal: AbortSignal) => {
    if (lock.current === signal) lock.current = null
    if (!signal.aborted) setPending(null)
  }, [])
  const clear = React.useCallback(() => { setPending(null) }, [])
  return { pending: pending && !pending.signal.aborted ? pending : null, isRunning, start, settle, clear }
}

/** Shared localized feedback; directory reads cannot replace later operation feedback. */
export function useTeamDirectoryView(options: {
  cache: ExpertClientState
  remote: AgencyTeamsRemote
  /** Run after both directories are confirmed, before removing the refresh error control. */
  onRefreshSuccess?: () => void
}): {
  locale: ReturnType<typeof useTeamLocale>['locale']
  t: ReturnType<typeof useTeamLocale>['t']
  error: string
  setError: (message: ExpertMessage | null) => void
  /** Retain feedback ownership across member and team directory reads. */
  captureFeedback: () => TeamDirectoryFeedback
  directory: ReturnType<typeof useTeamDirectory>
  /** Read both directories again; failures appear in `error`. */
  reload: () => void
  snapshot: TeamSnapshot | null
  experts: readonly ExpertSummary[]
} {
  const { locale, t } = useTeamLocale()
  const [error, updateError] = React.useState<{
    readonly message: ExpertMessage | null
    readonly cache: ExpertClientState
    readonly remote: AgencyTeamsRemote
  }>({ message: null, cache: options.cache, remote: options.remote })
  const currentError = React.useRef(error)
  const viewOptions = React.useRef(options)
  React.useLayoutEffect(() => { viewOptions.current = options })
  const setError = React.useCallback((message: ExpertMessage | null) => {
    const { cache, remote } = viewOptions.current
    if (!message && !currentError.current.message && currentError.current.cache === cache && currentError.current.remote === remote) return
    const next = { message, cache, remote }
    currentError.current = next
    updateError(next)
  }, [])
  const captureFeedback = React.useCallback((): TeamDirectoryFeedback => {
    const started = currentError.current
    return {
      onError: (cause) => {
        if (started === currentError.current) setError({ failure: cause })
      },
      onSuccess: () => {
        if (started !== currentError.current) return
        viewOptions.current.onRefreshSuccess?.()
        setError(null)
      },
    }
  }, [setError])
  const directory = useTeamDirectory({ cache: options.cache, remote: options.remote, onStart: captureFeedback })
  const { refresh } = directory
  const reload = React.useCallback(() => { void refresh() }, [refresh])
  return {
    locale,
    t,
    error: error.cache === options.cache && error.remote === options.remote && error.message !== null ? expertMessage(error.message, t) : '',
    setError,
    captureFeedback,
    directory,
    reload,
    snapshot: directory.snapshot,
    experts: directory.experts,
  }
}
