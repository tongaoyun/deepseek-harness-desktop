/** Build on GitHub and publish verified installers to Gitea; only modes with an update feed also publish to GitHub downloads. */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { digestDesktopBytes } from './release-artifacts.mjs'
import { createReadStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { PRODUCT_DESKTOP_TARGETS } from './package-targets.mjs'
import { collectDesktopRelease, desktopPackageAttempts, extractBuildArchive, publishDesktopRelease, waitForDesktopBuild } from './desktop-release.mjs'
import { publishLatestInstallers, publishPackageMirror } from './package-mirror.mjs'
import { productSigningMode } from './update-release.mjs'

import { apiClient, giteaReleaseConnection, releaseRepository, requiredReleaseSetting as required, retryReleaseRead } from './release-api.mjs'

const root = resolve(import.meta.dirname, '../../..')
export const SOURCE_CI_TIMEOUT_MINUTES = 20

export async function findSourceCI(client, repository, source, deadline) {
  let scanned = 0
  for (let page = 1; ; page++) {
    if (Date.now() >= deadline) throw new Error('Timed out waiting for exact source main CI')
    const { workflow_runs: runs, total_count: total } = await client.request('GET', `/repos/${repository}/actions/runs?limit=50&page=${page}`)
    if (!runs.length) return undefined
    const match = runs.find(run => run.head_sha === source && run.event === 'push' && run.path === 'electron-ci.yml@refs/heads/main')
    if (match) return match
    scanned += runs.length
    if (Number.isInteger(total) && scanned >= total) return undefined
  }
}

/** @param {string} name Destination label. @param {object} client HTTP adapter. @param {string} repository Owner/repo. @param {object} options API and tag target. @returns {object} Release adapter. */
export function releaseDestination(name, client, repository, { github = false, target, base, staged = false }) {
  if (staged && !github) throw new Error('Only hosted GitHub drafts support digest verification')
  const prefix = `/repos/${repository}/releases`
  const find = async tag => {
    try { return await client.request('GET', `${prefix}/tags/${encodeURIComponent(tag)}`) }
    catch (error) { if (error.status !== 404) throw error }
    if (!github) return undefined
    const matches = []
    for (let page = 1; ; page++) {
      const rows = await client.request('GET', `${prefix}?per_page=50&page=${page}`)
      matches.push(...rows.filter(release => release.tag_name === tag))
      if (rows.length < 50) break
    }
    if (matches.length > 1) throw new Error(`Ambiguous release drafts at ${name}`)
    return matches[0]
  }
  return {
    name,
    requireStaged: staged,
    find,
    latest: async () => {
      try { return await client.request('GET', `${prefix}/latest`) }
      catch (error) { if (error.status !== 404) throw error }
    },
    create: async release => {
      const payload = { tag_name: release.tag, name: `DeepSeek Harness ${release.version}`, body: release.body,
        draft: true, prerelease: release.prerelease ?? true, target_commitish: target,
        ...(github ? { make_latest: 'false' } : {}) }
      try { return await client.request('POST', prefix, payload) }
      catch (error) {
        if (error.status && error.status < 500 && ![409, 422].includes(error.status)) throw error
        const existing = await find(release.tag)
        if (!existing) throw error
        return existing
      }
    },
    assets: async id => {
      const assets = []
      for (let page = 1; ; page++) {
        const rows = await client.request('GET', `${prefix}/${id}/assets?${github ? 'per_page' : 'limit'}=50&page=${page}`)
        assets.push(...rows)
        if (rows.length < 50) return assets
      }
    },
    recoverAsset: async (remote, asset) => {
      if (staged && asset.state !== 'uploaded') throw new Error(`Hosted draft asset is incomplete at ${name}`)
      if (!github || asset.state === 'uploaded') return asset
      if (remote.draft !== true || asset.state !== 'starter' || !Number.isSafeInteger(asset.id) || asset.id <= 0) {
        throw new Error(`Incomplete release asset at ${name}: ${asset.name}`)
      }
      const path = `${prefix}/assets/${asset.id}`
      const current = await client.request('GET', path)
      if (current.id !== asset.id || current.name !== asset.name) throw new Error(`Release asset identity changed at ${name}`)
      if (current.state === 'uploaded') return current
      if (current.state !== 'starter') throw new Error(`Unexpected release asset state at ${name}`)
      await client.request('DELETE', path)
      return undefined
    },
    hash: asset => retryReleaseRead(async () => {
      console.log(`Verifying ${name} release asset: ${asset.name}`)
      if (github && !/^sha256:[a-f0-9]{64}$/u.test(asset.digest ?? '')) throw new Error(`Missing hosted asset SHA-256 at ${name}`)
      if (staged) {
        return asset.digest.slice(7)
      }
      const chunks = github ? await client.download(`${prefix}/assets/${asset.id}`)
        : (await client.response(asset.browser_download_url, { download: true, timeoutMs: 15 * 60_000 })).body
      const { size, digest: computed } = await digestDesktopBytes(chunks, 'sha256', 'hex', asset.size)
      if (size !== asset.size) throw new Error('Remote release asset is truncated')
      if (github && asset.digest !== `sha256:${computed}`) throw new Error('Hosted asset digest differs from downloaded bytes')
      return computed
    }, { label: `${name} asset verification` }),
    upload: async (id, file) => {
      console.log(`Uploading ${name} release asset: ${file.name}`)
      let url
      let headers
      let body
      if (github) {
        url = `https://uploads.github.com${prefix}/${id}/assets?name=${encodeURIComponent(file.name)}`
        headers = { 'Content-Type': 'application/octet-stream', 'Content-Length': String(file.size) }
        body = createReadStream(file.path)
      } else {
        url = `${base}${prefix}/${id}/assets`
        const boundary = `harness-${randomUUID()}`
        const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="attachment"; filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`)
        const tail = Buffer.from(`\r\n--${boundary}--\r\n`)
        body = Readable.from((async function* () { yield head; yield* createReadStream(file.path); yield tail })())
        headers = { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': String(head.length + file.size + tail.length) }
      }
      try { return await (await client.response(url, { method: 'POST', body, headers, timeoutMs: 15 * 60_000 })).json() }
      finally { body.destroy() }
    },
    finalize: (id, release) => client.request('PATCH', `${prefix}/${id}`, { draft: false,
      ...(github && { make_latest: release?.prerelease === false ? 'true' : 'false' }) }),
  }
}

/**
 * Unsigned installers stay on Gitea; update feeds also need the public download repository.
 * @param {string} signing Distribution mode.
 * @param {object} options API adapters, repositories and tag targets.
 * @returns {object[]} Release adapters in publication order.
 */
export function releaseDestinations(signing, { gitea, internal, commit, base, github, downloads, downloadBranch }) {
  const destinations = [releaseDestination('Gitea', gitea, internal, { target: commit, base })]
  if (signing !== 'unsigned') {
    destinations.push(releaseDestination('GitHub downloads', github, downloads, { github: true, target: downloadBranch, staged: true }))
  }
  return destinations
}

/** @param {object} client Download adapter. @param {string} path Artifact API path. @param {string} directory Private staging directory. @param {object} options Read retry timing. @returns {Promise<void>} Complete extracted archive. */
export async function stageBuildArchive(client, path, directory, options = {}) {
  await retryReleaseRead(async () => {
    await rm(directory, { recursive: true, force: true })
    await extractBuildArchive(await client.download(path, { accept: 'application/vnd.github+json' }), directory)
  }, { ...options, label: 'Hosted artifact download' })
}

/**
 * Download only the latest successful execution of each platform, then verify all installer bytes and metadata.
 * May run inside the final hosted job after preflight and every package job have succeeded.
 * @param {object} client Hosted API adapter.
 * @param {string} repository Build repository.
 * @param {object} run Exact hosted workflow identity.
 * @param {string} directory Private staging directory.
 * @param {string} commit Requested source.
 * @param {string} productVersion Source desktop version.
 * @param {object} options Signing mode, download repository and certificate pin.
 * @returns {Promise<object>} Verified immutable release.
 */
export async function downloadDesktopRelease(client, repository, run, directory, commit, productVersion, options) {
  if (run.head_sha !== commit || !['in_progress', 'completed'].includes(run.status)
    || run.status === 'completed' && run.conclusion !== 'success') throw new Error('Exact successful desktop packages are required')
  const packageAttempts = await desktopPackageAttempts(client.request, repository, run, options.signing)
  const artifacts = []
  for (let page = 1; ; page++) {
    const result = await client.request('GET', `/repos/${repository}/actions/runs/${run.id}/artifacts?per_page=100&page=${page}`)
    artifacts.push(...result.artifacts)
    if (result.artifacts.length < 100) break
  }
  const selected = PRODUCT_DESKTOP_TARGETS.map(target => {
    const name = `harness-${target}-${options.signing}-${run.run_number}-${packageAttempts[target]}`
    const matches = artifacts.filter(artifact => artifact.name === name)
    if (matches.length !== 1 || matches[0].expired !== false || !Number.isSafeInteger(matches[0].id)
      || matches[0].id <= 0 || matches[0].workflow_run?.id !== run.id || matches[0].workflow_run?.head_sha !== commit) {
      throw new Error(`Missing or ambiguous hosted artifact: ${target}`)
    }
    return { target, artifact: matches[0] }
  })
  // Download targets sequentially so large installers do not saturate the outbound proxy concurrently.
  for (const { target, artifact } of selected) {
    console.log(`Downloading verified build target: ${target} (attempt ${packageAttempts[target]})`)
    await stageBuildArchive(client, `/repos/${repository}/actions/artifacts/${artifact.id}/zip`, join(directory, target))
  }
  return collectDesktopRelease(directory, { ...run, status: 'completed', conclusion: 'success' }, commit, productVersion,
    { ...options, packageAttempts })
}

async function main() {
  const signing = productSigningMode(process.env.DESKTOP_SIGNING)
  const repository = required('GITHUB_DESKTOP_REPOSITORY')
  const downloads = required('GITHUB_DOWNLOAD_REPOSITORY')
  const internal = required('GITEA_REPOSITORY')
  if (![repository, downloads, internal].every(value => releaseRepository.test(value)) || repository === downloads) {
    throw new Error('Distinct build and download repositories are required')
  }
  const { base, client: gitea } = giteaReleaseConnection()
  const github = apiClient('https://api.github.com', `Bearer ${required('GITHUB_DESKTOP_TOKEN')}`)
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  const commit = process.env.DESKTOP_SOURCE_SHA?.trim() || head
  const resumed = process.env.DESKTOP_BUILD_RUN_ID?.trim()
  if (!/^[a-f0-9]{40}$/u.test(commit)) throw new Error('An exact desktop source commit is required')
  if (resumed && !/^[1-9]\d*$/u.test(resumed)) throw new Error('A numeric GitHub build run ID is required')
  if (commit !== head && !resumed) throw new Error('Different delivery code is allowed only when resuming an exact build')
  if (execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim()) throw new Error('Commit all desktop source before delivery')
  const buildRepo = await github.request('GET', `/repos/${repository}`)
  const publicRepo = signing === 'unsigned' ? undefined : await github.request('GET', `/repos/${downloads}`)
  const internalRepo = await gitea.request('GET', `/repos/${internal}`)
  if (typeof buildRepo.private !== 'boolean' || buildRepo.archived || buildRepo.fork || !buildRepo.permissions?.push
    || !internalRepo.permissions?.push
    || publicRepo && (publicRepo.private !== false || !publicRepo.permissions?.push || publicRepo.archived || publicRepo.fork)) throw new Error('Release repository permissions or visibility are invalid')
  if ((await gitea.request('GET', `/repos/${internal}/git/commits/${commit}`)).sha !== commit) {
    throw new Error('Requested source is not stored in Gitea')
  }
  const deadline = Date.now() + SOURCE_CI_TIMEOUT_MINUTES * 60_000
  for (const source of new Set([head, commit])) {
    while (true) {
      let ci
      try { ci = await findSourceCI(gitea, internal, source, deadline) }
      catch (error) {
        if (error.retryableReleaseRead !== true) throw error
        console.warn('Source CI status temporarily unavailable; continuing within the original deadline')
        await new Promise(resolve => setTimeout(resolve, Math.min(15_000, Math.max(0, deadline - Date.now()))))
        continue
      }
      if (!ci) throw new Error('Exact source main CI is missing')
      if (ci.status === 'completed') {
        if (ci.conclusion !== 'success') throw new Error('Exact source main CI failed; release stopped')
        break
      }
      if (Date.now() >= deadline) throw new Error('Timed out waiting for exact source main CI')
      await new Promise(resolve => setTimeout(resolve, Math.min(15_000, deadline - Date.now())))
    }
  }
  console.log(`Delivery code ${head}; desktop source ${commit}`)
  const deliveryId = randomUUID()
  if (!resumed) {
    execFileSync(process.execPath, [join(import.meta.dirname, 'sync-github.mjs'), '--delivery-id', deliveryId,
      '--signing', signing], { cwd: root, stdio: 'inherit' })
  }
  const run = await waitForDesktopBuild({ request: github.request, repository, commit, deliveryId,
    runId: resumed ? Number(resumed) : undefined })
  console.log(`Verified successful build: https://github.com/${repository}/actions/runs/${run.id}`)
  const stage = await mkdtemp(join(tmpdir(), 'harness-desktop-release-'))
  try {
    const productVersion = JSON.parse(execFileSync('git', ['show', `${commit}:apps/desktop/package.json`],
      { cwd: root, encoding: 'utf8' })).version
    const release = await downloadDesktopRelease(github, repository, run, stage, commit, productVersion, { signing, downloadRepository: downloads,
      internalCertificateSHA256: process.env.DESKTOP_INTERNAL_CERTIFICATE_SHA256 })
    if (signing === 'internal') await publishPackageMirror(release, gitea, base)
    const links = await publishDesktopRelease(release, releaseDestinations(signing,
      { gitea, internal, commit, base, github, downloads, downloadBranch: publicRepo?.default_branch }))
    if (signing === 'unsigned') links.push(...await publishLatestInstallers(release, gitea, base))
    console.log(`Published verified ${signing} version ${release.version}\n${links.join('\n')}`)
    if (process.env.GITHUB_STEP_SUMMARY) {
      const { appendFile } = await import('node:fs/promises')
      await appendFile(process.env.GITHUB_STEP_SUMMARY, `## Desktop Downloads\n\nVersion: ${release.version}\n\nSource: ${commit}\n\n${links.map(url => `- ${url}`).join('\n')}\n`)
    }
  } finally { await rm(stage, { recursive: true, force: true }) }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  try { await main() }
  catch (error) { console.error(error instanceof Error ? error.message : 'Desktop delivery failed'); process.exitCode = 1 }
}
