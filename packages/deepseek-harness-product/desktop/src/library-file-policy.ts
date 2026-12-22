/** Validated product file limits, independently configurable from official renderers. */
import { z } from 'zod'

const boundedInteger = z.number().int().positive().max(2 ** 31 - 1)
/** File limits validated before creating desktop transfer resources. */
export const libraryFilePolicySchema = z.strictObject({
  previewMaxBytes: boundedInteger.default(32 * 1024 * 1024),
  spreadsheetMaxBytes: boundedInteger.default(16 * 1024 * 1024),
  officeInputMaxBytes: boundedInteger.default(50 * 1024 * 1024),
  officeOutputMaxBytes: boundedInteger.default(100 * 1024 * 1024),
  downloadMaxBytes: boundedInteger.default(250 * 1024 * 1024),
  uploadMaxBytes: boundedInteger.default(50 * 1024 * 1024),
  transferLifetimeMs: boundedInteger.default(15 * 60_000),
  fileRequestTimeoutMs: boundedInteger.max(1_800_000).default(5 * 60_000),
  accessCheckIntervalMs: boundedInteger.max(60_000).default(5000),
  maxTransfers: boundedInteger.max(64).default(8),
}).prefault({})

/** Deployment-specific limits for temporary files and preview transport. */
export type LibraryFilePolicy = Readonly<z.infer<typeof libraryFilePolicySchema>>
