import { useCallback, type RefCallback, type RefObject } from 'react'

/** Register one list item's element so its owner can focus it by key.
 * @param elements Owner's mounted elements by key.
 * @param key Stable item key.
 * @returns Ref that adds the element on mount and removes it on unmount.
 */
export function useKeyedRef<T extends HTMLElement>(elements: RefObject<Map<string, T>>, key: string): RefCallback<T> {
  return useCallback((node: T | null) => {
    if (node) elements.current.set(key, node)
    else elements.current.delete(key)
  }, [elements, key])
}
