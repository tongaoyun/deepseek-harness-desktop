import { useCallback, useLayoutEffect, useRef } from 'react'

/** Keep one function identity across renders while running the latest handler.
 * The result is for events and effects; calling it while rendering runs the previously committed handler.
 * @param handler Handler closing over the current render.
 * @returns Stable function forwarding to the last committed handler.
 */
export function useEventHandler<Args extends unknown[], Result>(handler: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(handler)
  useLayoutEffect(() => { latest.current = handler })
  return useCallback((...args: Args) => latest.current(...args), [])
}
