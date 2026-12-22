/** Complete AgentSpec exports retain the selected source and immutable company version. */
import { MemorySessionDataService } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import * as Include from '@deepseek-ai/cordis-plugin-include'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Typert from '@deepseek-ai/dsh-typert-registry'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import Access from '@deepseek-ai/dsh-api-remote-access'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import { contentDigest } from '@deepseek-harness/product/company-content'
import type { CompanyContentSource } from '@deepseek-harness/product/protocol'
import { installCompanyContent } from '../../desktop/src/company-content.ts'
import { contentIndex, encoded, expertFiles, versionRef } from '../../product/tests/content-fixtures.ts'
import { createHash } from 'node:crypto'
import { promises as localFs } from 'node:fs'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as Experts from '../src/index.ts'
import Remote from '../src/remote.ts'
import { ExpertPackageStore, expertPackageFiles } from '../src/expert-packages.ts'

async function fixture(locale = 'en') {
  const root = await mkdtemp(join(tmpdir(), 'expert-export-loader-'))
  const ctx = new Context()
  const cleanup: Array<() => Promise<void>> = []
  onTestFinished(async () => {
    try { await Promise.all(cleanup.map(finish => finish())) }
    finally {
      try { await ctx.fiber.dispose() }
      finally {
        vi.restoreAllMocks()
        await rm(root, { recursive: true, force: true })
      }
    }
  })
  const signal = new AbortController().signal
  const makeRelease = async (version: string, name: string) => {
    const files = { ...expertFiles('company-expert', name + ' {{literal}}'),
      'experts/company-expert/assets/中文模板.bin': Buffer.from([0, 128, 255]).toString('base64') }
    const ref = { ...versionRef('experts/company-expert', files), name, catalog: { division: 'engineering', avatar: '7' } }
    const all = { ...files, 'catalog.json': encoded(JSON.stringify(contentIndex(version, [ref]))) }
    const installed = await installCompanyContent(join(root, 'cache'), 'employee',
      { version, sha256: contentDigest(all), files: all }, signal)
    return { files, installed, catalog: { name, division: 'engineering', avatar: '7' } }
  }
  const first = await makeRelease('1.0.0', '公司专家旧版')
  const second = await makeRelease('2.0.0', '公司专家新版')
  const personal = { slug: 'personal-expert', name: '个人专家', description: '个人说明', division: 'specialized', avatar: 5,
    prompt: 'Personal instructions {{literal}}', agents: '', resources: { 'assets/个人模板.bin': encoded('Personal template') } }
  const packages = new ExpertPackageStore(async () => join(first.installed.expertsRoot, '..', '..', 'personal-experts'))
  const personalRef = await packages.save(personal.slug, personal)
  const { prompt: _prompt, agents: _agents, resources: _resources, ...personalMetadata } = personal
  let current = first.installed
  ctx.provide('companyContent', {
    read: async () => current, forSession: async () => current, refresh: async () => undefined,
    expertVersion: async () => { throw new Error('Unexpected exact expert version read') },
  } satisfies CompanyContentSource)
  const localFiles = { ...expertFiles('local-expert', 'Local instructions {{literal}}'),
    'experts/local-expert/references/本地资料.md': encoded('Local reference') }
  for (const [path, bytes] of Object.entries(localFiles)) {
    const file = join(root, 'local', path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, Buffer.from(bytes, 'base64'))
  }
  ctx.provide('subagents', { getProvider: () => undefined })
  ctx.provide('settings', { configure: () => () => {}, describe: () => [{ ns: 'agency-agents', revision: 0 }, { ns: 'locale', value: { preference: locale } }] })
  ctx.provide('webServer', {})
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(SessionProjections)
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, prompt: SystemPrompt, tools: Tools,
    experts: Experts, remote: Remote, typert: Typert, access: Access, gateway: Gateway })
  const config = join(root, 'cordis.yml')
  await writeFile(config, JSON.stringify(['prompt', 'tools', 'typert', 'access', 'gateway', 'remote', 'experts']
    .map(name => ({ name: `cordis:${name}`, ...name === 'experts' ? { config: {
      root: join(root, 'local', 'experts'),
      personalLibraries: { [createHash('sha256').update('employee').digest('hex')]: {
        enabled: [], customExperts: [{ ...personalMetadata, ...personalRef }],
      } },
    } } : {} }))))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) await entry.fiber?.await()
  const peer = new Peer(ctx, { principal: { kind: 'owner' } })
  return { first, second, localFiles, personalFiles: expertPackageFiles(personal.slug, personal), cleanup,
    localRoot: join(root, 'local', 'experts'),
    personalRoot: join(first.installed.expertsRoot, '..', '..', 'personal-experts', personal.slug, personalRef.packageSha256),
    prompt: () => ctx.typertGateway.invoke({ namespace: 'agencyAgents', method: 'getPrompt',
      args: { slug: personal.slug, division: personal.division }, peer, signal }),
    update: () => { current = second.installed },
    importDraft: (source: string | Record<string, string>) => ctx.typertGateway.invoke({
      namespace: 'agencyAgents', method: 'importExpert', args: { source }, peer, signal }),
    invoke: (slug: string, requestSignal = signal) => ctx.typertGateway.invoke({ namespace: 'agencyAgents', method: 'exportExpert',
      args: { slug }, peer, signal: requestSignal }),
  }
}

it.each(['local', 'company', 'personal'] as const)('exports complete files from the selected %s source while all catalogs are installed', async (source) => {
  const { invoke, importDraft, first, localFiles, personalFiles } = await fixture()
  const expected = {
    local: { files: localFiles, catalog: { name: 'local-expert', division: 'specialized', avatar: '0' } },
    company: { files: first.files, catalog: first.catalog },
    personal: { files: personalFiles, catalog: { name: '个人专家', division: 'specialized', avatar: '5' } },
  }
  expect(await invoke(source + '-expert')).toEqual({ resourceKey: 'experts/' + source + '-expert', ...expected[source] })
  expect(await importDraft(source + '-expert')).toEqual(await importDraft(expected[source].files))
})

it('rejects an installed company attachment whose bytes differ from the published package', async () => {
  const { first, invoke } = await fixture()
  await writeFile(join(first.installed.expertsRoot, 'company-expert/assets/中文模板.bin'), Buffer.from([0, 129, 255]))
  await expect(invoke('company-expert')).rejects.toThrow('公司内容校验失败')
})

it.each((['local', 'company', 'personal'] as const).flatMap(source => (['grow', 'shrink'] as const).map(change => ({ source, change }))))(
  'rejects and localizes a $source resource that changes during export: $change', async ({ source, change }) => {
    const { invoke, first, localRoot, personalRoot } = await fixture(change === 'grow' ? 'zh' : 'en')
    const resourceForSource = () => {
      if (source === 'company') return join(first.installed.expertsRoot, 'company-expert/assets/中文模板.bin')
      if (source === 'local') return join(localRoot, 'local-expert/references/本地资料.md')
      return join(personalRoot, 'assets/个人模板.bin')
    }
    const resource = resourceForSource()
    const original = await readFile(resource)
    const open = localFs.open
    const opened: Awaited<ReturnType<typeof open>>[] = []
    const probe = vi.spyOn(localFs, 'open').mockImplementation(async (...args) => {
      const handle = await open(...args)
      if (args[0] !== resource) return handle
      opened.push(handle)
      const stat = handle.stat.bind(handle)
      vi.spyOn(handle, 'stat').mockImplementationOnce(async () => {
        const info = await stat()
        await writeFile(resource, change === 'grow' ? Buffer.alloc(1024 * 1024) : original.subarray(0, 1))
        return info
      })
      return handle
    })
    onTestFinished(() => { probe.mockRestore() })
    const outcome = await invoke(source + '-expert').then(() => 'Unexpected export success', (error: unknown) => {
      if (!(error instanceof Error)) throw error
      return error.message
    })
    expect(outcome).toBe(change === 'grow' ? '导出时资源发生变化，请等待编辑完成后重试。'
      : 'A resource changed during export. Finish editing and try again.')
    expect(opened).toHaveLength(1)
    expect(opened[0].fd).toBe(-1)
    probe.mockRestore()
    await writeFile(resource, original)
    const result = await invoke(source + '-expert')
    expect(result).toHaveProperty('resourceKey', 'experts/' + source + '-expert')
  },
)

it.each(['company', 'personal'] as const)('cancels an in-progress %s package read and closes the file before retry', async (source) => {
  const { invoke, first, personalRoot, cleanup } = await fixture()
  const resource = source === 'company' ? join(first.installed.expertsRoot, 'company-expert/assets/中文模板.bin')
    : join(personalRoot, 'assets/个人模板.bin')
  const started = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  const open = localFs.open
  const opened: Awaited<ReturnType<typeof open>>[] = []
  const probe = vi.spyOn(localFs, 'open').mockImplementation(async (...args) => {
    const handle = await open(...args)
    if (args[0] !== resource) return handle
    opened.push(handle)
    const stat = handle.stat.bind(handle)
    vi.spyOn(handle, 'stat').mockImplementationOnce(async () => {
      const info = await stat()
      started.resolve(undefined)
      await release.promise
      return info
    })
    return handle
  })
  const controller = new AbortController()
  const pending = invoke(source + '-expert', controller.signal)
  const outcome = pending.then(() => ({ exported: true }), (error: unknown) => ({ error }))
  cleanup.push(async () => { release.resolve(undefined); await outcome; probe.mockRestore() })
  await started.promise
  controller.abort(new Error('Export view closed'))
  release.resolve(undefined)
  expect(await outcome).toHaveProperty('error')
  expect(opened).toHaveLength(1)
  expect(opened[0].fd).toBe(-1)
  probe.mockRestore()
  expect(await invoke(source + '-expert')).toHaveProperty('resourceKey', 'experts/' + source + '-expert')
})

it('blocks personal export and model instructions when the fixed package contains an unrecorded resource', async () => {
  const { invoke, prompt, personalRoot } = await fixture()
  await expect(prompt()).resolves.toHaveProperty('prompt', expect.stringContaining('Personal instructions {{literal}}'))
  const path = join(personalRoot, 'assets/unrecorded.md')
  await writeFile(path, 'Unrecorded content')
  await expect(invoke('personal-expert')).rejects.toThrow('公司内容校验失败')
  await expect(prompt()).rejects.toThrow('公司内容校验失败')
  expect(await readFile(path, 'utf8')).toBe('Unrecorded content')
})

it.each(['refresh', 'cancel'] as const)('retains one export version across a company catalog %s during metadata reads', async (action) => {
  const { invoke, first, second, update, cleanup } = await fixture()
  const entered = Promise.withResolvers<undefined>(), release = Promise.withResolvers<undefined>()
  let blocked = false
  const open = localFs.open
  vi.spyOn(localFs, 'open').mockImplementation(async (...args) => {
    if (!blocked && args[0] === join(first.installed.expertsRoot, 'company-expert', 'manifest.json')) {
      blocked = true
      entered.resolve(undefined)
      await release.promise
    }
    return open(...args)
  })
  const controller = new AbortController()
  const pending = invoke('company-expert', controller.signal)
  const outcome = pending.then(value => ({ value }), (error: unknown) => ({ error }))
  cleanup.push(async () => { release.resolve(undefined); await outcome })
  await entered.promise
  update()
  if (action === 'cancel') controller.abort(new Error('Export cancelled'))
  release.resolve(undefined)
  const result = await outcome
  if (action === 'cancel') expect(result).toHaveProperty('error')
  else expect(result).toEqual({ value: { resourceKey: 'experts/company-expert', files: first.files, catalog: first.catalog } })
  expect(await invoke('company-expert')).toEqual({ resourceKey: 'experts/company-expert', files: second.files, catalog: second.catalog })
})
