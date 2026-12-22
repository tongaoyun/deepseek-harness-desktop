/** Read cancellation again after an await; a direct `signal.aborted` check stays narrowed to its first result.
 * @param signal Operation cancellation.
 * @returns Whether the operation is cancelled now.
 */
export function isAborted(signal: AbortSignal): boolean {
  return signal.aborted
}
