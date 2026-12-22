/** Search text that reaches the server once typing settles. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

const SETTLE_MS = 300

/** Applied search text and the handlers its input needs. */
export interface SearchText {
  /** Text to send with requests; clearing the input applies at once. */
  readonly applied: string
  /** Record typed text through `onQuery`. */
  readonly change: (value: string) => void
  /** Spread on the search input so text still being composed by an input method is never sent. */
  readonly compositionProps: { readonly onCompositionStart: () => void; readonly onCompositionEnd: () => void }
}

/** Apply typed text after a pause, and never during input-method composition.
 * @param options Controlled input text and its owner. `scope` names the listing the text belongs to; switching it applies its text at once.
 * `onSettle` runs together with each change of the applied text made by typing, for example to return to the first page.
 * @returns Applied text and input handlers.
 */
export function useSearchText(options: {
  readonly query: string
  readonly scope?: string
  readonly onQuery: (value: string) => void
  readonly onSettle: () => void
}): SearchText {
  const { query, scope = '' } = options
  const [settled, setSettled] = useState({ scope, text: query })
  const [composing, setComposing] = useState(false)
  const callbacks = useRef(options)
  callbacks.current = options
  const current = settled.scope === scope && query !== '' ? settled.text : query
  if (settled.scope !== scope || settled.text !== current) setSettled({ scope, text: current })
  useEffect(() => {
    if (composing || query === current) return
    const timer = setTimeout(() => {
      callbacks.current.onSettle()
      setSettled({ scope, text: query })
    }, SETTLE_MS)
    return () => { clearTimeout(timer) }
  }, [composing, current, query, scope])
  const applied = useRef(current)
  applied.current = current
  const change = useCallback((value: string) => {
    if (value === '' && applied.current !== '') callbacks.current.onSettle()
    callbacks.current.onQuery(value)
  }, [])
  const compositionProps = useMemo(() => ({
    onCompositionStart: () => { setComposing(true) },
    onCompositionEnd: () => { setComposing(false) },
  }), [])
  return { applied: current, change, compositionProps }
}
