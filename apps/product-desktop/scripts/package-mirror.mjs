/** Publish verified release bytes through Gitea's public generic-package download route. */
import { digestDesktopBytes, reconcileDesktopArtifacts } from './release-artifacts.mjs'
import { createReadStream } from 'node:fs'
import { gt } from 'semver'
import { PRODUCT_PACKAGE_URL } from './update-release.mjs'
import { mapReleaseWork } from './desktop-release.mjs'

/**
 * Add immutable files and verify every byte anonymously before exposing the release's latest feed.
 * Existing or uncertain writes are reconciled by listing files; matching files are read back, never replaced.
 * @param {object} release Complete, locally verified two-platform release.
 * @param {object} client Existing member-authenticated Gitea API client.
 * @param {string} apiBase Gitea API base for authenticated writes, including /api/v1.
 * @param {object} options Optional isolated anonymous read transport.
 * @returns {Promise<void>} All release files exist with matching size and SHA-256 and need no client credential.
 */
export async function publishPackageMirror(release, client, apiBase, { fetchImpl = fetch, packageUrl = PRODUCT_PACKAGE_URL } = {}) {
  const configured = new URL(packageUrl)
  const match = /\/api\/packages\/([^/]+)\/generic\/([^/]+)\/$/u.exec(configured.pathname)
  if (match === null || !['http:', 'https:'].includes(configured.protocol) || configured.username || configured.password
    || configured.search || configured.hash || !/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/u.test(release.version)) throw new Error('Invalid package mirror identity')
  const internal = new URL(apiBase)
  if (!['http:', 'https:'].includes(internal.protocol) || internal.username || internal.password
    || internal.search || internal.hash || !/\/api\/v1\/?$/u.test(internal.pathname)) throw new Error('Invalid Gitea API base')
  const [, owner, name] = match
  internal.pathname = internal.pathname.replace(/\/api\/v1\/?$/u, `/api/packages/${owner}/generic/${name}/${release.version}/`)
  const metadata = `/packages/${owner}/generic/${name}/${release.version}/files`
  let existing
  try { existing = await client.request('GET', metadata) }
  catch (error) { if (error.status !== 404) throw error; existing = [] }
  if (!Array.isArray(existing) || existing.some(file => !release.files.some(expected => expected.name === file.name))) {
    throw new Error('Package mirror contains unexpected files')
  }
  const verify = async file => {
    const result = await fetchImpl(new URL(`${release.version}/${file.name}`, configured), {
      redirect: 'error', signal: AbortSignal.timeout(15 * 60_000),
    })
    if (!result.ok) { await result.body?.cancel(); throw new Error(`Anonymous package download failed (${result.status})`) }
    const { size, digest } = await digestDesktopBytes(result.body, 'sha256', 'hex', file.size)
    if (size !== file.size || digest !== file.sha256) throw new Error('Package mirror checksum mismatch')
  }
  const transfer = async file => {
    if (!existing.some(item => item.name === file.name)) {
      const body = createReadStream(file.path)
      try {
        const response = await client.response(new URL(file.name, internal).href, { method: 'PUT', body,
          headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(file.size) }, timeoutMs: 15 * 60_000 })
        await response.body?.cancel()
      } finally { body.destroy() }
    }
    await verify(file)
  }
  await reconcileDesktopArtifacts(release.files, file => /^nightly(?:-mac)?\.yml$/u.test(file.name),
    files => mapReleaseWork(files, transfer))
}

/** The desktop reads this file without credentials to offer a manual update. */
export const LATEST_VERSION_PATH = '/api/packages/instudio/generic/deepseek-harness-desktop-latest/unsigned/latest.json'

/**
 * Point desktops at a published unsigned release; resuming an older build never moves them backwards.
 * @param {string} version Version whose Gitea release is already public.
 * @param {object} client Member-authenticated Gitea API client.
 * @param {string} apiBase Gitea API base, including /api/v1.
 * @returns {Promise<void>} The pointer names this version or a newer one.
 */
export async function publishLatestVersion(version, client, apiBase) {
  const url = apiBase.replace(/\/api\/v1\/?$/u, '') + LATEST_VERSION_PATH
  const read = async () => {
    try { return (await (await client.response(url)).json()).version }
    catch (error) { if (error.status === 404) return undefined; throw error }
  }
  const current = await read()
  if (current === version || current !== undefined && gt(current, version)) return
  // Generic packages cannot be overwritten in place.
  if (current !== undefined) await (await client.response(url, { method: 'DELETE' })).body?.cancel()
  await (await client.response(url, { method: 'PUT', body: JSON.stringify({ version }) })).body?.cancel()
  if (await read() !== version) throw new Error('Latest desktop version was not updated')
}
