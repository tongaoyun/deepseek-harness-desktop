import { readdir } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { COMPANY_TEAM_MAX_BYTES, publishedTeamDocument } from '@deepseek-harness/product/company-team'
import { hasFileCode, readContentFile } from '@deepseek-harness/product/content-files'
import type { ExpertTeam } from './team-contract.ts'
import type { ExpertSummary } from './expert-contract.ts'
import { readPackageCatalog, readPackagePersona, type ExpertPersona } from './package-catalog.ts'
import { ExpertError } from './expert-error.ts'

/** Team documents and members are read from the same immutable, main-verified release. */
export async function readCompanyTeams(expertsRoot: string, directory?: ReadonlyMap<string, ExpertSummary>): Promise<{
  teams: ExpertTeam[]
  experts: Map<string, ExpertSummary>
  /** Fixed member versions, by the same team-scoped identifier. */
  personas: Map<string, ExpertPersona>
}> {
  const root = join(expertsRoot, '..', 'teams')
  let names: string[]
  try { names = await readdir(root) }
  catch (error) { if (hasFileCode(error, 'ENOENT')) return { teams: [], experts: new Map(), personas: new Map() }; throw error }
  const teams: ExpertTeam[] = [], experts = new Map<string, ExpertSummary>(), personas = new Map<string, ExpertPersona>()
  const catalog = directory ?? await readPackageCatalog(expertsRoot)
  for (const name of names.sort()) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*\.json$/u.test(name)) throw new ExpertError('专家团文件名无效', 'EXPERT_INVALID_CONTENT')
    const key = name.slice(0, -5)
    const bytes = await readContentFile(join(root, name), COMPANY_TEAM_MAX_BYTES)
    const value = publishedTeamDocument(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
    const slug = (member: string) => `team-member-${createHash('sha256').update(JSON.stringify([key, member])).digest('hex')}`
    teams.push({ ...value.team, id: `team-shared-${key}`, company: true,
      members: value.team.members.map(member => ({ ...member, expertSlug: slug(member.expertSlug) })) })
    for (const member of value.team.members) {
      const packageRoot = join(expertsRoot, '..', 'expert-versions', member.expertSlug, member.expertSha256)
      const expert = catalog.get(member.expertSlug)
      if (!expert) throw new ExpertError('专家团成员需要重新选择', 'EXPERT_INVALID_INPUT')
      experts.set(slug(member.expertSlug), {
        ...expert, slug: slug(member.expertSlug), packageSlug: member.expertSlug, company: true, teamMember: true,
        packageVersion: member.expertVersion, packageSha256: member.expertSha256 })
      personas.set(slug(member.expertSlug), await readPackagePersona(packageRoot))
    }
  }
  return { teams, experts, personas }
}
