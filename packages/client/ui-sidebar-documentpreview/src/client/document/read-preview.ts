/** Settlement of a preview source within the lifetime of its current read. */
export type PreviewRead<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: unknown }

/**
 * Deliver one read outcome only while its preview and request are current.
 * @param read - Authorized reader for the active source.
 * @param signal - Read lifetime including cancellation on source changes.
 * @param settle - Preview owner's state transition.
 */
export function readPreview<T>(
  read: (signal: AbortSignal) => Promise<T>, signal: AbortSignal, settle: (result: PreviewRead<T>) => void,
): void {
  if (signal.aborted) return
  const fail = (error: unknown): void => {
    if (!signal.aborted) settle({ ok: false, error })
  }
  let pending: Promise<T>
  try {
    pending = read(signal)
  } catch (error) {
    fail(error)
    return
  }
  void pending.then((value) => {
    if (!signal.aborted) settle({ ok: true, value })
  }, fail)
}
