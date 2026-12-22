/** Preview dialog for one library file; the official document bodies render its content. */
import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from './LibraryDocument.tsx'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LibraryEntry } from '@deepseek-harness/product/library'
import type { LibraryText } from './library-data.ts'
import { libraryFileIdentity, readLibraryFile, useLibraryRequests } from './library-data.ts'
import { useResultFocus } from './useResultFocus.ts'
import { productErrorMessage } from './product-errors.ts'
import css from '../DeepSeekHarnessProduct.module.css'
/** Preview an immutable selected file without replacing the original preview implementation.
 * @param props Exact library entry and native document factory.
 * @returns Read-only preview and a separate native save action.
 */
export function LibraryPreview({
  entry,
  renderFactorySlot,
  t,
  onClose,
}: PropsRenderFactories & {
  readonly entry: LibraryEntry
  readonly t: LibraryText
  readonly onClose: () => void
}): ReactNode {
  const request = useLibraryRequests()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<unknown>()
  const writing = useRef(false)
  const feedback = useRef<HTMLDivElement>(null)
  const downloadButton = useRef<HTMLButtonElement>(null)
  const captureFeedback = useResultFocus(feedback, downloadButton)
  const { libraryId, id, sha256 } = entry
  const file = useMemo(() => libraryFileIdentity({ libraryId, id, sha256 }), [libraryId, id, sha256])
  const read = useCallback(
    (signal: AbortSignal) => readLibraryFile(request, file, signal),
    [request, file],
  )
  const renderOffice = useCallback(
    (signal: AbortSignal) => readLibraryFile(request, { ...file, rendered: true }, signal),
    [request, file],
  )
  const failureText = useCallback((failure: unknown) => productErrorMessage(failure, t, 'libraryReadFailed'), [t])
  const download = useCallback(async () => {
    if (writing.current) return
    writing.current = true
    setPending(true)
    try {
      await request('library.files.download', file)
      captureFeedback()
      setError(undefined)
    } catch (failure) {
      setError(failure)
    } finally {
      writing.current = false
      setPending(false)
    }
  }, [captureFeedback, file, request])
  const startDownload = useCallback(() => {
    void download()
  }, [download])
  return (
    <Modal
      open
      title={entry.name}
      closeLabel={t('close')}
      onClose={onClose}
      className={`${css.detailModal} ${css.libraryPreview}`}
      contentClassName={css.detailModalContent as string}
      footer={
        <div className={css.libraryMutationFooter}>
          <div ref={feedback} className={css.feedbackResult}>
            <span aria-hidden="true">{t('libraryDownloadFailed')}</span>
            {error !== undefined && <p role="alert" tabIndex={0} className={css.catalogError}>{productErrorMessage(error, t, 'libraryDownloadFailed')}</p>}
          </div>
          <div className={css.detailActions}>
            <Button
              ref={downloadButton}
              variant="outline"
              aria-disabled={pending}
              aria-busy={pending}
              onClick={startDownload}
            >
              {t('libraryDownload')}
            </Button>
            <Button variant="primary" onClick={onClose}>
              {t('close')}
            </Button>
          </div>
        </div>
      }
    >
      {renderFactorySlot(
        'product.library.document',
        { fileName: entry.name, read, renderOffice, revision: entry.sha256 ?? '', failureText },
        { fallback: <p role="alert">{t('unavailable')}</p> },
      )}
    </Modal>
  )
}
