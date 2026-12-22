/** Review results of the employee's own marketplace submissions. */
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { z } from 'zod'
import { Button, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import { LibraryPageSchema } from '@deepseek-harness/product/library'
import type { NS } from '../locales.ts'
import { useLibraryRequests } from './library-data.ts'
import { LibraryPagination } from './LibraryPagination.tsx'
import { observeEmployeeSession, productApi } from './product-api.ts'
import { productErrorMessage } from './product-errors.ts'
import { ProductLoading } from './ProductLoading.tsx'
import { useLibraryListing } from './useLibraryListing.ts'
import css from '../DeepSeekHarnessProduct.module.css'

const submissionPageSchema = LibraryPageSchema.extend({ data: z.array(z.object({
  id: z.string().min(1), name: z.string(), resourceKey: z.string().min(1),
  status: z.enum(['SUBMITTED', 'PUBLISHED', 'REJECTED']), reviewNote: z.string(), submittedAt: z.string(),
})).readonly() })
type SubmissionPage = z.infer<typeof submissionPageSchema>

const STATUS_LABELS = { SUBMITTED: 'submissionPending', PUBLISHED: 'submissionPublished', REJECTED: 'submissionRejected' } as const
const STATUS_TONES = { SUBMITTED: 'warning', PUBLISHED: 'success', REJECTED: 'danger' } as const

function SubmissionList({ t, onClose }: PropsLocale<typeof NS> & { readonly onClose: () => void }): ReactNode {
  const request = useLibraryRequests()
  const [page, setPage] = useState(1)
  const [result, setResult] = useState<SubmissionPage>()
  const { pending, failure, retry } = useLibraryListing<SubmissionPage>({
    identity: 'submissions', page, onPage: setPage,
    read: async signal => submissionPageSchema.parse(await request('content.submissions.list', { page }, signal)),
    accept: setResult,
    capture: useCallback(() => undefined, []),
  })
  return <Modal open title={t('submissionsTitle')} closeLabel={t('close')} onClose={onClose}
    className={`${css.detailModal} ${css.libraryModal} ${css.libraryDialog}`} contentClassName={css.detailModalContent as string}
    footer={<div className={css.libraryMutationFooter}>
      <div className={css.feedbackResult}>
        <span aria-hidden="true">{t('submissionsFailed')}</span>
        {failure && <p role="alert" className={css.catalogError}>{productErrorMessage(failure.error, t, 'submissionsFailed')}</p>}
      </div>
      <div className={css.detailActions}>
        {failure && <Button variant="outline" aria-disabled={pending} aria-busy={pending} onClick={retry}>{t('retry')}</Button>}
        <LibraryPagination page={page} pages={result?.totalPages ?? 0} locked={pending} onChange={setPage} t={t} />
      </div>
    </div>}>
    {!result && !failure && <ProductLoading label={t('loading')} />}
    {result?.data.length === 0 && <p>{t('submissionsEmpty')}</p>}
    {result && result.data.length > 0 && <ul className={css.submissionList} aria-label={t('submissionsTitle')} aria-busy={pending}>
      {result.data.map(item => <li key={item.id}>
        <div>
          <strong>{item.name || item.resourceKey}</strong>
          <Tag tone={STATUS_TONES[item.status]}>{t(STATUS_LABELS[item.status])}</Tag>
        </div>
        <time dateTime={item.submittedAt}>{new Date(item.submittedAt).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}</time>
        {item.reviewNote && <p>{t('submissionNote', { note: item.reviewNote })}</p>}
      </li>)}
    </ul>}
  </Modal>
}

/** Read submissions each time the dialog opens and close it when the employee changes.
 * @param props Localized text and the subscription that opens the dialog.
 * @returns The open dialog, or nothing.
 */
export function CompanySubmissions({ t, subscribeSubmissions }: PropsLocale<typeof NS> & {
  /** Receive open requests while mounted; returns the unsubscriber. */
  readonly subscribeSubmissions: (listener: () => void) => () => void
}): ReactNode {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => { setOpen(false) }, [])
  useEffect(() => {
    const unsubscribe = subscribeSubmissions(() => { setOpen(true) })
    const unsubscribeSession = observeEmployeeSession(productApi(), (_session, changed) => { if (changed) close() })
    return () => { unsubscribe(); unsubscribeSession() }
  }, [close, subscribeSubmissions])
  return open ? <SubmissionList t={t} onClose={close} /> : null
}
