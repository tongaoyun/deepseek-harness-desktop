import { HarnessError } from '@deepseek-ai/dsh-error'

/** Every machine-routable expert and expert team failure. */
export const EXPERT_ERROR_CODES = [
  'EXPERT_AMBIGUOUS',
  'EXPERT_CLEANUP_FAILED',
  'EXPERT_CONFLICT',
  'EXPERT_CONTEXT_UNAVAILABLE',
  'EXPERT_DISABLED',
  'EXPERT_INVALID_CONTENT',
  'EXPERT_INVALID_INPUT',
  'EXPERT_LIMIT_REACHED',
  'EXPERT_NOT_FOUND',
  'EXPERT_READ_ONLY',
  'EXPERT_STALE_STATE',
  'EXPERT_UNAVAILABLE',
  'EXPERT_UNSUPPORTED_PROVIDER',
] as const

/** One expert failure code. */
export type ExpertErrorCode = typeof EXPERT_ERROR_CODES[number]

/** Expert catalog, package, delegation, or team failure; the message is already localized for its reader. */
export class ExpertError extends HarnessError {
  declare readonly code: ExpertErrorCode

  constructor(message: string, code: ExpertErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'ExpertError'
  }
}
