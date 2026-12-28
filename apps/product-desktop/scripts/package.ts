/** Local product packaging delegates to the official desktop build pipeline. */
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { observeOfficeProcesses } from './office-process-diagnostics.mjs'
import { withInternalMacIdentity } from './internal-signing.mjs'
import { writeInternalBuildRecord } from './internal-record.mjs'
import { verifyInternalApplication } from './internal-package.mjs'
import { parseDesktopPackageInvocation } from '../../desktop/scripts/package-target.ts'
import { PRODUCT_DESKTOP_TARGETS, productArtifactDirectory } from './package-targets.mjs'
const invocation = parseDesktopPackageInvocation(process.argv.slice(2))
const target = invocation.target.name
if (!PRODUCT_DESKTOP_TARGETS.includes(target)) throw new Error('Product desktop supports Windows x64 and macOS ARM64')
const packageManager = process.env.npm_execpath
if (packageManager === undefined) throw new Error('Invoke product packaging through pnpm')
const root = fileURLToPath(new URL('../../..', import.meta.url))
const evidenceRoot = join(root, 'apps/desktop/.desktop-build/packaging-runs')
if (process.platform === 'darwin') mkdirSync(evidenceRoot, { recursive: true })
const officeEvidence = process.platform === 'darwin' ? mkdtempSync(join(evidenceRoot, 'office-')) : undefined
const packageAction = async (environment: NodeJS.ProcessEnv) => {
  const args = process.argv.slice(2)
  const internalDirectory = environment.PACKAGE_SIGNING === 'internal' ? productArtifactDirectory(target, 'internal', environment) : undefined
  if (internalDirectory !== undefined && !invocation.unsigned) args.push('--unsigned')
  if (internalDirectory !== undefined && !invocation.check) {
    rmSync(internalDirectory, { recursive: true, force: true })
  }
  if (target === 'mac-arm64' && process.platform === 'darwin' && !invocation.check) {
    const options = { cwd: root, stdio: 'inherit', env: environment } as const
    const scratch = mkdtempSync(join(evidenceRoot, 'cua-helper-'))
    const provider = join(root, 'packages/computer-use/cua-macos')
    const native = join(provider, 'native')
    const bin = join(native, 'bin')
    try {
      if (args.includes('--unsigned')) {
        rmSync(bin, { recursive: true, force: true })
        rmSync(join(provider, 'cua-helper.json'), { force: true })
        execFileSync(process.execPath, [packageManager, '--dir', provider, 'run', 'build:native', '--arch', 'arm64',
          '--output-directory', join(bin, 'darwin-arm64'), '--scratch-path',
          environment.CUA_SWIFT_SCRATCH || join(scratch, 'swift')], options)
      } else {
        const run = (script: string, flag: string, path: string) =>
          execFileSync(process.execPath, [packageManager, 'exec', 'tsx', script, flag, path], options)
        const artifact = join(scratch, 'artifact')
        const extracted = join(scratch, 'extracted')
        run('scripts/cua-helper/package.ts', '--out', artifact)
        mkdirSync(extracted)
        execFileSync('tar', ['-xzf', join(artifact, 'cua-helper.tgz'), '-C', extracted], options)
        rmSync(bin, { recursive: true, force: true })
        run('scripts/cua-helper/stage.ts', '--from', extracted)
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  }
  // The official packager starts every step through npm_execpath.
  const child = spawn(process.execPath, ['--import', 'tsx', 'scripts/package-target.ts', ...args], {
    cwd: join(root, 'apps/desktop'), stdio: 'inherit',
    env: { ...environment, PRODUCT_PNPM_ENTRY: packageManager, npm_execpath: join(import.meta.dirname, 'pnpm.mjs') },
  })
  const diagnostics = new AbortController()
  const observation = officeEvidence !== undefined && child.pid !== undefined
    ? observeOfficeProcesses(child.pid, officeEvidence, { signal: diagnostics.signal })
      .catch(() => { console.error('Office process diagnostics unavailable; packaging outcome is unchanged.') })
    : Promise.resolve()
  const stop = () => { child.kill('SIGTERM') }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  try {
    await new Promise<void>((resolve, reject) => {
      let startupError: Error | undefined
      child.once('error', (error) => { startupError = error })
      child.once('close', (code) => {
        if (startupError !== undefined) { reject(startupError); return }
        process.exitCode = code ?? 1
        resolve()
      })
    })
  } finally {
    diagnostics.abort()
    await observation
    process.off('SIGINT', stop)
    process.off('SIGTERM', stop)
  }
  if (process.exitCode === undefined || process.exitCode === 0) {
    if (internalDirectory !== undefined && process.platform === 'darwin' && !invocation.check) {
      await verifyInternalApplication(join(internalDirectory, 'mac-arm64', 'DeepSeek Harness.app'), environment)
    }
    if (internalDirectory !== undefined && !invocation.check && !invocation.directory && !invocation.prepareOnly) {
      await writeInternalBuildRecord(root, internalDirectory, target, environment)
    }
  }
}
if (process.env.PACKAGE_SIGNING === 'internal' && process.platform === 'darwin' && !invocation.check) {
  await withInternalMacIdentity(process.env, packageAction)
} else await packageAction(process.env)
