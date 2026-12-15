import { spawnSync } from 'node:child_process'
import { existsSync, globSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'
import { readDesktopAssembly } from '../apps/desktop/scripts/desktop-assembly.mjs'

interface WorkflowStep {
  readonly name?: string
  readonly uses?: string
  readonly run?: string
  readonly env?: Readonly<Record<string, string>>
  readonly with?: Readonly<Record<string, string | boolean>>
}

interface WorkflowJob {
  readonly 'runs-on': string
  readonly env?: Readonly<Record<string, string>>
  readonly steps: readonly WorkflowStep[]
}

interface Workflow {
  readonly env?: Readonly<Record<string, string>>
  readonly concurrency?: { readonly group: string; readonly 'cancel-in-progress': boolean }
  readonly jobs: Record<string, WorkflowJob>
}

function workflow(name: string): Workflow {
  return yaml.load(readFileSync(resolve(import.meta.dirname, '..', '.gitea', 'workflows', name), 'utf8')) as Workflow
}

describe('DeepSeekHarness Electron workflows', () => {
  it('keeps internal CI, release retention and manual GitHub synchronization workflows', () => {
    const files = readdirSync(resolve(import.meta.dirname, '..', '.gitea', 'workflows'))
      .filter(name => /\.ya?ml$/u.test(name)).sort()
    expect(files).toEqual(['desktop-release-retention.yml', 'electron-ci.yml', 'github-desktop-sync.yml'])
  })

  it('checks source dependencies before building product artifacts and their types', () => {
    const command = workflow('electron-ci.yml').jobs.desktop?.steps
      .find(step => step.name === 'Verify upstream and product contracts')?.run ?? ''
    expect(command).toContain('pnpm run build:artifacts\n')
    for (const check of ['rescope-vendor:check', 'verify-package-dependencies', 'verify-no-unknown-casts']) {
      const position = command.indexOf(`pnpm run ${check}\n`)
      expect(position).toBeGreaterThanOrEqual(0)
      expect(position).toBeLessThan(command.indexOf('pnpm run build:artifacts\n'))
    }
    expect(command).not.toContain('packages/deepseek-harness-product/experts/tsconfig.json')
    expect(command).toMatch(/pnpm exec vitest run --maxWorkers=4 \\\n\s+packages\/deepseek-harness-product/u)
    expect(command).not.toContain('--config packages/deepseek-harness-product/experts/vitest.config.ts')
    expect(command).toContain('node --test apps/product-desktop/tests/company-content.test.mjs')
    expect(command).toContain('pnpm run build:check\n')
    expect(command.indexOf('pnpm run build:artifacts\n')).toBeLessThan(command.indexOf('pnpm run build:check\n'))
    expect(command).toContain('pnpm --filter @deepseek-harness/product-experts run typecheck\n')
    expect(command.indexOf('pnpm run build:artifacts\n')).toBeLessThan(command.indexOf('pnpm --filter @deepseek-harness/product-experts run typecheck\n'))
    expect(command).not.toContain('pnpm run typecheck\n')
    expect(command).not.toContain('pnpm run build:lib:host')
    expect(command).not.toContain('pnpm run typecheck:contracts-ready')
    const tests = command.match(/\S+\.spec\.tsx?/gu) ?? []
    for (const scope of ['packages/deepseek-harness-product', 'packages/extensions/ui-deepseek-harness-product']) {
      expect(command.split(/\s+/u)).toContain(scope)
      expect(tests.some(path => path.startsWith(`${scope}/`))).toBe(false)
    }
    for (const path of tests) expect(existsSync(resolve(import.meta.dirname, '..', path)), path).toBe(true)
  })

  it('collects each expert specification exactly once in the root CI configuration', { timeout: 90_000 }, () => {
    const root = resolve(import.meta.dirname, '..')
    const expected = globSync('packages/deepseek-harness-product/experts/{src,tests}/**/*.{spec,test}.{ts,tsx}', { cwd: root })
      .map(path => path.replaceAll('\\', '/')).sort()
    expect(expected).toContain('packages/deepseek-harness-product/experts/tests/market.spec.tsx')
    const temporary = mkdtempSync(join(tmpdir(), 'dsh-product-test-inventory-'))
    try {
      const output = join(temporary, 'files.json')
      const env = { ...process.env }
      for (const name of Object.keys(env)) {
        if (name.startsWith('VITEST') || name.startsWith('DSH_COVERAGE_') || name === 'GITHUB_ACTIONS') Reflect.deleteProperty(env, name)
      }
      const child = spawnSync(process.execPath, [resolve(root, 'node_modules/vitest/vitest.mjs'),
        'list', '--filesOnly', `--json=${output}`,
        'packages/deepseek-harness-product/experts'], {
        cwd: root, env, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL',
      })
      if (child.error) throw child.error
      expect(child.signal, 'test collection must finish without a signal').toBeNull()
      expect(child.status, `${child.stdout}\n${child.stderr}`).toBe(0)
      const listed: unknown = JSON.parse(readFileSync(output, 'utf8'))
      if (!Array.isArray(listed)) throw new Error('Vitest did not return a test file list')
      const files = listed.map((item: unknown) => {
        if (typeof item !== 'object' || item === null || !('file' in item) || typeof item.file !== 'string') {
          throw new Error('Vitest returned an invalid test file entry')
        }
        return relative(root, item.file).replaceAll('\\', '/')
      })
      expect(files.sort()).toEqual(expected)
    } finally {
      rmSync(temporary, { recursive: true, force: true })
    }
  })

  it('does not couple desktop CI to a server community expert list', () => {
    const steps = workflow('electron-ci.yml').jobs.desktop!.steps
    expect(JSON.stringify(steps)).not.toMatch(/BundledExpertIds|sync-bundled-expert-ids|expert-contract/u)
  })

  it('uses only available internal runners and actions', () => {
    for (const name of ['electron-ci.yml', 'github-desktop-sync.yml']) {
      const jobs = Object.values(workflow(name).jobs)
      expect(jobs).toHaveLength(1)
      expect(jobs[0]?.['runs-on']).toBe('ci-node')
      for (const step of jobs[0]?.steps ?? []) {
        if (step.uses !== undefined) expect(step.uses).toMatch(/^http:\/\/192\.168\.2\.67:30330\/instudio\//u)
      }
    }
  })

  it('cancels stale pull-request CI runs', () => {
    expect(workflow('electron-ci.yml').concurrency).toEqual({
      group: '${{ github.workflow }}-${{ github.event.pull_request.number || github.ref }}',
      'cancel-in-progress': true,
    })
  })

  it('keeps the shared-runner test budget aligned with upstream CI', () => {
    const upstream = yaml.load(readFileSync(resolve(import.meta.dirname, '..', '.github/workflows/ci.yml'), 'utf8')) as Workflow
    const budget = Object.values(upstream.jobs).map(job => job.env?.DSH_COVERAGE_TEST_TIMEOUT_MS)
      .find(value => value !== undefined)
    expect(budget).toBeDefined()
    expect(workflow('electron-ci.yml').jobs.desktop?.env?.DSH_COVERAGE_TEST_TIMEOUT_MS).toBe(budget)
  })

  it('confines the mock keychain to isolated macOS UI acceptance', () => {
    const root = resolve(import.meta.dirname, '..')
    const smoke = readFileSync(resolve(root, 'apps/web/tests/deepseek-harness-desktop.e2e.ts'), 'utf8')
    expect(smoke).toContain("process.env.DSH_DESKTOP_SMOKE !== '1'")
    expect(smoke).toContain("...process.platform === 'darwin' ? ['--use-mock-keychain'] : []")
    const paths = ['apps/desktop/electron-builder.config.mjs',
      'packages/deepseek-harness-product/desktop/assembly.json']
    for (const directory of ['apps/desktop/src', 'apps/desktop/scripts', 'apps/product-desktop/scripts',
      'packages/deepseek-harness-product/desktop/src']) {
      for (const path of readdirSync(resolve(root, directory), { recursive: true })) {
        if (typeof path === 'string' && /\.(?:ts|mjs|json)$/u.test(path)) paths.push(`${directory}/${path}`)
      }
    }
    for (const path of paths) expect(readFileSync(resolve(root, path), 'utf8'), path).not.toContain('--use-mock-keychain')
  })

  it('passes built product extension file URLs and startup diagnostics to UI acceptance', () => {
    const root = resolve(import.meta.dirname, '..')
    const smoke = readFileSync(resolve(root, 'apps/web/tests/deepseek-harness-desktop.e2e.ts'), 'utf8')
    expect(smoke).toContain("DSH_DESKTOP_EXTENSION: pathToFileURL(join(REPO_ROOT, 'packages/deepseek-harness-product/desktop/lib/index.js')).href")
    expect(smoke).toContain('DSH_DESKTOP_DIAGNOSTIC_FILE: startupDiagnostic')
    expect(smoke).toContain("if (task.result?.state !== 'fail') return")
    const hosted = readFileSync(resolve(root, '.github/workflows/product-desktop-package.yml'), 'utf8')
    expect(hosted).toContain('.artifacts/deepseek-harness-catalog/electron-*-startup.txt')
    expect(hosted).toContain('verify-ui-acceptance.mjs .artifacts/desktop-ui-${{ matrix.target }}.json built')
  })

  it('downloads packages from the internal registry with job-local storage', () => {
    for (const name of ['electron-ci.yml', 'github-desktop-sync.yml']) {
      const source = readFileSync(resolve(import.meta.dirname, '..', '.gitea', 'workflows', name), 'utf8')
      expect(source).toMatch(/\/\.gitea\/actions\/instudio-npm@[a-f0-9]{40}/)
      expect(source).not.toContain('secrets.YUNXIAO_NPM_TOKEN')
      expect(source).not.toContain('registry.npmjs.org')
      expect(source).not.toContain('/data/ci-cache/')
      expect(source).toContain('run: sh .gitea/install-dependencies.sh')
      expect(workflow(name).env?.pnpm_config_verify_deps_before_run).toBe('false')
    }
    const install = readFileSync(resolve(import.meta.dirname, '../.gitea/install-dependencies.sh'), 'utf8')
    expect(install).toContain('store-dir /tmp/ci-pnpm-store')
    expect(install).toMatch(/export NO_PROXY="[^"\n]*,192\.168\.2\.9"/)
    expect(install).toContain('pnpm install --frozen-lockfile')
    expect(install).toContain("require('./package.json').engines.node")
    expect(install).toContain("require('./package.json').packageManager")
    expect(install).toContain('trap restore EXIT')
  })

  it('limits the existing authenticated proxy to dependency installation and GitHub synchronization', () => {
    for (const name of ['electron-ci.yml', 'github-desktop-sync.yml']) {
      const steps = Object.values(workflow(name).jobs)[0]!.steps
      const install = steps.find(step => step.name === (name === 'electron-ci.yml' ? 'Install dependencies' : 'Install locked dependencies'))!
      expect(install.env).toEqual({ HTTPS_PROXY: '${{ secrets.DESKTOP_GITHUB_PROXY_URL }}', NODE_USE_ENV_PROXY: '1' })
      expect(steps.filter(step => step.env?.HTTPS_PROXY !== undefined).map(step => step.name))
        .toEqual(name === 'electron-ci.yml' ? ['Install dependencies'] : ['Install locked dependencies', 'Verify source and synchronize'])
    }
  })

  it('fetches the pinned baseline from the desktop repository before verifying its commit', () => {
    const steps = workflow('electron-ci.yml').jobs.desktop?.steps ?? []
    const fetch = readFileSync(resolve(import.meta.dirname, '../.gitea/fetch-baseline.sh'), 'utf8')
    expect(fetch).toContain('tag=$(cat UPSTREAM_TAG)')
    expect(fetch).toContain('fetch_tag origin || fetch_tag origin || fetch_tag https://github.com/deepseek-ai/deepseek-harness.git')
    expect(fetch).toContain('timeout 180 git -c http.version=HTTP/1.1 fetch --depth=1')
    expect(fetch).toContain('"$ref:$ref"')
    expect(fetch).toContain('"$actual" != "$(cat UPSTREAM_COMMIT)"')
    expect(fetch).not.toContain('dsh-v0.1.7-rc.2')
    expect(steps.indexOf(steps.find(step => step.name === 'Fetch stored Harness baseline')!))
      .toBeLessThan(steps.findIndex(step => step.name === 'Verify upstream and product contracts'))
  })

  it('uses the same origin-first baseline check in both workflows', () => {
    for (const name of ['electron-ci.yml', 'github-desktop-sync.yml']) {
      const source = readFileSync(resolve(import.meta.dirname, '..', '.gitea', 'workflows', name), 'utf8')
      expect(source).not.toContain('UPSTREAM_REPOSITORY')
      expect(source).not.toContain('UPSTREAM_MIRROR_REPOSITORY')
      expect(source).not.toContain('git remote add upstream')
      expect(source).not.toContain('--force')
      for (const job of Object.values(workflow(name).jobs)) {
        const fetch = job.steps.findIndex(step => step.name === 'Fetch stored Harness baseline')
        expect(job.steps[fetch]?.run).toBe('sh .gitea/fetch-baseline.sh')
        const install = job.steps.findIndex(step => step.name?.startsWith('Install '))
        const verify = job.steps.findIndex(step => (step.run ?? '').includes('pnpm run verify:upstream'))
        expect(fetch).toBeGreaterThanOrEqual(0)
        expect(fetch).toBeLessThan(install)
        expect(install).toBeLessThan(verify)
      }
    }
  })

  it('packages product resources through the application-owned assembly entry', () => {
    const entry = readFileSync(resolve(import.meta.dirname, '..', 'apps/product-desktop/scripts/package.ts'), 'utf8')
    expect(entry).toContain('DSH_DESKTOP_ASSEMBLY_MANIFEST: manifest')
    expect(entry).toContain("import.meta.resolve('@deepseek-harness/product-desktop/assembly.json')")
    const manifest = resolve(import.meta.dirname, '..', 'packages/deepseek-harness-product/desktop/assembly.json')
    const assembly = readDesktopAssembly({ DSH_DESKTOP_ASSEMBLY_MANIFEST: manifest }, 'win32')
    expect(assembly.runtimePackages).toContain('@deepseek-harness/product-desktop')
    expect(assembly.resources.map(resource => resource.to)).toEqual(expect.arrayContaining([
      'desktop-extension.json', 'deepseek-harness/product.json',
    ]))
    expect(assembly.buildSteps).toEqual([])
  })

  it('keeps locked Windows runtime cache preparation available for local packaging', () => {
    const source = readFileSync(resolve(import.meta.dirname, '..', 'apps/desktop/scripts/prepare-windows-runtime-cache.ps1'), 'utf8')
    expect(source).toContain('C:\\deepseek-harness-desktop-builder\\runtime-downloads')
    expect(source).toContain('New-Item -ItemType Junction')
    expect(source).toContain('[IO.Directory]::Delete($DownloadCache)')
    expect(source).toContain('scripts\\primary-runtime\\lock.json')
    expect(source).toContain('Get-FileHash')
    expect(source).toContain('[IO.FileShare]::None')
    expect(source).toContain("[Guid]::NewGuid().ToString('N')")
    expect(source).toContain('[IO.File]::Move($Temporary, $Destination)')
    expect(source).not.toContain('[IO.File]::Move($Temporary, $Destination, $true)')
    expect(source).toContain('$Lock.Dispose()')
    expect(source).toContain('cdn.npmmirror.com/binaries/node')
    expect(source).toContain('ghfast.top/https://github.com/astral-sh/python-build-standalone')
    expect(source).toContain('mirrors.aliyun.com/pypi')
    expect(source).toContain('curl.exe -fL -C - --retry 4 --retry-all-errors')
  })

  it('makes Gitea release uploads idempotent and memory bounded', () => {
    const source = readFileSync(resolve(import.meta.dirname, '..', 'scripts/release/gitea-release.mjs'), 'utf8')
    expect(source).toContain('createReadStream(file.path)')
    expect(source).toContain('bodyFactory')
    expect(source).toContain('await backoff(attempt)')
    expect(source).toContain('GITEA_RELEASE_REPLACE_ASSETS')
    expect(source).toContain('reconciled ${asset.name} after an interrupted upload')
    expect(source).toContain('await deleteAsset(releaseId, existing.id)')
    expect(source).not.toContain('await readFile(file.path)')
  })
})
