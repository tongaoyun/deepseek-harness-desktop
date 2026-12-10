/** Prepare credential-free CI settings and record the produced installer identities. */
import { appendFileSync, createReadStream, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { digestDesktopBytes } from '../../desktop-publisher/src/desktop-artifacts.mjs'
import { relative, resolve, sep } from 'node:path'
import { desktopCiVersion } from '../../desktop/scripts/desktop-ci-version.mjs'
import { loadDesktopPackageEnvironment, validateDesktopPackageEnvironment } from '../../desktop/scripts/desktop-package-environment.mjs'
import { productSigningMode, productUpdateMetadataFilename, productUpdateUrl, validateInternalSignature } from './update-release.mjs'
import { PRODUCT_DESKTOP_TARGETS, productArtifactDirectory } from './package-targets.mjs'

/**
 * Number an unpublished build without querying release storage.
 * @param {NodeJS.ProcessEnv} environment GitHub run identity and requested architecture.
 * @param {string} productVersion Current desktop version.
 * @param {Date} now Build date.
 * @returns {string} Version shared by every attempt of this run.
 */
export function githubBuildVersion(environment, productVersion, now = new Date()) {
  if (!/^[a-f0-9]{40}$/u.test(environment.PACKAGE_SOURCE_SHA ?? '')) throw new Error('An exact source commit is required')
  if (!/^[1-9]\d*$/u.test(environment.GITHUB_RUN_ATTEMPT ?? '')) throw new Error('GITHUB_RUN_ATTEMPT must be a positive integer')
  const started = environment.PACKAGE_BUILD_DATE === undefined ? now : new Date(environment.PACKAGE_BUILD_DATE)
  if (!Number.isFinite(started.getTime())) throw new Error('A valid build start date is required')
  // Both targets must keep the original version when GitHub retries only one failed job.
  return desktopCiVersion({ ...environment, PACKAGE_VERSION_MODE: 'build-number', GITHUB_RUN_ATTEMPT: '1' }, productVersion, started)
}

/**
 * Hash only completed installers and their companion blockmaps.
 * @param {string} directory Target artifact directory.
 * @param {string} target Requested platform and architecture.
 * @param {string} commit Exact source commit.
 * @param {string} version Packaged desktop version.
 * @param {object} options Signing mode and public download repository; omitted produces development installers.
 * @returns {Promise<object>} Credential-free download manifest.
 */
export async function artifactManifest(directory, target, commit, version, options = {}) {
  if (!PRODUCT_DESKTOP_TARGETS.includes(target)) throw new Error('Unsupported package target')
  if (!/^[a-f0-9]{40}$/u.test(commit)) throw new Error('An exact source commit is required')
  const signing = productSigningMode(options.signing)
  let update
  let metadata
  if (signing !== 'unsigned') {
    const record = JSON.parse(readFileSync(resolve(directory, `${target}-${signing === 'internal' ? 'internal' : 'release'}.json`), 'utf8'))
    const updateUrl = productUpdateUrl(options.downloadRepository)
    if (record.schemaVersion !== 1 || record.target !== target || record.version !== version || record.commit !== commit
      || record.dirty !== false || signing === 'signed' && record.environment !== 'production'
      || record.channel !== 'nightly' || record.publicUrl !== updateUrl) {
      throw new Error('Native signed release completion record does not match this build')
    }
    if (signing === 'internal') {
      if (record.signing !== 'internal' || record.notarized !== false) throw new Error('Invalid internal release completion record')
      validateInternalSignature(target, record.codeSigning, options.internalCertificateSHA256)
    }
    metadata = readFileSync(resolve(directory, productUpdateMetadataFilename(target, version)))
    if (metadata.length > 64 * 1024) throw new Error('Native updater metadata exceeds limits')
    update = { updateUrl, channel: 'nightly', ...(signing === 'internal' ? { codeSigning: record.codeSigning, notarized: false } : {}) }
  }
  const names = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.(?:exe|dmg|zip|blockmap)$/u.test(entry.name)).map(entry => entry.name).sort()
  const required = target === 'win-x64' ? ['.exe'] : signing !== 'unsigned' ? ['.dmg', '.zip'] : ['.dmg']
  for (const extension of required) {
    if (names.filter(name => name.endsWith(extension)).length !== 1) throw new Error(`Expected one ${extension} installer for ${target}`)
  }
  if (signing === 'signed' && names.some(name => /-unsigned\.|-unnotarized\./u.test(name))) throw new Error('Signed release contains development artifacts')
  if (signing === 'internal' && names.some(name => !/-internal\.(?:exe|dmg|zip)(?:\.blockmap)?$/u.test(name))) {
    throw new Error('Internal release contains artifacts from another distribution mode')
  }
  const artifacts = []
  for (const name of names) {
    const { size, digest } = await digestDesktopBytes(createReadStream(resolve(directory, name)), 'sha256', 'hex')
    if (size === 0) throw new Error(`Empty installer: ${name}`)
    artifacts.push({ name, size, sha256: digest })
  }
  if (metadata !== undefined) {
    const name = `${target}-nightly.yml`
    const { size, digest } = await digestDesktopBytes([metadata], 'sha256', 'hex')
    if (size === 0) throw new Error(`Empty metadata: ${name}`)
    writeFileSync(resolve(directory, name), metadata, { flag: 'wx' })
    artifacts.push({ name, size, sha256: digest })
  }
  return { target, commit, version, signing, ...update, artifacts }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === import.meta.filename) {
  const root = resolve(import.meta.dirname, '../../..')
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
  if (process.argv[2] === 'prepare') {
    const environment = process.env
    const signing = productSigningMode(environment.PACKAGE_SIGNING)
    const productVersion = JSON.parse(readFileSync(resolve(root, 'apps/desktop/package.json'), 'utf8')).version
    const version = githubBuildVersion(environment, productVersion)
    if (commit !== environment.PACKAGE_SOURCE_SHA) throw new Error('Checkout does not match requested source')
    if (process.arch !== environment.PACKAGE_ARCH) throw new Error('Runner architecture does not match the package')
    if (!environment.GITHUB_ENV || !environment.GITHUB_STEP_SUMMARY) throw new Error('GitHub Actions output paths are required')
    if (signing === 'signed') {
      const selected = loadDesktopPackageEnvironment(process.platform, { ...environment,
        DSH_PACKAGING_PRESET: 'production', DSH_PACKAGING_CONFIG_DIR: environment.PACKAGE_SIGNING_CONFIG_DIR })
      if (selected.DSH_DESKTOP_APP_ID !== 'com.instudio.deepseek-harness.desktop'
        || selected.DSH_DESKTOP_AUTO_UPDATE_ENV !== 'production'
        || selected.DSH_DESKTOP_UPDATE_URL !== productUpdateUrl(environment.PACKAGE_DOWNLOAD_REPOSITORY)
        || selected.DSH_DESKTOP_UPDATE_CHANNEL !== 'nightly'
        || selected.DSH_DESKTOP_MANDATORY_UPDATE_ENABLED !== '0') {
        throw new Error('Signing preset must select the product identity, public nightly feed and optional updates')
      }
      validateDesktopPackageEnvironment(selected, { platform: process.platform, arch: process.arch })
      if (/[\r\n]/u.test(environment.PACKAGE_SIGNING_CONFIG_DIR)) throw new Error('Signing configuration path cannot contain newlines')
      appendFileSync(environment.GITHUB_ENV, `DSH_PACKAGING_PRESET=production\nDSH_PACKAGING_CONFIG_DIR=${environment.PACKAGE_SIGNING_CONFIG_DIR}\n`)
    } else if (process.platform === 'win32') {
      writeFileSync(resolve(root, 'apps/desktop/.env.windows'), 'DSH_DESKTOP_APP_ID=com.instudio.deepseek-harness.desktop\n', { flag: 'wx' })
    }
    appendFileSync(environment.GITHUB_ENV, `PACKAGE_VERSION=${version}\n`)
    appendFileSync(environment.GITHUB_ENV, `PACKAGE_ARTIFACT_DIRECTORY=${relative(root, productArtifactDirectory(environment.PACKAGE_TARGET, signing, environment)).split(sep).join('/')}\n`)
    appendFileSync(environment.GITHUB_STEP_SUMMARY, `${signing} desktop acceptance build\n\nVersion: ${version}\n\nSource: ${commit}\n\n`)
  } else if (process.argv[2] === 'artifacts') {
    const target = process.env.PACKAGE_TARGET
    if (!PRODUCT_DESKTOP_TARGETS.includes(target)) throw new Error('Unsupported package target')
    const signing = productSigningMode(process.env.PACKAGE_SIGNING)
    const directory = productArtifactDirectory(target, signing)
    const manifest = await artifactManifest(directory, target, commit, process.env.PACKAGE_VERSION,
      { signing, downloadRepository: process.env.PACKAGE_DOWNLOAD_REPOSITORY, internalCertificateSHA256: process.env.PACKAGE_INTERNAL_CERTIFICATE_SHA256 })
    writeFileSync(resolve(directory, 'build-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' })
  } else throw new Error('Select prepare or artifacts')
}
