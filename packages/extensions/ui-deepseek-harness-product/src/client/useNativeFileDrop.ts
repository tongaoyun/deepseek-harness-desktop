/** Accept files dragged from the operating system and resolve their native paths. */
import { useState, type HTMLAttributes } from 'react'
import { ProductInternalError } from '@deepseek-harness/product/errors'

/** Ignores in-app drags, so library rows keep their own move handling.
 * @param options Current availability and the owner of the dropped paths.
 * @returns Drag handlers for the receiving element and whether files are over it.
 */
export function useNativeFileDrop(options: {
  readonly blocked: () => boolean
  readonly onPaths: (paths: readonly string[]) => void
  readonly onError: (error: unknown) => void
}): { readonly dragging: boolean; readonly dropProps: HTMLAttributes<HTMLElement> } {
  const [dragging, setDragging] = useState(false)
  return { dragging, dropProps: {
    onDragOver: (event) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault(); event.stopPropagation()
      if (options.blocked()) { event.dataTransfer.dropEffect = 'none'; return }
      event.dataTransfer.dropEffect = 'copy'; setDragging(true)
    },
    onDragLeave: (event) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false)
    },
    onDrop: (event) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault(); event.stopPropagation(); setDragging(false)
      if (options.blocked() || event.dataTransfer.files.length === 0) return
      const bridge = (globalThis as { __DSH_HOST_PATHS__?: { pathFor: (file: File) => string } }).__DSH_HOST_PATHS__
      const paths = Array.from(event.dataTransfer.files, file => bridge?.pathFor(file) ?? '')
      if (paths.includes('')) options.onError(new ProductInternalError('Native file path unavailable', 'PRODUCT_UNAVAILABLE'))
      else options.onPaths(paths)
    },
  } }
}
