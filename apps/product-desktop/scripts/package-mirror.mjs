/** Publish verified release bytes through Gitea's public generic-package download route. */
import { digestDesktopBytes, reconcileDesktopArtifacts } from './release-artifacts.mjs'
import { createReadStream } from 'node:fs'
import { gt } from 'semver'
import { PRODUCT_PACKAGE_URL } from './update-release.mjs'
import { mapReleaseWork } from './desktop-release.mjs'

/** Upload one missing file, then verify its size and SHA-256 through the credential-free download route. */
async function transferFile(file, client, { exists, uploadUrl, downloadUrl, fetchImpl }) {
  if (!exists) {
    const body = createReadStream(file.path)
    try {
      const response = await client.response(uploadUrl.href, { method: 'PUT', body,
        headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(file.size) }, timeoutMs: 15 * 60_000 })
      await response.body?.cancel()
    } finally { body.destroy() }
  }
  const result = await fetchImpl(downloadUrl, { redirect: 'error', signal: AbortSignal.timeout(15 * 60_000) })
  if (!result.ok) { await result.body?.cancel(); throw new Error(`Anonymous package download failed (${result.status})`) }
  const { size, digest } = await digestDesktopBytes(result.body, 'sha256', 'hex', file.size)
  if (size !== file.size || digest !== file.sha256) throw new Error('Package mirror checksum mismatch')
}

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
  const transfer = file => transferFile(file, client, { exists: existing.some(item => item.name === file.name), fetchImpl,
    uploadUrl: new URL(file.name, internal), downloadUrl: new URL(`${release.version}/${file.name}`, configured) })
  await reconcileDesktopArtifacts(release.files, file => /^nightly(?:-mac)?\.yml$/u.test(file.name),
    files => mapReleaseWork(files, transfer))
}

/** Holds only the current unsigned installers and latest.json, all readable without credentials. */
export const LATEST_PACKAGE = 'deepseek-harness-desktop-latest/unsigned'

/**
 * Offer unsigned installers without login, then point desktops at them and drop the previous installers.
 * Resuming an older build changes nothing.
 * @param {object} release Complete, locally verified two-platform release.
 * @param {object} client Member-authenticated Gitea API client.
 * @param {string} apiBase Gitea API base, including /api/v1.
 * @param {object} options Optional isolated anonymous read transport.
 * @returns {Promise<string[]>} Verified public installer links; empty when a newer version is already offered.
 */
export async function publishLatestInstallers(release, client, apiBase, { fetchImpl = fetch } = {}) {
  const internal = `${apiBase.replace(/\/api\/v1\/?$/u, '')}/api/packages/instudio/generic/${LATEST_PACKAGE}/`
  const pointer = `${internal}latest.json`
  const read = async () => {
    try { return (await (await client.response(pointer)).json()).version }
    catch (error) { if (error.status === 404) return undefined; throw error }
  }
  const remove = async url => { await (await client.response(url, { method: 'DELETE' })).body?.cancel() }
  const current = await read()
  if (current !== undefined && gt(current, release.version)) return []
  let existing
  try { existing = (await client.request('GET', `/packages/instudio/generic/${LATEST_PACKAGE}/files`)).map(file => file.name) }
  catch (error) { if (error.status !== 404) throw error; existing = [] }
  const installers = release.files.filter(file => /\.(?:exe|dmg)$/u.test(file.name))
  const links = installers.map(file => new URL(`../${LATEST_PACKAGE}/${file.name}`, PRODUCT_PACKAGE_URL))
  await mapReleaseWork(installers, (file) => transferFile(file, client, { exists: existing.includes(file.name), fetchImpl,
    uploadUrl: new URL(file.name, internal), downloadUrl: links[installers.indexOf(file)] }))
  if (current !== release.version) {
    // Generic packages cannot be overwritten in place.
    if (current !== undefined) await remove(pointer)
    await (await client.response(pointer, { method: 'PUT', body: JSON.stringify({ version: release.version }) })).body?.cancel()
    if (await read() !== release.version) throw new Error('Latest desktop version was not updated')
  }
  for (const name of existing) {
    if (name !== 'latest.json' && !installers.some(file => file.name === name)) await remove(internal + name)
  }
  return links.map(link => link.href)
}
