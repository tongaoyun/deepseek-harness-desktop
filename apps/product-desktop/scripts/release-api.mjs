/** HTTP transport and credentials shared by the desktop release workflows. */
import { Readable } from 'node:stream'

/** Owner and repository names used in release API paths and public feeds. */
export const releaseRepository = /^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.-]*$/u

/** Read a required, trimmed release setting without including its value in diagnostics. */
export function requiredReleaseSetting(name) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`${name} is required`)
  return value
}

/** Resolve the same internal API prefix and credential for publication and retention. */
export function giteaReleaseConnection() {
  const base = requiredReleaseSetting('GITEA_API_URL').replace(/\/$/u, '')
  const url = new URL(base)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Invalid Gitea API URL')
  }
  const authorization = process.env.GITEA_TOKEN
    ? `token ${process.env.GITEA_TOKEN}` : `Basic ${Buffer.from(`${requiredReleaseSetting('GITEA_USERNAME')}:${requiredReleaseSetting('GITEA_PASSWORD')}`).toString('base64')}`
  return { base, client: apiClient(base, authorization) }
}

const transientCodes = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN',
  'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT', 'UND_ERR_RES_CONTENT_LENGTH_MISMATCH'])

function networkFailure(error) {
  const pending = [error]
  const codes = new Set()
  let timeout = false
  let transportError = false
  for (let count = 0; pending.length && count < 16; count++) {
    const current = pending.shift()
    if (!current || typeof current !== 'object') continue
    if (transientCodes.has(current.code)) codes.add(current.code)
    if (current.name === 'TimeoutError') timeout = true
    if (current instanceof TypeError && current.message === 'fetch failed') transportError = true
    pending.push(current.cause)
    if (current instanceof AggregateError) pending.push(...current.errors)
  }
  const status = error?.status
  const retryable = timeout || codes.size > 0 || transportError || [408, 429, 500, 502, 503, 504].includes(status)
  if (status) return { retryable, detail: `HTTP ${status}` }
  if (timeout) return { retryable, detail: 'TIMEOUT' }
  return { retryable, detail: [...codes].join(', ') || 'NETWORK_ERROR' }
}

/**
 * Retry complete, repeatable reads only; report safe codes rather than credential-bearing exception text.
 * @param {Function} operation Complete read operation, including body consumption.
 * @param {object} options Safe label and optional test transport timing.
 * @returns {Promise<unknown>} Completed read result.
 */
export async function retryReleaseRead(operation, { label, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  progress = console.warn } = {}) {
  for (let attempt = 0; ; attempt++) {
    try { return await operation() }
    catch (error) {
      const failure = networkFailure(error)
      if (!failure.retryable) throw error
      if (attempt === 3) {
        const exhausted = new Error(`${label} failed after 4 attempts (${failure.detail})`, { cause: error })
        exhausted.status = error.status
        exhausted.retryableReleaseRead = true
        throw exhausted
      }
      progress(`${label} retry ${attempt + 1}/3 (${failure.detail})`)
      await sleep(1000 * 2 ** attempt)
    }
  }
}

async function response(url, headers, options = {}) {
  const { fetchImpl = fetch, ...requestOptions } = options
  let result
  try {
    result = await fetchImpl(url, { ...requestOptions, headers: { ...headers, ...options.headers }, redirect: 'manual',
      signal: AbortSignal.timeout(options.timeoutMs ?? 60_000), duplex: options.body instanceof Readable ? 'half' : undefined })
  } catch (error) {
    throw new Error(`Release transfer ${options.method ?? 'GET'} ${new URL(url).host} failed (${networkFailure(error).detail})`, { cause: error })
  }
  if (result.status >= 300 && result.status < 400 && options.download === true) {
    const location = result.headers.get('location')
    await result.body?.cancel()
    const target = location && new URL(location, url)
    const sameOrigin = target && target.origin === new URL(url).origin
    if (!target || !(target.protocol === 'https:' || sameOrigin && target.protocol === 'http:')
      || (options.redirects ?? 0) >= 5) throw new Error('Invalid artifact download redirect')
    // Signed blob downloads never receive repository credentials.
    return response(target.href, sameOrigin ? headers : {}, { download: true, fetchImpl, timeoutMs: options.timeoutMs, redirects: (options.redirects ?? 0) + 1 })
  }
  if (!result.ok) {
    await result.body?.cancel()
    const error = new Error(`Release HTTP request failed (${result.status})`)
    error.status = result.status
    throw error
  }
  return result
}

/** @param {string} base API URL. @param {string} authorization Controlled credential. @param {object} transport Optional isolated test transport. @returns {object} HTTP adapter with selectable download media type. */
export function apiClient(base, authorization, transport = {}) {
  const headers = { Accept: 'application/json', ...transport.headers, Authorization: authorization }
  const origin = new URL(base).origin
  const apiUrl = path => {
    const url = new URL(base + path)
    if (!path.startsWith('/') || url.origin !== origin) throw new Error('Invalid release API path')
    return url.href
  }
  return {
    request: async (method, path, body) => {
      const operation = async () => {
        const result = await response(apiUrl(path), headers, { method, fetchImpl: transport.fetchImpl, timeoutMs: transport.timeoutMs,
          ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }) })
        try { return result.status === 204 ? {} : await result.json() }
        catch (error) {
          if (error instanceof SyntaxError) {
            const invalid = new Error('Invalid release API JSON response', { cause: error })
            invalid.invalidReleaseResponse = true
            throw invalid
          }
          throw error
        }
      }
      const label = `Release ${method} ${new URL(base).host}${path.split('?')[0]}`
      if (method === 'GET') return retryReleaseRead(operation, { ...transport, label })
      try { return await operation() }
      catch (error) {
        const failure = networkFailure(error)
        if (!failure.retryable && error.invalidReleaseResponse !== true) throw error
        const detail = error.invalidReleaseResponse === true ? 'INVALID_JSON' : failure.detail
        const uncertain = new Error(`${label} failed (${detail}); reconcile before retrying`, { cause: error })
        uncertain.uncertainReleaseMutation = true
        throw uncertain
      }
    },
    download: async (path, { accept = 'application/octet-stream' } = {}) => (await response(apiUrl(path), { ...headers, Accept: accept },
      { download: true, fetchImpl: transport.fetchImpl, timeoutMs: 15 * 60_000 })).body,
    response: (url, options) => {
      const target = new URL(url)
      if (target.origin !== origin && !(base === 'https://api.github.com' && target.origin === 'https://uploads.github.com')) {
        throw new Error('Release transfer cannot forward credentials to another origin')
      }
      return response(url, headers, { fetchImpl: transport.fetchImpl, ...options })
    },
  }
}
