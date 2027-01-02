import { spawnSync } from 'node:child_process'
import { existsSync, globSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import * as yaml from 'js-yaml'
import { describe, expect, it } from 'vitest'

interface WorkflowStep {
  readonly name?: string
  readonly run?: string
  readonly env?: Readonly<Record<string, string>>
}

interface WorkflowJob {
  readonly env?: Readonly<Record<string, string>>
  readonly steps: readonly WorkflowStep[]
}

interface Workflow {
  readonly env?: Readonly<Record<string, string>>
  readonly jobs: Record<string, WorkflowJob>
}

function workflow(name: string): Workflow {
  return yaml.load(readFileSync(resolve(import.meta.dirname, '..', '.gitea', 'workflows', name), 'utf8')) as Workflow
}

describe('DeepSeekHarness Electron workflows', () => {
  it('checks the official baseline, the build and product code only', () => {
    const command = workflow('electron-ci.yml').jobs.desktop?.steps
      .find(step => step.name === 'Verify upstream and product contracts')?.run ?? ''
    const build = command.indexOf('pnpm run build:artifacts\n')
    expect(command.indexOf('pnpm run verify:upstream\n')).toBeGreaterThanOrEqual(0)
    expect(build).toBeGreaterThanOrEqual(0)
    expect(command.indexOf('pnpm --filter @deepseek-harness/product-experts run typecheck\n')).toBeGreaterThan(build)
    expect(command.indexOf("node --test 'apps/product-desktop/tests/*.test.mjs'")).toBeGreaterThan(build)
    for (const scope of ['packages/deepseek-harness-product', 'packages/extensions/ui-deepseek-harness-product']) {
      expect(command.split(/\s+/u)).toContain(scope)
    }
    for (const path of command.match(/\S+\.spec\.tsx?/gu) ?? []) expect(existsSync(resolve(import.meta.dirname, '..', path)), path).toBe(true)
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

  it('keeps the shared-runner test budget aligned with upstream CI', () => {
    const upstream = yaml.load(readFileSync(resolve(import.meta.dirname, '..', '.github/workflows/ci.yml'), 'utf8')) as Workflow
    const budget = Object.values(upstream.jobs).map(job => job.env?.DSH_COVERAGE_TEST_TIMEOUT_MS)
      .find(value => value !== undefined)
    expect(budget).toBeDefined()
    expect(workflow('electron-ci.yml').jobs.desktop?.env?.DSH_COVERAGE_TEST_TIMEOUT_MS).toBe(budget)
    const packaging = yaml.load(readFileSync(resolve(import.meta.dirname, '..', '.github/workflows/product-desktop-package.yml'), 'utf8')) as Workflow
    expect(packaging.env?.DSH_COVERAGE_TEST_TIMEOUT_MS).toBe(budget)
  })

  it('checks and packages with the same native compiler', () => {
    const packaging = yaml.load(readFileSync(resolve(import.meta.dirname, '..', '.github/workflows/product-desktop-package.yml'), 'utf8')) as Workflow
    expect(packaging.jobs.package?.env?.DSH_TYPESCRIPT_COMPILER).toBe('typescript7')
    expect(workflow('electron-ci.yml').jobs.desktop?.env?.DSH_TYPESCRIPT_COMPILER).toBe('typescript7')
  })

  it('confines the mock keychain to isolated macOS UI acceptance', () => {
    const root = resolve(import.meta.dirname, '..')
    const smoke = readFileSync(resolve(root, 'apps/web/tests/deepseek-harness-desktop.e2e.ts'), 'utf8')
    expect(smoke).toContain("process.env.DSH_DESKTOP_SMOKE !== '1'")
    expect(smoke).toContain("...process.platform === 'darwin' ? ['--use-mock-keychain'] : []")
    const paths = ['apps/desktop/electron-builder.config.mjs', 'apps/product-desktop/electron-builder.config.mjs']
    for (const directory of ['apps/desktop/src', 'apps/desktop/scripts', 'apps/product-desktop/scripts',
      'packages/deepseek-harness-product/desktop/src']) {
      for (const path of readdirSync(resolve(root, directory), { recursive: true })) {
        if (typeof path === 'string' && /\.(?:ts|mjs|json)$/u.test(path)) paths.push(`${directory}/${path}`)
      }
    }
    for (const path of paths) expect(readFileSync(resolve(root, path), 'utf8'), path).not.toContain('--use-mock-keychain')
  })

  it('limits the existing authenticated proxy to official history, dependency installation and GitHub synchronization', () => {
    for (const name of ['electron-ci.yml', 'github-desktop-sync.yml']) {
      const steps = Object.values(workflow(name).jobs)[0]!.steps
      const install = steps.find(step => step.name === (name === 'electron-ci.yml' ? 'Install dependencies' : 'Install locked dependencies'))!
      expect(install.env).toEqual({ HTTPS_PROXY: '${{ secrets.DESKTOP_GITHUB_PROXY_URL }}', NODE_USE_ENV_PROXY: '1' })
      expect(steps.filter(step => step.env?.HTTPS_PROXY !== undefined).map(step => step.name))
        .toEqual(name === 'electron-ci.yml' ? ['Fetch stored Harness baseline', 'Install dependencies']
          : ['Fetch stored Harness baseline', 'Install locked dependencies', 'Synchronize desktop'])
    }
  })
})
