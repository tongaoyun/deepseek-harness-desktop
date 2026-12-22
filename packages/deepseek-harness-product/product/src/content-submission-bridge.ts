/** Native company-content submission access; credentials remain in the authenticated API client. */
import { z } from 'zod'
import { fitsEncodedContentLimits } from './content-paths.ts'
import { companyResourceRevision, companyResourceVersionSchema, contentDigest, filesBelongToResource, validateContentFiles } from './company-content.ts'
import { ProductInternalError } from './errors.ts'
import type { DeepSeekHarnessApiClient } from './http-client.ts'

/** List the employee's own submissions, or validate one resource and read its review status or submit it idempotently.
 * @param method - Product-owned submission operation.
 * @param input - Page number, or renderer files and native resource key, without identity claims.
 * @param api - Main-process authenticated client.
 * @param lifetime - Caller and employee-identity cancellation.
 * @returns A page of submissions, or review status and safe business results.
 */
export async function invokeContentSubmission(method: string, input: Readonly<Record<string, unknown>>,
  api: Pick<DeepSeekHarnessApiClient, 'request' | 'list'>, lifetime: AbortSignal): Promise<unknown> {
  if (method === 'content.submissions.list') {
    const { page } = z.object({ page: z.number().int().min(1) }).strict().parse(input)
    return api.list('/api/v1/company-content/submissions', page, 20, lifetime)
  }
  const candidate = z.object({ resourceKey: companyResourceVersionSchema.shape.resourceKey,
    files: z.record(z.string(), z.string()), catalog: companyResourceVersionSchema.shape.catalog.optional() }).strict().parse(input)
  if (!fitsEncodedContentLimits(candidate.files)) throw new ProductInternalError('提交内容超过大小限制', 'PRODUCT_LIMIT_REACHED')
  const files = validateContentFiles(candidate.files)
  const paths = Object.keys(files)
  if (!filesBelongToResource(candidate.resourceKey, paths)) throw new ProductInternalError('一次只能提交一个专家或专家团', 'PRODUCT_INVALID_REQUEST')
  const sha256 = contentDigest(files)
  if (method === 'content.submissions.inspect') {
    const revision = companyResourceRevision(sha256, candidate.catalog ?? {})
    const status = await api.request('/api/v1/company-content/submission-status?' + new URLSearchParams({ resourceKey: candidate.resourceKey, sha256, revision }).toString(), { signal: lifetime })
    return { sha256, fileCount: paths.length, status }
  }
  return api.request('/api/v1/company-content/submissions', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...candidate, files, sha256 }), signal: lifetime })
}
