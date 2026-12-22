/* oxlint-disable -- Imported community source keeps its upstream style. */
import z from '@deepseek-ai/schemastery'
import { EXPERT_PACKAGE_SOURCE, readExpertPackage, type ExpertPackageSource } from './package-transfer.ts'
import { registerCreationTools } from './creation-tools.ts'
import { localizeTeamTool } from './team-tool-locale.ts'
import { bindExpertPersonas } from './expert-personas.ts'
import { ExpertPackageStore } from './expert-packages.ts'
import { readPackageCatalog, readPackagePrompt } from './package-catalog.ts'
import { readCompanyTeams } from './company-teams.ts'
import { PersonaError } from './persona-error.ts'
import { teamText } from './team-i18n.ts'
import { teamCollaboration } from './team-collaboration.ts'
import { createTeamLibrary, AGENCY_TEAM_SERVICE } from './team-library.ts'
import { effectiveCoordinator, resolveEnabledTeam } from './team-contract.ts'
import { TEAM_TASK_MAX_CHARS } from './team-runtime.ts'
import { type Context, type Volatile } from '@deepseek-ai/cordis'
import { ContentFileReadError } from '@deepseek-harness/product/content-files'
import { type CompanyContentSource } from '@deepseek-harness/product/protocol'
import { errorMessage } from '@deepseek-ai/dsh-error'
import { requireAgentTeam, createTeamDispatcher, blocksNativeDelegation } from './team-engine.ts'
import { defineTool, type ToolRunContext } from '@deepseek-ai/dsh-tools'
import { join } from 'node:path'
import { EXPERT_DIVISION_ORDER, localizedExpertDescription, localizedExpertName } from './names.ts'
import { createHostLocaleReader, formatHost, matchDivision, renderExpertList, type LocaleId } from './i18n.ts'
import { readAgencySettings, personalLibrariesSchema, personalTeamDocuments, expertSettingsNamespace } from './settings.ts'
import { AGENCY_LIBRARY_SERVICE, createExpertLibrary, type AgencySettings } from './expert-library.ts'
import { SUMMON_TASK_MAX_CHARS, summonTaskDescription, normalizeTask, validateSummonSpecs } from './summon-specs.ts'
import { type Expert, isSystemError, truncate, readExpertPrompt, loadCatalog, resolveExpert, resolveCatalogRoot } from './expert-catalog.ts'
import type {} from '@deepseek-ai/dsh-subagent'
import { ExpertError } from './expert-error.ts'

export { SUMMON_EXPERTS_MAX, SUMMON_TASK_MAX_CHARS, validateSummonSpecs } from './summon-specs.ts'
export { truncate, readExpertPrompt, loadCatalog, resolveExpert } from './expert-catalog.ts'

export { default as AgencyAgentsRemote } from './remote.ts'
/**
 * Agency Experts — a summonable specialist roster for DSH.
 *
 * Reads an explicitly configured AgentSpec package collection and exposes an "expert mode":
 *
 *   - `list_experts(division?)`    browse the roster grouped by division.
 *   - `summon_expert(expert, task)` delegate a task to a subagent whose
 *     persona is that expert's, through the `ctx.subagents` spawn provider.
 *
 * Experts keep the parent's native composition and add their own instructions.
 * The Subagent runtime delivers results to the parent conversation.
 *
 * @module @deepseek-harness/product-experts
 */

export const name = 'agency-agents'
export const inject = ['tools', 'subagents', 'systemPrompt', 'settings', 'webServer']

/** 初始分类顺序；实际团队分类可由目录补充。 */
export const DEFAULT_DIVISIONS = [...EXPERT_DIVISION_ORDER]

/** 描述截断上限，避免无过滤列出全量智能体时 token 开销过大。 */
const DESCRIPTION_LIMIT = 120

/** AgentSpec root, native subagent provider, and available expert categories. */
export interface Config {
  /** Directory holding AgentSpec package directories. */
  root: string
  /** `ctx.subagents` provider name (default `spawn`). */
  provider: string
  /** Available catalog and personal-expert categories. */
  divisions: string[]
  /** Positive safe-integer subagent depth limit; omission uses the provider default. */
  maxDepth?: number
  /** 按员工隔离的个人内容设置。 */
  personalLibraries?: Volatile<Record<string, unknown>>
}

/** 按需读取专家正文的服务标识。 */
export const AGENCY_PERSONA_SERVICE = 'agencyAgentsPersona'

/** Product expert settings; volatile fields persist through official Settings without remounting. */
export const Config = z.object({
  root: z.string().default(''),
  provider: z.string().default('spawn'),
  divisions: z.array(z.string()).default(DEFAULT_DIVISIONS),
  maxDepth: z.natural().min(1).max(Number.MAX_SAFE_INTEGER),
  personalLibraries: z.any().default({}).volatile(),
})

/** 会话固定版本的专家说明读取接口。 */
export interface AgencyPersonaSource {
  getPrompt(slug: string, division: string, locale: LocaleId, sessionId?: string, signal?: AbortSignal, sha256?: string): Promise<{ prompt: string }>
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const { maxDepth } = config
  const dispatchNativeTeam = createTeamDispatcher()
  const settingsNamespace = expertSettingsNamespace('agency-agents')
  const activeLocale = createHostLocaleReader(ctx)
  const teamTx = (key: string, values?: readonly unknown[]) => teamText(activeLocale(), key, values)
  const catalogRoot = resolveCatalogRoot(config.root)
  let experts = new Map<string, Expert>()
  const companyCatalogs = new Map<string, Promise<{ experts: Map<string, Expert>; teams: Awaited<ReturnType<typeof readCompanyTeams>> }>>()
  let loadError: string | null = null
  const ready = (catalogRoot === undefined ? Promise.resolve(new Map<string, Expert>()) : loadCatalog(catalogRoot, activeLocale())).then(base => { experts = base })
    .catch((error: unknown) => { loadError = errorMessage(error) })

  async function ensureReady(): Promise<void> {
    await ready
    if (loadError !== null) throw new ExpertError(formatHost(activeLocale(), 'error.catalogLoad', { detail: loadError }), 'EXPERT_UNAVAILABLE')
  }

  const companyCatalog = (root: string) => {
    let pending = companyCatalogs.get(root)
    if (!pending) {
      pending = readPackageCatalog(root).then(async company => {
        await ensureReady()
        for (const [slug, expert] of company) {
          company.set(slug, { ...expert, company: true })
        }
        const teams = await readCompanyTeams(root, company)
        for (const [slug, expert] of teams.experts) {
          if (company.has(slug)) throw new ExpertError(teamTx('公司专家标识与专家团成员冲突'), 'EXPERT_CONFLICT')
          company.set(slug, expert)
        }
        return { experts: company, teams }
      }).catch((cause: unknown) => {
        if (companyCatalogs.get(root) === pending) companyCatalogs.delete(root)
        if (cause instanceof ContentFileReadError || isSystemError(cause)) {
          throw new PersonaError('CATALOG_READ_FAILED', activeLocale(), cause)
        }
        throw cause
      })
      companyCatalogs.set(root, pending)
    }
    return pending
  }
  const companyRoot = async (sessionId?: string, signal?: AbortSignal): Promise<string | undefined> => {
    const source = ctx.get('companyContent') as CompanyContentSource | undefined
    if (source) return (await (sessionId === undefined ? source.read(signal) : source.forSession(sessionId, signal))).expertsRoot
    return process.env.DSH_COMPANY_EXPERTS_ROOT
  }
  const summaries = new Map<string, Array<Expert & { custom: false }>>()
  const readRootSummaries = async (root: string | undefined) => {
    await ensureReady()
    await ensurePersonal()
    const key = root ?? ''
    let cached = summaries.get(key)
    if (!cached) {
      const company = root ? (await companyCatalog(root)).experts : new Map<string, Expert>()
      cached = [...experts.values(), ...company.values()].map(expert => ({ ...expert, custom: false as const }))
      summaries.set(key, cached)
    }
    return cached
  }
  const readSummaries = async (sessionId?: string, signal?: AbortSignal) =>
    readRootSummaries(await companyRoot(sessionId, signal))
  const personalRoot = await companyRoot()
  const personalLibraries = config.personalLibraries
  if (!personalLibraries) throw new ExpertError(formatHost(activeLocale(), 'error.settingsLiveUnsupported'), 'EXPERT_UNAVAILABLE')
  const readLibraries = () => personalLibrariesSchema.parse(personalLibraries.get())
  const scope = personalRoot ? personalRoot.split(/[\\/]/u).at(-3)! : 'local'
  const settingsSource = (): AgencySettings => readAgencySettings((readLibraries()[scope] ?? {}) as object, activeLocale())
  const enabledSet = (): ReadonlySet<string> => new Set(settingsSource().enabled)
  const store: Parameters<typeof createExpertLibrary>[1] = {
    read: settingsSource,
    revision: () => {
      const descriptor = ctx.settings.describe().find(item => item.ns === settingsNamespace)
      if (descriptor === undefined) throw new ExpertError(formatHost(activeLocale(), 'error.settingsMissing'), 'EXPERT_UNAVAILABLE')
      return descriptor.revision
    },
    mutate: (ops, revision) => ctx.settings.mutate(settingsNamespace, ops.map(op => ({ ...op, ...op.op === 'set' && op.path.length === 1 && op.path[0] === 'customTeams' ? { value: personalTeamDocuments(op.value) } : {}, path: ['personalLibraries', scope, ...op.path] })), revision),
  }
  const divisions = [...new Set([...DEFAULT_DIVISIONS, ...config.divisions])]
  const packages = new ExpertPackageStore(async () => {
    const root = await companyRoot()
    if (!root) throw new ExpertError('Employee-scoped personal expert storage is unavailable', 'EXPERT_UNAVAILABLE')
    if (root.split(/[\\/]/u).at(-3) !== scope) throw new ExpertError('Employee changed. Reopen the expert library.', 'EXPERT_STALE_STATE')
    return join(root, '..', '..', 'personal-experts')
  })
  let personalReady: Promise<void> | undefined
  const ensurePersonal = async (): Promise<void> => {
    const root = await companyRoot()
    if ((root ? root.split(/[\\/]/u).at(-3) : 'local') !== scope) throw new ExpertError('Employee changed. Reopen the expert library.', 'EXPERT_STALE_STATE')
    if (personalReady) return personalReady
    personalReady = (async () => {
      if (Object.hasOwn(readLibraries(), scope)) return
      await ctx.settings.mutate(settingsNamespace, [
        { op: 'set', path: ['personalLibraries', scope], value: { enabled: [], customExperts: [], customTeams: [], enabledTeams: [] } },
      ], store.revision())
    })().catch((error: unknown) => { personalReady = undefined; throw error })
    return personalReady
  }
  const library = createExpertLibrary(signal => readSummaries(undefined, signal), store, divisions, activeLocale, packages, ensurePersonal)
  const packageSource: ExpertPackageSource = {
    async read(slug, signal) {
      const companyDirectory = await companyRoot(undefined, signal)
      const catalog = await createExpertLibrary(() => readRootSummaries(companyDirectory),
        store, divisions, activeLocale, packages, ensurePersonal).catalog(signal)
      const expert = catalog.experts.find(item => item.slug === slug && !item.conflict && !item.teamMember)
      if (!expert) throw new ExpertError(formatHost(activeLocale(), 'error.expertMissing', { query: slug }), 'EXPERT_NOT_FOUND')
      let files: Record<string, string>
      if (expert.custom) {
        if (expert.packageSha256 === undefined) throw new ExpertError('Expert package is unavailable', 'EXPERT_UNAVAILABLE')
        files = await packages.readFiles(slug, expert.packageSha256, signal)
      } else {
        const root = expert.company ? companyDirectory : catalogRoot
        if (root === undefined) throw new ExpertError('Expert package is unavailable', 'EXPERT_UNAVAILABLE')
        files = await readExpertPackage(join(root, slug), slug, signal, expert.packageSha256)
      }
      return { resourceKey: 'experts/' + slug, files, catalog: { name: expert.name, division: expert.division, avatar: String(expert.avatar ?? 0) } }
    },
  }
  ctx.reflect.provide(EXPERT_PACKAGE_SOURCE, packageSource)
  const catalogForSession = (sessionId?: string, signal?: AbortSignal) => sessionId === undefined ? library.catalog(signal)
    : createExpertLibrary(() => readSummaries(sessionId, signal), store, divisions, activeLocale, packages).catalog(signal)
  const teamLibrary = createTeamLibrary(async (sessionId, signal) => {
    const root = await companyRoot(sessionId, signal)
    const all = await createExpertLibrary(() => readRootSummaries(root), store,
      divisions, activeLocale, packages, ensurePersonal).catalog(signal)
    const shared = root ? (await companyCatalog(root)).teams.teams : []
    return { all, shared }
  }, store, activeLocale)
  registerCreationTools(ctx, library, teamLibrary, activeLocale)
  ctx.systemPrompt.section({ name: 'agency:creation', order: 119, text: 'Creation requests do not invoke summon tools. For a new personal expert or team, clarify the user’s goal in conversation and generate the complete content yourself. Use list_creation_experts for category IDs and available team members. Show the design and invite revisions, then call create_custom_expert or create_expert_team to request native approval and save directly. Never send the user to an editor or ask them to fill name, description or Markdown fields. Expert files become an AgentSpec package with literal SOUL.md, optional AGENTS.md and references/assets. Team members must already exist; create missing experts with approval before saving the team. Only report success after the tool succeeds. Company publication is a separate explicit action; never publish or write substitute files.' })
  ctx.reflect.provide(AGENCY_TEAM_SERVICE, teamLibrary)
  ctx.tools.guard(exec => blocksNativeDelegation(ctx.get('subagents'), exec.agent, exec.name)
    ? teamTx('专家团成员不能继续创建子代理或扩展专家团，请将缺口交给主理人。') : undefined)
  ctx.effect(() => ctx.settings.configure({ auto: false }), 'agency-agents: settings presentation')
  const personaSource: AgencyPersonaSource = {
    async getPrompt(slug, division, locale, sessionId, signal, sha256) {
      await ensureReady()
      await ensurePersonal()
      const expert = settingsSource().customExperts?.find(item => item.slug === slug)
      if (expert) {
        if (expert.division !== division) throw new ExpertError(formatHost(locale, 'error.expertMissing', { query: slug }), 'EXPERT_NOT_FOUND')
        return { prompt: await library.getPrompt(slug, sha256) }
      }
      const root = await companyRoot(sessionId, signal)
      if (root) {
        const company = await companyCatalog(root)
        const catalog = await createExpertLibrary(() => readRootSummaries(root), store, divisions, activeLocale, packages).catalog()
        if (catalog.experts.some(expert => expert.slug === slug && expert.conflict)) {
          throw new ExpertError(formatHost(locale, 'error.expertAmbiguous', { query: slug, candidates: slug }), 'EXPERT_AMBIGUOUS')
        }
        const member = company.teams.experts.get(slug)
        if (member) {
          if (member.division !== division) throw new PersonaError('PERSONA_NOT_FOUND', locale)
          return { prompt: member.prompt }
        }
        if (company.experts.has(slug)) {
          if (sha256 && company.experts.get(slug)?.packageSha256 !== sha256) {
            const source = ctx.get('companyContent') as CompanyContentSource | undefined
            if (!source) throw new PersonaError('PERSONA_NOT_FOUND', locale)
            return readPackagePrompt(await source.expertVersion(slug, sha256, signal), signal)
          }
          return readExpertPrompt(root, slug, signal)
        }
      }
      if (catalogRoot === undefined || !(await loadCatalog(catalogRoot, locale)).has(slug)) throw new PersonaError('PERSONA_NOT_FOUND', locale)
      return readExpertPrompt(catalogRoot, slug, signal)
    },
  }
  ctx.reflect.provide(AGENCY_LIBRARY_SERVICE, library)
  ctx.reflect.provide(AGENCY_PERSONA_SERVICE, personaSource)

  function groupByDivision(catalog: readonly Expert[], withExperts: boolean, locale: LocaleId): Array<{ division: string; count: number; experts?: Array<{ name: string; emoji: string; description: string }> }> {
    const groups = new Map<string, Expert[]>()
    const enabled = enabledSet()
    for (const expert of catalog) {
      if (!enabled.has(expert.slug)) continue
      const list = groups.get(expert.division) ?? []
      list.push(expert)
      groups.set(expert.division, list)
    }
    return [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([division, list]) => ({
        division,
        count: list.length,
        ...(withExperts ? {
          experts: list
            .slice()
            .sort((a, b) => a.slug.localeCompare(b.slug))
            .map((e) => ({ name: localizedExpertName(e, locale), emoji: e.emoji, description: truncate(localizedExpertDescription(e, locale), DESCRIPTION_LIMIT) })),
        } : {}),
      }))
  }

  ctx.tools.register(defineTool({
    name: 'list_experts',
    description: 'List the available Agency domain experts grouped by division. Without a division filter it returns only division names and counts (compact); pass a division to expand it with expert names and descriptions. Call this before summon_expert when you need to choose an expert by name.',
    parameters: {
      division: { type: 'string', description: 'Optional division key to filter (e.g. engineering, marketing, security, finance, design).' },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { divisions: { type: 'array', required: true, items: { type: 'json' } }, total: { type: 'number', required: true } } },
      render: (args, value) => {
        const divisions = value.divisions as Array<{ division: string; count: number; experts?: Array<{ name: string; emoji: string; description: string }> }>
        return [{ type: 'text', text: renderExpertList(activeLocale(), args, { divisions, total: value.total as number }) }]
      },
    },
    async execute(args, exec) {
      await ensureReady()
      const query = args.division === undefined ? '' : String(args.division).trim()
      const hasFilter = query !== ''
      const locale = activeLocale()
      const catalog = await catalogForSession(exec.agent?.id, exec.signal)
      const groups = groupByDivision(catalog.experts.filter(expert => !expert.conflict && !expert.teamMember), hasFilter, locale)
      const listed = hasFilter ? groups.filter(group => matchDivision(query, group.division)) : groups
      return { divisions: listed, total: listed.reduce((total, group) => total + group.count, 0) }
    },
  }))

  const startExpert = bindExpertPersonas(ctx, personalRoot ? join(personalRoot, '..', '..', 'expert-personas') : undefined)

  function expertPersonaFor(agent: NonNullable<ToolRunContext['agent']>, locale: LocaleId, signal: AbortSignal) {
    const provider = ctx.subagents.getProvider(config.provider)
    if (provider === undefined) throw new ExpertError(formatHost(locale, 'error.providerMissing', { provider: config.provider }), 'EXPERT_UNSUPPORTED_PROVIDER')
    if (maxDepth !== undefined && !provider.capabilities.depthLimit) throw new ExpertError(formatHost(locale, 'error.providerNoMaxDepth', { provider: config.provider }), 'EXPERT_UNSUPPORTED_PROVIDER')
    if (provider.continuable !== true) throw new ExpertError(formatHost(locale, 'error.expertProviderUnsupported'), 'EXPERT_UNSUPPORTED_PROVIDER')
    return async (expert: { slug: string; division: string; packageSha256?: string }) => {
      const { prompt } = await personaSource.getPrompt(expert.slug, expert.division, locale, agent.id, signal, expert.packageSha256)
      return prompt
    }
  }

  async function runExpert(query: unknown, task: unknown, exec: ToolRunContext): Promise<{ expert: string; agent: string }> {
    const locale = activeLocale()
    const taskText = normalizeTask(task, locale)
    const parent = exec.agent
    if (parent === undefined) throw new ExpertError(formatHost(locale, 'error.summonRequiresAgent'), 'EXPERT_CONTEXT_UNAVAILABLE')
    const readPersona = expertPersonaFor(parent, locale, exec.signal)
    const expert = resolveExpert((await catalogForSession(parent.id, exec.signal)).experts.filter(expert => !expert.conflict && !expert.teamMember), query, locale)
    if (!enabledSet().has(expert.slug)) throw new ExpertError(formatHost(locale, 'error.expertDisabled', { name: localizedExpertName(expert, locale) }), 'EXPERT_DISABLED')
    const persona = await readPersona(expert)
    const name = localizedExpertName(expert, locale)
    const activation = await startExpert(persona, childId => ctx.subagents.startActivation({
      childId,
      provider: config.provider,
      label: name,
      prompt: [{ type: 'text', text: taskText }],
      parent,
      ...(maxDepth === undefined ? {} : { maxDepth }),
      signal: exec.signal,
      delivery: 'parent',
    }))
    // The native inbox owns output delivery. Observe capture failures without delaying startup.
    void activation.result.catch(() => undefined)
    return { expert: name, agent: activation.name }
  }

  ctx.tools.register(defineTool({
    name: 'summon_expert',
    description: "Summon a domain expert from the available personal and team-shared roster to complete a task: starts a specialist subagent with the expert's instructions. The result arrives as a native subagent message. If the user already named this expert, call this immediately. Do not read the project or do the analysis yourself. Call list_experts first only if you do not know the expert name.",
    parameters: {
      expert: { type: 'string', required: true, description: 'Expert name to summon (e.g. "Frontend Developer").' },
      task: { type: 'string', required: true, description: summonTaskDescription('single') },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { expert: { type: 'string', required: true }, agent: { type: 'string', required: true } } },
      render: (_args, value) => [{ type: 'text', text: formatHost(activeLocale(), 'expert.dispatched', { expert: value.expert, agent: value.agent }) }],
    },
    async execute(args, exec) {
      await ensureReady()
      return runExpert(args.expert, args.task, exec)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'summon_experts',
    description: 'Summon multiple domain experts in parallel to work on one mission. If the user already named these experts, call this immediately. Do not read the project or do the analysis yourself. At most 8 experts can be requested. The native subagent limit applies. Returns accepted agent names and any dispatch errors; wait for native result messages.',
    parameters: {
      experts: {
        type: 'array',
        required: true,
        description: 'The experts to summon, each with an expert name and its own task.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            expert: { type: 'string', required: true, description: 'Expert name (e.g. "Frontend Developer").' },
            task: { type: 'string', required: true, description: summonTaskDescription('member') },
          },
        },
      },
    },
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { results: { type: 'array', required: true, items: { type: 'json' } } } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value.results) }],
    },
    async execute(args, exec) {
      await ensureReady()
      const locale = activeLocale()
      if (exec.agent === undefined) throw new ExpertError(formatHost(locale, 'error.summonManyRequiresAgent'), 'EXPERT_CONTEXT_UNAVAILABLE')
      const specs = validateSummonSpecs(args.experts, locale)
      const results = await Promise.all(specs.map(async (spec): Promise<{ ok: true; expert: string; agent: string } | { ok: false; expert: string; error: string }> => {
        try {
          return { ...await runExpert(spec.expert, spec.task, exec), ok: true }
        } catch (error) {
          return { expert: spec.expert, ok: false, error: errorMessage(error) }
        }
      }))
      exec.signal.throwIfAborted()
      return { results }
    },
  }))

const requireParent = (exec: ToolRunContext) => {
    if (!exec.agent)
        throw new ExpertError(teamTx("专家团只能在主会话中召唤。"), 'EXPERT_CONTEXT_UNAVAILABLE');
    const parent = exec.agent.session.header.parentSession;
    if (parent !== undefined)
        throw new ExpertError(teamTx("专家成员不能继续召唤专家团。"), 'EXPERT_CONTEXT_UNAVAILABLE');
    return exec.agent;
};
const teamOutput = { schema: { type: 'object' as const, additionalProperties: false, properties: { report: { type: 'string' as const, required: true as const } } }, render: (_args: unknown, value: {
        report?: unknown;
    }) => [{ type: 'text' as const, text: String(value.report ?? '') }] };
ctx.tools.register(localizeTeamTool(defineTool({ name: 'list_expert_teams', description: teamTx("列出已启用专家团。召唤前使用 get_expert_team 读取主理人规则及成员分工。"), parameters: {}, output: teamOutput,
    async execute(_args, exec) { requireParent(exec); const snapshot = await teamLibrary.snapshot(exec.agent?.id, exec.signal); return { report: JSON.stringify(snapshot.teams.filter(t => snapshot.enabledTeams.includes(t.id)).map(t => ({ id: t.id, name: t.name, description: t.description }))) }; }, }), activeLocale));
ctx.tools.register(localizeTeamTool(defineTool({ name: 'get_expert_team', description: teamTx("读取已启用专家团的目标、分工和主理人提示词。当前主会话应先按该规则澄清任务，再调用 summon_expert_team，之后统一汇总。"),
    parameters: { team: { type: 'string', required: true, description: teamTx("专家团稳定标识或完整名称。") } }, output: teamOutput,
    async execute(args, exec) {
        requireParent(exec);
        const snapshot = await teamLibrary.snapshot(exec.agent?.id, exec.signal);
        const team = resolveEnabledTeam(snapshot, String(args.team), activeLocale());
        return { report: JSON.stringify({ ...team, coordinator: effectiveCoordinator(team, activeLocale()), collaboration: teamCollaboration(team, activeLocale()), revision: snapshot.revision }) };
    },
}), activeLocale));
ctx.tools.register(localizeTeamTool(defineTool({ name: 'summon_expert_team', description: teamTx("通过 Agent Team 委派专家团。先读取 get_expert_team 的主理人规则并提供任务简报。收到启动确认后，使用 wait_agent 等待成员结论，由当前主会话汇总。"),
    parameters: { team: { type: 'string', required: true, description: teamTx("专家团稳定标识或完整名称。") }, task: { type: 'string', required: true, description: teamTx("目标、约束和文件路径。不要粘贴源码、CSS、HTML 或带引号的代码，否则工具参数会变成非法 JSON。最多{0}字。") } }, output: teamOutput,
    async execute(args, exec) {
        const agent = requireParent(exec);
        const [snapshot, catalog] = await Promise.all([teamLibrary.snapshot(agent.id, exec.signal), catalogForSession(agent.id, exec.signal)]);
        if (snapshot.revision !== catalog.revision)
            throw new ExpertError(teamTx("名册已更新，请重新读取专家团。"), 'EXPERT_STALE_STATE');
        const team = resolveEnabledTeam(snapshot, String(args.team), activeLocale());
        const locale = activeLocale();
        const service = requireAgentTeam(ctx, agent, locale);
        const result = await dispatchNativeTeam({ team, locale, experts: catalog.experts, enabled: catalog.enabled, task: String(args.task ?? ''), revision: snapshot.revision,
            signal: exec.signal, agent, service, subagents: ctx.subagents, maxDepth, provider: config.provider,
            startExpert, readPersona: expertPersonaFor(agent, locale, exec.signal) });
        return { report: JSON.stringify(result) };
    },
}), activeLocale, [TEAM_TASK_MAX_CHARS]));
ctx.systemPrompt.section({ name: 'agency:teams', order: 118, text: context => {
        const agent = (context as {
            agent?: {
                session?: {
                    header?: {
                        parentSession?: unknown;
                    };
                };
            };
        }).agent;
        return agent?.session?.header?.parentSession !== undefined ? '' : teamTx("专家团由当前主会话担任主理人。先用 get_expert_team 读取协调规则及分工，明确目标和范围后调用 summon_expert_team，提供目标、背景、资料路径、约束及未知项。启动确认后用 wait_agent 等待成员结论，对照本次任务板和验收清单核对证据及分歧，再统一交付。成员结果是分析材料。报告失败成员及覆盖缺口，一次任务只使用一个专家团。");
    } });
  ctx.systemPrompt.section({
    name: 'agency:experts',
    order: 117,
    text: (context) => {
      const agent = (context as { agent?: { session?: { header?: { parentSession?: unknown } } } }).agent
      if (agent?.session?.header?.parentSession !== undefined) return ''
      return '## Agency expert mode\nThe parent session uses personal and team-shared domain experts. The user enables experts in the expert library; only enabled experts can be summoned. A composer selection inserts one enabled expert as a native reference chip; all remaining draft text is that expert\'s task. When the user message already names experts, call summon_expert or summon_experts immediately. Summarize that message into the user goal, constraints, and file paths; do not pass the raw text when it is long. Do not call list_experts, read the project, or do the analysis yourself. Experts read the files and produce the analysis; the parent only synthesizes their results. Call list_experts only when the user did not name an expert. summon_experts accepts at most 8 experts. After dispatch, continue useful work and use wait_agent to receive native result messages before delivering a synthesis. Report any dispatch failures. A disabled expert cannot be summoned. When calling either tool, pass only a short brief: the user goal, constraints, and file paths. Do not paste source, CSS, HTML, or quoted code into the tool argument; an unescaped quote makes the JSON invalid and no expert starts. Each task must stay within ' + SUMMON_TASK_MAX_CHARS + ' characters. Experts read the files themselves.'
    },
  })
}
