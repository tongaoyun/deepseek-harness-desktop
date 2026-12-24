// @vitest-environment jsdom
/** Builtin pages register without catalog readiness and release all UI effects. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import type { PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import * as Gateway from '@deepseek-ai/dsh-api-gateway/client'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import { RemoteMock, ok } from '@deepseek-ai/dsh-remote-mock'
import { createSectionLedger } from '@deepseek-ai/dsh-client-ui-plugin-manager/src/client/section-ledger.ts'
import * as Experts from '@deepseek-harness/product-experts/client'
import * as ProductUi from '../src/client/index.ts'
import { expect, it, onTestFinished, vi } from 'vitest'

// Load the expert page from source, as the product bundle does.
vi.mock('@deepseek-harness/product-experts/client', async () => ({
  // Cordis probes these optional plugin members; a module mock rejects undeclared names.
  name: undefined, Config: undefined, reusable: undefined, filter: undefined, default: undefined,
  ...await vi.importActual('../../../deepseek-harness-product/experts/src/client.ts'),
}))

it('mounts the library while the expert module awaits its own native services', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('sessions', {} as never)
  ctx.provide('conversation', {} as never)
  ctx.reflect.provide('uiWorkspace', { startSession: vi.fn(), openSession: vi.fn() })
  const removeCommand = vi.fn()
  ctx.reflect.provide('commandUi', { register: vi.fn(() => removeCommand) })
  slots.register({ name: 'root', children: {
    main: { kind: 'keyed', scope: 'root' },
  } }, (props: PropsRenderSlots<'main'>) => { void props.renderSlot; return null })
  const owner = ctx.plugin(ProductUi)
  await owner.await()
  expect(slots.entries('main').map(entry => entry.options.key)).toEqual(['deepseek-harness-library'])
  expect(ctx.get('remote')).toBeUndefined()
  await owner.dispose()
  expect(slots.entries('main')).toHaveLength(0)
  expect(removeCommand).toHaveBeenCalledOnce()
})

it('follows the official connectors switch instead of turning the section on itself', async () => {
  const patch = await readFile(join(import.meta.dirname, '../cordis.patch.yml'), 'utf8')
  expect(patch).not.toContain('client-ui-connectors')
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  ctx.provide('locale', new LocaleRuntime(ctx))
  ctx.provide('sessions', {} as never)
  ctx.provide('conversation', {} as never)
  ctx.reflect.provide('uiWorkspace', { startSession: vi.fn(), openSession: vi.fn() })
  ctx.reflect.provide('commandUi', { register: vi.fn(() => vi.fn()) })
  const ledger = createSectionLedger()
  ctx.provide('pluginSections', ledger.registry)
  const sections = () => ledger.source.getSnapshot().map(section => section.id)
  await ctx.plugin(ProductUi).await()
  expect(sections()).toEqual([])
  for (let round = 0; round < 2; round++) {
    const closeConnectors = slots.register({ name: 'root', children: {
      'plugins.section.detail': { kind: 'keyed', scope: 'root' }, 'connectors.custom': { kind: 'single', scope: 'root' },
    } }, (props: PropsRenderSlots<'plugins.section.detail' | 'connectors.custom'>) => { void props.renderSlot; return null })
    await vi.waitFor(() => {
      expect(sections()).toEqual(['product-company-connectors'])
      expect(slots.entries('plugins.section.detail').map(entry => entry.options.key)).toEqual(['product-company-connectors'])
    })
    closeConnectors()
    await vi.waitFor(() => { expect(sections()).toEqual([]) })
  }
})

it('owns main pages, mention sources and remote mounts across unload and reload', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SlotRegistry).await()
  const slots = ctx.get('slots') as SlotRegistry
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  locale.addLanguage({ id: 'fr', label: 'Français', fallback: 'en' })
  locale.setLocale('fr')
  ctx.provide('sessions', {} as never)
  ctx.provide('conversation', {} as never)
  ctx.provide('layout', {} as never)
  ctx.reflect.provide('fileActions', { save: vi.fn(), copyImage: vi.fn(), canSaveAs: false })
  ctx.reflect.provide('uiWorkspace', { startSession: vi.fn() })
  const sources = new Set<object>()
  ctx.provide('inputTriggers', { registerSource(source: object) {
    sources.add(source)
    return () => { sources.delete(source) }
  } } as never)
  // Catalog stays blocked through unload: pages must register and release without awaiting it.
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  onTestFinished(release)
  const mock = RemoteMock.create()
  mock.unary('agencyAgents/getCatalog', async () => {
    await gate
    return ok({ revision: 0, divisions: [], experts: [], warnings: [] })
  })
  mock.unary('agencyAgents/getTeams', () => ok({ revision: 0, teams: [] }))
  installConnection(ctx, { interactions: 'none', transport: { rpc: mock.rpc } })
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(Gateway)
  slots.register({ name: 'root', children: {
    main: { kind: 'keyed', scope: 'root' },
    'conversation.input.left': { kind: 'list', scope: 'session' },
  } }, (props: PropsRenderSlots<'main' | 'conversation.input.left'>) => { void props.renderSlot; return null })
  for (let index = 0; index < 2; index++) {
    const owner = ctx.plugin((child: Context) => { child.plugin(Experts) })
    await owner.await()
    await vi.waitFor(() => { expect(slots.entries('main').map(entry => entry.options.key).sort()).toEqual([
      'deepseek-harness-experts',
    ]) })
    expect(locale.bind('agency')('code.copy')).toBe('Copy')
    const removeFrench = locale.register('agency', 'fr', { 'code.copy': 'Copier' })
    expect(locale.bind('agency')('code.copy')).toBe('Copier')
    removeFrench()
    expect(sources.size).toBeGreaterThan(0)
    expect(ctx.get('remote.agencyAgents')).toBeDefined()
    await owner.dispose()
    expect(slots.entries('main')).toHaveLength(0)
    expect(slots.entries('conversation.input.left')).toHaveLength(0)
    expect(sources.size).toBe(0)
    expect(ctx.get('remote.agencyAgents')).toBeUndefined()
  }
})
