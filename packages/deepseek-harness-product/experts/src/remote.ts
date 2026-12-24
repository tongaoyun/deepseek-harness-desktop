import { EXPERT_PACKAGE_SOURCE, importExpertPackage, type ExpertPackageSource } from './package-transfer.ts'
import { ContentFileReadError } from '@deepseek-harness/product/content-files'
import { publishedTeamSchema } from '@deepseek-harness/product/company-team'
import { AGENCY_TEAM_SERVICE, type AgencyTeamLibrary } from './team-library.ts'
import { teamText } from './team-i18n.ts'
import type { TeamInput } from '@deepseek-harness/product/company-team'
import { teamHasPinnedMembers, type TeamSnapshot } from './team-contract.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { CompanyContentSource } from '@deepseek-harness/product/protocol'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { TypertContribution } from '@deepseek-ai/dsh-typert-registry'
import type {} from '@deepseek-ai/dsh-typert-registry'
import { AGENCY_AGENTS_DESCRIPTORS } from './remote-contract.ts'
import { TYPERT as generatedHost } from './generated/typert.host.js'
import { AGENCY_PERSONA_SERVICE, type AgencyPersonaSource } from './index.ts'
import { formatHost, readHostLocale } from './i18n.ts'
import { AGENCY_LIBRARY_SERVICE, type AgencyExpertLibrary } from './expert-library.ts'
import type { CatalogSnapshot, CustomExpertInput, ExpertDetails } from './expert-contract.ts'
import { connectorRequirements } from './expert-connectors.ts'
import { ExpertError } from './expert-error.ts'

function personaSource(ctx: Context): AgencyPersonaSource {
  try {
    const source = ctx.get(AGENCY_PERSONA_SERVICE) as AgencyPersonaSource | undefined
    if (source !== undefined) return source
  } catch (cause: unknown) {
    throw new ExpertError(formatHost(readHostLocale(ctx), 'error.personaSourceUnavailable'), 'EXPERT_UNAVAILABLE', { cause })
  }
  throw new ExpertError(formatHost(readHostLocale(ctx), 'error.personaSourceUnavailable'), 'EXPERT_UNAVAILABLE')
}

/** Retain native Host metadata while applying the product's semantic validators. */
const TYPERT = {
  ...generatedHost as TypertContribution,
  invocations: AGENCY_AGENTS_DESCRIPTORS,
} satisfies TypertContribution

/** 供客户端读取和保存已启用专家的顶层 Host Remote 服务。 */
export default class AgencyAgentsRemote extends TypertRemoteService {
  static inject = ['settings', 'typert']

  constructor(ctx: Context) {
    super(ctx, 'agencyAgents')
    this.ctx.typert.register(TYPERT)
  }

  /** Import complete package bytes into a personal draft; saving remains explicit.
   * @param source - Catalog slug or complete base64-encoded files from a local import.
   * @param signal - Native request cancellation.
   * @returns Editable package draft.
   */
  @Remote('importExpert')
  async importExpert(source: string | Record<string, string>, signal: AbortSignal): Promise<CustomExpertInput> {
    signal.throwIfAborted()
    const files = typeof source === 'string' ? (await this.exportExpert(source, signal)).files : source
    signal.throwIfAborted()
    return importExpertPackage(files)
  }

  /** Export the complete selected package, including binary resources.
   * @param slug - Selected expert identifier.
   * @param signal - Native request cancellation.
   * @returns Complete package.
   */
  @Remote('exportExpert')
  async exportExpert(slug: string, signal: AbortSignal): Promise<{
    resourceKey: string
    files: Record<string, string>
  }> {
    signal.throwIfAborted()
    const source = this.ctx.get(EXPERT_PACKAGE_SOURCE) as ExpertPackageSource | undefined
    if (!source) throw new ExpertError('Expert package source is unavailable', 'EXPERT_UNAVAILABLE')
    let value: Awaited<ReturnType<ExpertPackageSource['read']>>
    try { value = await source.read(slug, signal) }
    catch (cause) {
      if (cause instanceof ContentFileReadError) throw new ExpertError(formatHost(readHostLocale(this.ctx), cause.code), 'EXPERT_INVALID_INPUT', { cause })
      throw cause
    }
    signal.throwIfAborted()
    return value
  }

  private teams(): AgencyTeamLibrary {
    const library = this.ctx.get(AGENCY_TEAM_SERVICE) as AgencyTeamLibrary | undefined
    if (!library) throw new ExpertError(teamText(readHostLocale(this.ctx), '专家团服务不可用，请重新加载插件。'), 'EXPERT_UNAVAILABLE')
    return library
  }

  /**
   * 读取个人专家团及固定版本成员目录。
   * @param signal - 当前读取的原生 Remote 取消信号。
   * @returns 个人专家团和成员目录。
   */
  @Remote('getTeams')
  async getTeams(signal: AbortSignal): Promise<TeamSnapshot> {
    signal.throwIfAborted()
    const snapshot = await this.teams().snapshot(undefined, signal)
    signal.throwIfAborted()
    return snapshot
  }

  /**
   * Export one saved team with immutable references to published company experts.
   * @param id - Personal team identifier.
   * @param expectedRevision - Revision read before preparing the submission.
   * @param signal - Native Remote cancellation for version and catalog reads.
   * @returns Resource key and Base64-encoded files for company review.
   */
  @Remote('exportTeam')
  async exportTeam(id: string, expectedRevision: number, signal: AbortSignal): Promise<{
    resourceKey: string
    files: Record<string, string>
  }> {
    signal.throwIfAborted()
    const company = this.ctx.get('companyContent') as CompanyContentSource | undefined
    const companyVersion = await company?.read(signal)
    signal.throwIfAborted()
    const snapshot = await this.teams().snapshot(undefined, signal)
    signal.throwIfAborted()
    const team = snapshot.teams.find(item => item.id === id && !('company' in item && item.company))
    if (!team || snapshot.revision !== expectedRevision) throw new ExpertError(teamText(readHostLocale(this.ctx), '专家团已更新，请刷新后提交'), 'EXPERT_STALE_STATE')
    const catalog = await this.library().catalog(signal)
    signal.throwIfAborted()
    const published = new Set(catalog.experts.filter(item => item.company && !item.conflict && !item.teamMember).map(item => item.slug))
    if (!teamHasPinnedMembers(team) || team.members.some(member => !published.has(member.expertSlug))) {
      throw new ExpertError(teamText(readHostLocale(this.ctx), '发布团队前，请先发布成员专家并选择公司专家版本。'), 'EXPERT_INVALID_INPUT')
    }
    signal.throwIfAborted()
    const latest = await this.teams().snapshot(undefined, signal)
    signal.throwIfAborted()
    const latestCompany = await company?.read(signal)
    signal.throwIfAborted()
    if (latest.revision !== expectedRevision || latestCompany?.sha256 !== companyVersion?.sha256) throw new ExpertError(teamText(readHostLocale(this.ctx), '专家团已更新，请刷新后提交'), 'EXPERT_STALE_STATE')
    const { id: _id, ...definition } = team
    const key = 'teams/' + id.slice('team-custom-'.length)
    const content = publishedTeamSchema.parse({ schemaVersion: 1, id: key.slice('teams/'.length), team: definition })
    return { resourceKey: key, files: { [key + '.json']: Buffer.from(JSON.stringify(content)).toString('base64') } }
  }

  /**
   * 保存个人专家团，过期修订号拒绝写入。
   * @param team - 待保存的个人专家团。
   * @param enabled - 保存后的启用选择。
   * @param expectedRevision - 调用方读取的官方配置修订号。
   * @param signal - 当前请求的取消信号。
   * @returns 保存后的专家团快照。
   */
  @Remote('saveTeam')
  async saveTeam(team: TeamInput, enabled: boolean, expectedRevision: number, signal?: AbortSignal): Promise<TeamSnapshot> {
    signal?.throwIfAborted()
    const snapshot = await this.teams().save(team, enabled, expectedRevision, signal)
    signal?.throwIfAborted()
    return snapshot
  }

  /**
   * 更新专家团选择。
   * @param id - 个人专家团标识。
   * @param enabled - 保存后的启用选择。
   * @param expectedRevision - 调用方读取的官方配置修订号。
   * @param signal - 当前请求的取消信号。
   * @returns 修改后的专家团快照。
   */
  @Remote('setTeamEnabled')
  async setTeamEnabled(id: string, enabled: boolean, expectedRevision: number, signal?: AbortSignal): Promise<TeamSnapshot> {
    signal?.throwIfAborted()
    const snapshot = await this.teams().setEnabled(id, enabled, expectedRevision, signal)
    signal?.throwIfAborted()
    return snapshot
  }

  /**
   * 删除个人专家团。
   * @param id - 个人专家团标识。
   * @param expectedRevision - 调用方读取的官方配置修订号。
   * @param signal - 当前请求的取消信号。
   * @returns 删除后的专家团快照。
   */
  @Remote('deleteTeam')
  async deleteTeam(id: string, expectedRevision: number, signal?: AbortSignal): Promise<TeamSnapshot> {
    signal?.throwIfAborted()
    const snapshot = await this.teams().remove(id, expectedRevision, signal)
    signal?.throwIfAborted()
    return snapshot
  }

  private library(): AgencyExpertLibrary {
    const library = this.ctx.get(AGENCY_LIBRARY_SERVICE) as AgencyExpertLibrary | undefined
    if (library === undefined) throw new ExpertError(formatHost(readHostLocale(this.ctx), 'error.personaSourceUnavailable'), 'EXPERT_UNAVAILABLE')
    return library
  }

  /**
   * 返回动态名册，不预加载任何专家提示词正文。
   * @param refreshCompany - 是否同步检查团队目录。
   * @param signal - 当前读取的原生 Remote 取消信号；不取消共享的公司同步。
   * @returns 当前个人和团队专家目录。
   */
  @Remote('getCatalog')
  async getCatalog(refreshCompany: boolean, signal: AbortSignal): Promise<CatalogSnapshot> {
    signal.throwIfAborted()
    if (refreshCompany) await (this.ctx.get('companyContent') as CompanyContentSource | undefined)?.refresh(signal)
    signal.throwIfAborted()
    const catalog = await this.library().catalog(signal)
    signal.throwIfAborted()
    return catalog
  }

  /**
   * 读取可编辑的个人专家。
   * @param slug - 稳定专家标识。
   * @param signal - 当前读取的原生 Remote 取消信号。
   * @returns 可编辑的个人专家正文和元数据。
   */
  @Remote('getCustomExpert')
  async getCustomExpert(slug: string, signal: AbortSignal): Promise<CustomExpertInput> {
    signal.throwIfAborted()
    const expert = await this.library().getCustom(slug)
    signal.throwIfAborted()
    return expert
  }

  /**
   * 新建或更新自定义专家，同时提交启用状态；过期修订号拒绝写入。
   * @param expert - 待保存的个人专家。
   * @param enabled - 保存后的启用选择。
   * @param expectedRevision - 调用方读取的官方配置修订号。
   * @param signal - 当前请求的取消信号。
   * @returns 成功提交后的最新目录。
   */
  @Remote('saveCustomExpert')
  async saveCustomExpert(
    expert: CustomExpertInput, enabled: boolean, expectedRevision: number, signal?: AbortSignal,
  ): Promise<CatalogSnapshot> {
    signal?.throwIfAborted()
    const catalog = await this.library().saveCustom(expert, enabled, expectedRevision, signal)
    signal?.throwIfAborted()
    return catalog
  }

  /**
   * 删除个人专家，保留并发写入检查。
   * @param slug - 稳定专家标识。
   * @param expectedRevision - 调用方读取的官方配置修订号。
   * @param signal - 当前请求的取消信号。
   * @returns 删除完成后的最新目录。
   */
  @Remote('deleteCustomExpert')
  async deleteCustomExpert(slug: string, expectedRevision: number, signal?: AbortSignal): Promise<CatalogSnapshot> {
    signal?.throwIfAborted()
    const catalog = await this.library().deleteCustom(slug, expectedRevision, signal)
    signal?.throwIfAborted()
    return catalog
  }

  /**
   * 整体替换启用的专家 slug 列表。
   * @param enabled - 保存后的启用选择。
   * @param expectedRevision - 调用方读取的官方配置修订号。
   * @param signal - 当前请求的取消信号。
   * @returns 已提交的启用选择及修订号。
   */
  @Remote('setEnabled')
  async setEnabled(enabled: string[], expectedRevision: number, signal?: AbortSignal): Promise<{ enabled: string[]; revision: number }> {
    signal?.throwIfAborted()
    const result = await this.library().setEnabled(enabled, expectedRevision, signal)
    signal?.throwIfAborted()
    return result
  }

  /**
   * 按需读取一位专家的说明、示例问题和所需连接器，不随名册预加载。
   * @param slug - 稳定专家标识。
   * @param division - 专家所属分类。
   * @param signal - 当前读取的原生 Remote 取消信号。
   * @returns 展示给员工的专家说明；不含只给模型的资源目录。
   */
  @Remote('getDetails')
  async getDetails(slug: string, division: string, signal: AbortSignal): Promise<ExpertDetails> {
    signal.throwIfAborted()
    const persona = await personaSource(this.ctx).getPersona(slug, division, readHostLocale(this.ctx), undefined, signal)
    signal.throwIfAborted()
    return { instructions: persona.instructions, examples: [...persona.examples],
      connectors: connectorRequirements(this.ctx, persona.connectors).map(connector => ({ ...connector })) }
  }
}
