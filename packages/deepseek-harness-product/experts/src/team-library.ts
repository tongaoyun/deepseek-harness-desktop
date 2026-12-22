/* oxlint-disable -- Imported community source keeps its upstream style. */
import { teamText, type TeamLocale } from './team-i18n.ts'
import { randomUUID } from 'node:crypto'
import { expertConflict, type CatalogSnapshot } from './expert-contract.ts'
import { mutateExpertSettings, projectExpertCatalog, type ExpertSettingsStore } from './expert-library.ts'
import {
  TEAM_CUSTOM_ID,
  findTeamMember,
  teamInputSchema,
  teamSchema,
  teamHasPinnedMembers,
  type TeamInput,
  type TeamSnapshot,
  type ExpertTeam,
} from './team-contract.ts'
import { ExpertError } from './expert-error.ts'
export const AGENCY_TEAM_SERVICE = 'agencyAgentsTeams'
/** Compose personal teams with experts and company teams from one prepared release.
 * @param source - Expert catalog and company teams resolved from the same immutable directory.
 * @param store - Revision-checked personal Settings storage.
 * @param locale - Current language for user-facing failures.
 * @returns Team reads and mutations using a coherent source snapshot.
 */
export function createTeamLibrary(
  source: (sessionId?: string, signal?: AbortSignal) => Promise<{ all: CatalogSnapshot; shared: ExpertTeam[] }>,
  store: ExpertSettingsStore,
  locale: () => TeamLocale = () => 'zh',
) {
  const tx = (key: string) => teamText(locale(), key)
  const read = (state = store.read()) => ({
    custom: (state.customTeams ?? []).map((team) =>
      teamSchema.parse(team),
    ),
    enabled: [...(state.enabledTeams ?? [])],
  })
  const check = (revision: number) => {
    if (!Number.isSafeInteger(revision) || revision !== store.revision())
      throw expertConflict(tx('配置已更新，请读取最新内容后重试。'))
  }
  const teams = (): ExpertTeam[] => read().custom
  const requireMembers = (team: Pick<ExpertTeam, 'members' | 'company'>, snapshot: CatalogSnapshot) => {
    if (team.members.some(member => !findTeamMember(team, snapshot.experts, member.expertSlug)))
      throw new ExpertError(tx('团队成员已删除或名称冲突，请替换后重试。'), 'EXPERT_CONFLICT')
  }
  const enableMembers = (team: Pick<ExpertTeam, 'members'>) => ({
    op: 'set' as const,
    path: ['enabled'],
    value: [...new Set([...store.read().enabled, ...team.members.map(member => member.expertSlug)])],
  })
  const prepare = async (sessionId?: string, signal?: AbortSignal) => {
    signal?.throwIfAborted()
    const { all, shared } = await source(sessionId, signal)
    signal?.throwIfAborted()
    check(all.revision)
    return { all, shared }
  }
  const project = (all: CatalogSnapshot, shared: readonly ExpertTeam[]): TeamSnapshot => {
    const state = store.read()
    const current = projectExpertCatalog(all.experts.filter(expert => !expert.custom), state, store.revision())
    const personal = read(state)
    return { teams: [...shared, ...personal.custom], enabledTeams: personal.enabled,
      enabledExperts: current.enabled, revision: current.revision }
  }
  const library = {
    async snapshot(sessionId?: string, signal?: AbortSignal): Promise<TeamSnapshot> {
      const { all, shared } = await prepare(sessionId, signal)
      return project(all, shared)
    },
    async save(
      input: TeamInput,
      enabled: boolean,
      revision: number,
      signal?: AbortSignal,
    ): Promise<TeamSnapshot> {
      signal?.throwIfAborted()
      const parsed = teamInputSchema.safeParse(input)
      if (!parsed.success || typeof enabled !== 'boolean')
        throw new ExpertError(tx('请检查团队名称、成员分工、任务示例和主理人提示词。'), 'EXPERT_INVALID_INPUT')
      const value = parsed.data
      const { all, shared } = await prepare(undefined, signal)
      check(revision)
      if (value.id && !TEAM_CUSTOM_ID.test(value.id))
        throw new ExpertError(tx('专家团标识无效，请重新创建。'), 'EXPERT_INVALID_INPUT')
      const state = read()
      if (value.id && !state.custom.some((team) => team.id === value.id))
        throw new ExpertError(tx('专家团已删除，请作为新团队保存。'), 'EXPERT_NOT_FOUND')
      if (!value.id && state.custom.length >= 100)
        throw new ExpertError(tx('自定义专家团最多保存 100 个。'), 'EXPERT_LIMIT_REACHED')
      if (
        teams().some(
          (team) =>
            team.id !== value.id &&
            team.name.trim().toLowerCase() === value.name.trim().toLowerCase(),
        )
      )
        throw new ExpertError(tx('团队名称已被使用。'), 'EXPERT_CONFLICT')
      requireMembers(value, all)
      const team = {
        ...value,
        members: value.members.map(member => {
          const expert = all.experts.find(expert => expert.slug === member.expertSlug && !expert.conflict)
          if (!expert?.packageVersion || !expert.packageSha256) throw new ExpertError(tx('团队成员需要重新选择并保存。'), 'EXPERT_INVALID_INPUT')
          return { ...member, expertVersion: expert.packageVersion, expertSha256: expert.packageSha256 }
        }),
        id: value.id ?? `team-custom-${randomUUID()}`,
      }
      await mutateExpertSettings(store,
        [
          {
            op: 'set',
            path: ['customTeams'],
            value: [...state.custom.filter((t) => t.id !== team.id), team],
          },
          {
            op: 'set',
            path: ['enabledTeams'],
            value: [
              ...state.enabled.filter((id) => id !== team.id),
              ...(enabled ? [team.id] : []),
            ],
          },
          ...(enabled ? [enableMembers(team)] : []),
        ],
        revision,
        locale(),
      )
      return project(all, shared)
    },
    async setEnabled(
      id: string,
      enabled: boolean,
      revision: number,
      signal?: AbortSignal,
    ): Promise<TeamSnapshot> {
      signal?.throwIfAborted()
      const { all, shared } = await prepare(undefined, signal)
      const team = [...shared, ...teams()].find(team => team.id === id)
      if (!team) throw new ExpertError(tx('专家团不存在，请重新选择。'), 'EXPERT_NOT_FOUND')
      check(revision)
      if (typeof enabled !== 'boolean') throw new ExpertError(tx('启用状态无效。'), 'EXPERT_INVALID_INPUT')
      if (enabled) {
        requireMembers(team, all)
        if (!teamHasPinnedMembers(team)) throw new ExpertError(tx('团队成员需要重新选择并保存。'), 'EXPERT_INVALID_INPUT')
      }
      await mutateExpertSettings(store,
        [
          {
            op: 'set',
            path: ['enabledTeams'],
            value: [
              ...read().enabled.filter((item) => item !== id),
              ...(enabled ? [id] : []),
            ],
          },
          ...(enabled ? [enableMembers(team)] : []),
        ],
        revision,
        locale(),
      )
      return project(all, shared)
    },
    async remove(id: string, revision: number, signal?: AbortSignal): Promise<TeamSnapshot> {
      const { all, shared } = await prepare(undefined, signal)
      check(revision)
      if (!TEAM_CUSTOM_ID.test(id) || !read().custom.some((t) => t.id === id))
        throw new ExpertError(tx('只能删除已有的自定义专家团。'), 'EXPERT_READ_ONLY')
      await mutateExpertSettings(store,
        [
          {
            op: 'set',
            path: ['customTeams'],
            value: read().custom.filter((t) => t.id !== id),
          },
          {
            op: 'set',
            path: ['enabledTeams'],
            value: read().enabled.filter((t) => t !== id),
          },
        ],
        revision,
        locale(),
      )
      return project(all, shared)
    },
  }
  return library
}
export type AgencyTeamLibrary = ReturnType<typeof createTeamLibrary>
