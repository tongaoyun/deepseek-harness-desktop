/** Publication request handed from the expert library to its host page. */

/** One expert or team offered for company publication. */
export interface ContentSubmission {
  /** Display name shown for confirmation. */
  readonly name: string
  /** Read the complete package when the user continues. */
  readonly prepare: (signal: AbortSignal) => Promise<{ readonly resourceKey: string; readonly files: Record<string, string> }>
}

/** Open the host's publication dialog; hosts without publication omit it and the action stays hidden. */
export type SubmitContent = (submission: ContentSubmission) => void
