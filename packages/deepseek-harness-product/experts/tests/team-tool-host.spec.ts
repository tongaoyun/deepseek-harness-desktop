/* oxlint-disable -- Imported community source keeps its upstream style. */
import { partial } from './context.ts'
import { projectToolSchema } from '@deepseek-ai/dsh-tools'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { localizeTeamTool } from '../src/team-tool-locale.ts'
import { createHostLocaleReader } from '../src/i18n.ts'
import * as NativeExecutor from '@deepseek-ai/dsh-tool-registry-native'
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'

// 可指定实际 DSH 的 package.json，直接运行安装目录中的服务，而非 mock 注册器。
const hostRequire = createRequire(process.env.AGENCY_DSH_MANIFEST ?? import.meta.url)
let Context: typeof import('@deepseek-ai/cordis').Context
let ToolRuntime: typeof import('@deepseek-ai/dsh-tools').ToolRuntime
let defineTool: typeof import('@deepseek-ai/dsh-tools').defineTool
let SystemPrompt: typeof import('@deepseek-ai/dsh-system-prompt').SystemPrompt
beforeAll(async () => {
  const cordis = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/cordis')).href) as typeof import('@deepseek-ai/cordis')
  const tools = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-tools')).href) as typeof import('@deepseek-ai/dsh-tools')
  const prompt = await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-system-prompt')).href) as typeof import('@deepseek-ai/dsh-system-prompt')
  Context = cordis.Context
  ToolRuntime = tools.ToolRuntime
  defineTool = tools.defineTool
  SystemPrompt = prompt.SystemPrompt
})

describe('真实宿主工具注册与模型提示组装', () => {
  it('locale 晚于插件激活时从默认英文切换到明确选择的中文，无需工具扫描或设置面板', async () => {
    const ctx = new Context()
    let active = false
    const describeSettings = vi.fn(() => active ? [{ ns: 'locale', value: { preference: 'zh' } }] : [])
    const locale = createHostLocaleReader(partial<typeof ctx>({
      settings: { describe: describeSettings },
      on: ctx.on.bind(ctx), effect: ctx.effect.bind(ctx),
    }))
    try {
      expect(locale()).toBe('en')
      for (let i = 0; i < 76; i++) locale()
      expect(describeSettings).toHaveBeenCalledTimes(1)
      const activated = (id: string) => ctx.emit('internal/status', partial<typeof ctx.fiber>({
        state: 2, entry: { options: { id } },
      }), 1)
      activated('unrelated-plugin')
      await Promise.resolve()
      expect(describeSettings).toHaveBeenCalledTimes(1)

      active = true
      activated('locale')
      await Promise.resolve()
      expect(locale()).toBe('zh')
      expect(describeSettings).toHaveBeenCalledTimes(2)
    } finally {
      await ctx.fiber.dispose()
    }
  })

  it('批量 schema 扫描不重新投影设置，语言事件合并刷新并避免同步重入', async () => {
    const ctx = new Context()
    new SystemPrompt(ctx, SystemPrompt.Config({ includeHarnessIdentity: false, includeRuntimeContext: false }))
    const runtime = new ToolRuntime(ctx)
    await ctx.plugin(NativeExecutor).await()
    let preference = 'en'
    const describeSettings = vi.fn(() => {
      // 宿主 describe 可能发出通知，刷新期间不能再次触发自己。
      ctx.emit('settings/document-updated', 'locale' as SettingsNamespace, 1)
      return [{ ns: 'locale', value: { preference } }]
    })
    let disposeLocale: () => unknown = () => {}
    const localeCtx = partial<typeof ctx>({
      settings: { describe: describeSettings },
      on: ctx.on.bind(ctx),
      effect: (setup: () => () => void) => {
        disposeLocale = ctx.effect(setup)
        return disposeLocale
      },
    })
    const locale = createHostLocaleReader(localeCtx)
    const disposers = ['list_expert_teams', 'get_expert_team', 'summon_expert_team'].map(name =>
      runtime.register(localizeTeamTool(defineTool({
        name, description: '专家团只能在主会话中召唤。',
        parameters: { team: { type: 'string', description: '专家团稳定标识或完整名称。' } },
        output: { schema: { type: 'string' }, render: () => [] }, execute: async () => '',
      }), locale)),
    )
    try {
      for (let i = 0; i < 76; i++) runtime.getAll().map(tool => projectToolSchema(tool, true))
      expect(describeSettings).toHaveBeenCalledTimes(1)
      const english = JSON.stringify(runtime.getAll().map(tool => projectToolSchema(tool, true)))
      expect(english).not.toMatch(/[\u3400-\u9fff]/u)
      ctx.emit('settings/document-updated', 'agency-agents' as SettingsNamespace, 2)
      await Promise.resolve()
      expect(describeSettings).toHaveBeenCalledTimes(1)

      preference = 'zh'
      for (let i = 0; i < 10; i++) ctx.emit('settings/document-updated', 'locale' as SettingsNamespace, 2)
      // 即使通知来自 schema 扫描栈，也只读取快照，不同步重算。
      expect(JSON.stringify(runtime.getAll().map(tool => projectToolSchema(tool, true)))).toBe(english)
      await Promise.resolve()
      await Promise.resolve()
      expect(describeSettings).toHaveBeenCalledTimes(2)
      expect(JSON.stringify(runtime.getAll().map(tool => projectToolSchema(tool, true)))).toContain('专家团稳定标识或完整名称。')

      preference = 'en'
      ctx.emit('settings/document-updated', 'locale' as SettingsNamespace, 3)
      await Promise.resolve()
      expect(JSON.stringify(runtime.getAll().map(tool => projectToolSchema(tool, true)))).toBe(english)
      expect(describeSettings).toHaveBeenCalledTimes(3)

      ctx.emit('settings/document-updated', 'locale' as SettingsNamespace, 4)
      await disposeLocale()
      await Promise.resolve()
      expect(describeSettings).toHaveBeenCalledTimes(3)
    } finally {
      for (const dispose of disposers) dispose()
      await ctx.fiber.dispose()
    }
  })

  it('同一注册工具在中英切换后刷新模型可见工具与参数说明', async () => {
    const ctx = new Context()
    const prompt = new SystemPrompt(ctx, SystemPrompt.Config({ includeHarnessIdentity: false, includeRuntimeContext: false }))
    const runtime = new ToolRuntime(ctx)
    await ctx.plugin(NativeExecutor).await()
    let locale: 'zh' | 'en' = 'zh'
    const dispose = runtime.register(localizeTeamTool(defineTool({
      name: 'get_expert_team', description: '专家团只能在主会话中召唤。',
      parameters: { team: { type: 'string', required: true, description: '专家团稳定标识或完整名称。' } },
      output: { schema: { type: 'string' }, render: () => [] },
      execute: async () => '',
    }), () => locale))
    try {
      const chinese = await prompt.assemble()
      expect(JSON.stringify(chinese.tools)).toContain('专家团只能在主会话中召唤。')
      locale = 'en'
      const english = await prompt.assemble()
      expect(JSON.stringify(english.tools)).toContain('Expert teams can only')
      expect(JSON.stringify(english.tools)).not.toMatch(/[\u3400-\u9fff]/u)
      expect(JSON.stringify(runtime.getAll().map(tool => projectToolSchema(tool, true)))).not.toMatch(/[\u3400-\u9fff]/u)
      locale = 'zh'
      expect(JSON.stringify((await prompt.assemble()).tools)).toContain('专家团稳定标识或完整名称。')
      expect(JSON.stringify(chinese.tools)).toContain('专家团只能在主会话中召唤。')
    } finally {
      dispose()
      await ctx.fiber.dispose()
    }
  })
})
