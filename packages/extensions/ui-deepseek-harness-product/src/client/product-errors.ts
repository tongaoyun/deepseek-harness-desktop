/** Localized public diagnostics for product operations. */
import { productFailure } from '@deepseek-harness/product/errors'
import type { DeepSeekHarnessProductKey } from '../locales.ts'

/** Retained failure data formatted in the active locale when rendered. */
export interface ProductFailureReport {
  /** Failure returned by the operation. */
  readonly failure: unknown
  /** Localized fallback for unrecognized failures. */
  readonly fallback: DeepSeekHarnessProductKey
}

const messageKeys: Readonly<Record<string, DeepSeekHarnessProductKey>> = {
  EMPLOYEE_UNAUTHORIZED: 'employeeSignInRequired',
  PRODUCT_HOST_IDENTITY_CHANGED: 'employeeHostRestartRequired',
  METHOD_NOT_ALLOWED: 'serverFeatureUnavailable',
  NOT_FOUND: 'serverFeatureUnavailable',
  FEEDBACK_INVALID: 'feedbackSendFailed',
  FEEDBACK_IMAGES_INVALID: 'feedbackImagesInvalid',
  EXTENSION_VERSION_CONFLICT: 'resourceConflict',
  EXTENSION_REQUEST_TIMEOUT: 'extensionRequestTimeout',
  EXTENSION_OWNER_REQUIRED: 'ownerRequired',
  EXTENSION_REVIEW_CONFLICT: 'resourceConflict',
  ORGANIZATION_EMPLOYEE_UNMAPPED: 'organizationEmployeeUnmapped',
  ORGANIZATION_EMPLOYEE_INACTIVE: 'organizationEmployeeInactive',
  ORGANIZATION_SOURCE_INVALID: 'organizationSourceInvalid',
  ORGANIZATION_SYNC_EXPIRED: 'organizationSyncExpired',
  ORGANIZATION_SERVICE_UNAVAILABLE: 'organizationServiceUnavailable',
  IDEMPOTENCY_OPERATION_UNKNOWN: 'libraryOutcomeUnknown',
  LIBRARY_ACCESS_DENIED: 'libraryAccessDenied',
  LIBRARY_ACCESS_REVOKED: 'libraryAccessDenied',
  LIBRARY_MANAGEMENT_FORBIDDEN: 'libraryManageDenied',
  LIBRARY_CONFLICT: 'libraryConflict',
  LIBRARY_PREVIEW_SOURCE_CHANGED: 'libraryConflict',
  LIBRARY_NOT_EMPTY: 'libraryNotEmpty',
  LIBRARY_FILE_INVALID: 'libraryFileInvalid',
  LIBRARY_SELECTION_CONFLICT: 'librarySelectionConflict',
  LIBRARY_UPLOAD_TOO_MANY_FILES: 'libraryUploadTooManyFiles',
  LIBRARY_UPLOAD_TOO_MANY_FOLDERS: 'libraryUploadTooManyFolders',
  LIBRARY_UPLOAD_TOO_DEEP: 'libraryUploadTooDeep',
  LIBRARY_UPLOAD_TOTAL_TOO_LARGE: 'libraryUploadTotalTooLarge',
  LIBRARY_PREVIEW_TOO_LARGE: 'libraryPreviewTooLarge',
  LIBRARY_PREVIEW_INVALID: 'libraryPreviewInvalid',
  LIBRARY_PREVIEW_UNAVAILABLE: 'libraryPreviewUnavailable',
  LIBRARY_OFFICE_PREVIEW_UNAVAILABLE: 'libraryPreviewUnavailable',
  LIBRARY_PREVIEW_BUSY: 'libraryPreviewBusy',
  LIBRARY_PREVIEW_TIMEOUT: 'extensionRequestTimeout',
  LIBRARY_PREVIEW_EXPIRED: 'libraryPreviewExpired',
  LIBRARY_DOWNLOAD_DIRECTORY_EXPIRED: 'libraryDownloadDirectoryExpired',
}

/** Limits and conditions the message states completely; a diagnostic code would add nothing. */
const plainCodes: ReadonlySet<string> = new Set([
  'EMPLOYEE_UNAUTHORIZED', 'PRODUCT_HOST_IDENTITY_CHANGED', 'LIBRARY_UPLOAD_TOO_MANY_FILES', 'LIBRARY_UPLOAD_TOO_MANY_FOLDERS',
  'LIBRARY_UPLOAD_TOO_DEEP', 'LIBRARY_UPLOAD_TOTAL_TOO_LARGE', 'LIBRARY_PREVIEW_TOO_LARGE',
])

const batchFailures: ReadonlySet<string> = new Set([
  'EMPLOYEE_UNAUTHORIZED', 'PRODUCT_HOST_IDENTITY_CHANGED', 'LIBRARY_ACCESS_DENIED', 'LIBRARY_ACCESS_REVOKED',
  'LIBRARY_MANAGEMENT_FORBIDDEN', 'LIBRARY_DOWNLOAD_DIRECTORY_EXPIRED',
])

/** Whether a failure applies to every remaining item, so a batch stops instead of repeating it.
 * @param error - Failure of one item.
 * @returns True for lost sign-in, permission or destination.
 */
export function stopsBatch(error: unknown): boolean {
  return batchFailures.has(productFailure(error).code)
}

/** Whether reading the same file again can only fail the same way.
 * @param error - Preview failure returned by product transport.
 * @returns True for files over the preview limit or with invalid content.
 */
export function isPermanentPreviewFailure(error: unknown): boolean {
  return ['LIBRARY_PREVIEW_TOO_LARGE', 'LIBRARY_PREVIEW_INVALID'].includes(productFailure(error).code)
}

/** Format recognized public failures without displaying remote exception text.
 * @param error - Failure returned by product transport.
 * @param t - Current locale dictionary.
 * @param fallback - Message for unrecognized failures.
 * @returns Localized cause, with diagnostic codes only for failures requiring investigation.
 */
export function productErrorMessage(error: unknown, t: (key: DeepSeekHarnessProductKey) => string,
  fallback: DeepSeekHarnessProductKey): string {
  const failure = productFailure(error)
  const key = Object.hasOwn(messageKeys, failure.code) ? messageKeys[failure.code] : undefined
  const message = key === undefined ? t(fallback) : t(key)
  if (plainCodes.has(failure.code)) return message
  return `${message}${key === undefined ? '' : ` (${failure.code})`}`
}
