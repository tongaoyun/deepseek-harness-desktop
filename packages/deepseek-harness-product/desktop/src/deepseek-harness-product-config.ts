/** Resolve product configuration in the credential-owning desktop module. */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { libraryFilePolicySchema } from './library-file-policy.ts'
import { ProductInternalError } from '@deepseek-harness/product/errors'

const productConfigSchema = z.strictObject({
  version: z.literal(1, { error: 'Product configuration must use schema version 1' }),
  serverUrl: z.unknown().optional(),
  libraryFiles: libraryFilePolicySchema,
  support: z.strictObject({
    heartbeatIntervalMs: z.number().int().min(60_000).max(3_600_000),
    reportIntervalMs: z.number().int().max(86_400_000),
  }).refine(value => value.reportIntervalMs >= value.heartbeatIntervalMs,
    { path: ['reportIntervalMs'], message: 'Report interval must be at least the heartbeat interval' }),
  companyContentRefreshIntervalMs: z.number().int().min(1000).max(3_600_000),
})

/** Inputs used to locate and validate the packaged product configuration. */
export interface DeepSeekHarnessProductConfigOptions {
  readonly packaged: boolean
  readonly resourcesPath: string
  readonly environment?: NodeJS.ProcessEnv
  readonly readFile?: (path: string) => string
}

/** Validated deployment settings shared by one desktop extension lifetime. */
export type DeepSeekHarnessProductConfig = Readonly<
  Omit<z.infer<typeof productConfigSchema>, 'version' | 'serverUrl'> & { readonly serverUrl: string }
>

function validateServerUrl(value: unknown, source: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ProductInternalError(`deepseek-harness product: ${source} must define a non-empty serverUrl`, 'PRODUCT_INVALID_CONFIG')
  }
  let url: URL
  try { url = new URL(value.trim()) } catch {
    throw new ProductInternalError(`deepseek-harness product: ${source} serverUrl must be an absolute HTTP(S) URL`, 'PRODUCT_INVALID_CONFIG')
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username !== '' || url.password !== ''
    || url.search !== '' || url.hash !== '' || !['', '/'].includes(url.pathname)) {
    throw new ProductInternalError(`deepseek-harness product: ${source} serverUrl must be an HTTP(S) origin without credentials, path, query, or fragment`, 'PRODUCT_INVALID_CONFIG')
  }
  return url.origin
}

/**
 * Read deployment settings once before starting product resources. Packaged apps
 * always use their server origin; development may override only the origin.
 * @param options - Runtime paths and optional development environment.
 * @returns Validated settings retained for this extension's lifetime; unreadable or invalid resources throw.
 */
export function resolveDeepSeekHarnessProductConfig(options: DeepSeekHarnessProductConfigOptions): DeepSeekHarnessProductConfig {
  const path = options.packaged
    ? join(options.resourcesPath, 'deepseek-harness', 'product.json')
    : fileURLToPath(new URL('../resources/product.json', import.meta.url))
  let document: unknown
  try {
    const raw = (options.readFile ?? ((file: string) => readFileSync(file, 'utf8')))(path)
    document = JSON.parse(raw)
  } catch (error) {
    throw new ProductInternalError(`deepseek-harness product: unable to read ${path}`, 'PRODUCT_INVALID_CONFIG', { cause: error })
  }
  const { version: _version, serverUrl: configuredUrl, ...policies } = productConfigSchema.parse(document)
  const environment = options.environment ?? process.env
  const developmentOverride = options.packaged ? undefined : environment.DEEPSEEK_HARNESS_SERVER_URL?.trim()
  const serverUrl = developmentOverride !== undefined && developmentOverride !== ''
    ? validateServerUrl(developmentOverride, 'DEEPSEEK_HARNESS_SERVER_URL')
    : validateServerUrl(configuredUrl, path)
  return { ...policies, serverUrl }
}
