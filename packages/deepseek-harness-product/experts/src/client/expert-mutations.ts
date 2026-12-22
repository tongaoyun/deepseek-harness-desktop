import { errorMessage } from '@deepseek-ai/dsh-error'
import { type ExpertClientState } from './client-state.ts'
import { type CatalogState } from './catalog.ts'
import { type TypertRemoteNamespaceMap } from '@deepseek-ai/dsh-typert-protocol'
import { zh, type AgencyKey } from './locales.ts'
import { ExpertError } from '../expert-error.ts'
import { isExpertConflict } from '../expert-contract.ts'

/** 本插件 Remote 命名空间的 client 侧 face（ctx.remote.agencyAgents 的形状）。 */
export type AgencyAgentsRemoteApi = TypertRemoteNamespaceMap['agencyAgents']


/** The selected expert is missing, disabled, or has a conflicting name. */
export class ExpertUnavailableError extends ExpertError {
  constructor() {
    super('The selected expert is unavailable', 'EXPERT_DISABLED')
    this.name = 'ExpertUnavailableError'
  }
}

/** Localized notice, or the original failure with its refresh outcome; text parameters may name another entry. */
export type ExpertMessage =
  | { readonly key: AgencyKey; readonly params?: { readonly field: AgencyKey } }
  | { readonly failure: unknown; readonly refreshed?: boolean }

export function expertMessage(message: ExpertMessage, t: (key: AgencyKey, params?: Record<string, string>) => string): string {
  if ('key' in message) return message.params ? t(message.key, { field: t(message.params.field) }) : t(message.key)
  const { failure, ...options } = message
  return writeErrorMessage(failure, { ...options, t })
}

/** 将选择不可用和写入冲突映射到 agency 词条；其他错误返回 null。 */
export function writeErrorKey(error: unknown, options?: { readonly refreshed?: boolean }): AgencyKey | null {
  if (error instanceof ExpertUnavailableError) return 'custom.unavailable'
  if (isExpertConflict(error)) {
    if (options?.refreshed === true) return 'error.conflict.refreshed'
    if (options?.refreshed === false) return 'error.conflict.refreshFailed'
    return 'error.conflict'
  }
  return null
}

/** 写失败时的用户可见文案。冲突场景必须显式传入 refreshed；传入 t 时按当前语言翻译。 */
export function writeErrorMessage(
  error: unknown,
  options?: { readonly refreshed?: boolean; readonly t?: (key: AgencyKey) => string },
): string {
  const key = writeErrorKey(error, options)
  if (key !== null) return (options?.t ?? ((item: AgencyKey) => zh[item]))(key)
  return errorMessage(error)
}

/** Save a selection for the current Host; reset or disposal rejects the receipt with AbortError.
 * @param remote Native expert Remote.
 * @param cache Catalog that owns the Host lifetime and accepted revision.
 * @param enabled Expert identifiers to enable.
 * @param expectedRevision Settings revision used for conflict detection.
 * @param signal Optional cancellation for the initiating operation.
 * @returns Accepted selection in the current catalog.
 */
export async function writeEnabled(remote: Pick<AgencyAgentsRemoteApi, 'setEnabled'>, cache: Pick<ExpertClientState, 'catalog'>, enabled: ReadonlySet<string>, expectedRevision: number, signal?: AbortSignal): Promise<CatalogState> {
  const lifetime = signal ? AbortSignal.any([signal, cache.catalog.signal]) : cache.catalog.signal
  lifetime.throwIfAborted()
  const result = await remote.setEnabled([...enabled], expectedRevision, lifetime)
  lifetime.throwIfAborted()
  if (!result.ok) throw result.error
  return cache.catalog.acceptEnabled(result.value)
}
