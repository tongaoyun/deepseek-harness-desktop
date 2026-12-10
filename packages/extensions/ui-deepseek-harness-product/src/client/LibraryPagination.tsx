import { useCallback } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LibraryText } from './library-data.ts'
import css from '../DeepSeekHarnessProduct.module.css'

/** Switch between confirmed result pages while keeping the current button focusable.
 * @param props Current page, result count in pages, navigation lock and destination setter.
 * @returns The previous and next controls, hidden for single-page results.
 */
export function LibraryPagination({ page, pages, locked, onChange, t, variant = 'ghost', size = 'sm', className = css.libraryPagination }: {
  readonly page: number
  readonly pages: number
  readonly locked: boolean
  readonly onChange: (page: number) => void
  readonly t: LibraryText
  readonly variant?: 'outline' | 'ghost'
  readonly size?: 'sm' | 'md'
  readonly className?: string | undefined
}) {
  const canGoBack = !locked && page > 1
  const canGoForward = !locked && page < pages
  const previous = useCallback(() => { if (canGoBack) onChange(page - 1) }, [canGoBack, onChange, page])
  const next = useCallback(() => { if (canGoForward) onChange(page + 1) }, [canGoForward, onChange, page])
  return <div className={className} hidden={page <= 1 && pages <= 1}>
    <Button variant={variant} size={size} aria-disabled={!canGoBack} onClick={previous}>{t('libraryPrevious')}</Button>
    <span>{page} / {Math.max(1, pages)}</span>
    <Button variant={variant} size={size} aria-disabled={!canGoForward} onClick={next}>{t('libraryNext')}</Button>
  </div>
}
