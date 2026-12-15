/** Expert data owned by one mounted Client plugin. */
import { ExpertCatalog } from './catalog.ts'
import { ExpertTeams } from './team-cache.ts'
import type { AgencyCatalogRemote, AgencyTeamsRemote } from './remote.ts'
import type { TeamSnapshot } from '../team-contract.ts'

/** Narrow snapshot and mutation faces shared by expert UI entries. */
export interface ExpertClientState {
  readonly catalog: ExpertCatalog
  readonly teams: ExpertTeams
}

/** Refresh in the background without reporting cancellation as a failed request.
 * @param source Snapshot owner for the current connection.
 */
export function preload(source: ExpertCatalog | ExpertTeams): void {
  const { signal } = source
  void source.refresh().catch((error: unknown) => {
    if (!signal.aborted) console.warn(source instanceof ExpertCatalog
      ? '[agency-agents] 名册刷新失败：' : '[agency-agents] 专家团预加载失败：', error)
  })
}

/** Publish enabled experts from the team revision accepted by the live cache. */
export async function acceptTeamMutation(cache: ExpertClientState, value: TeamSnapshot, started: TeamSnapshot | null, signal: AbortSignal) {
  signal.throwIfAborted()
  const next = await cache.teams.acceptMutation(value, started)
  signal.throwIfAborted()
  cache.catalog.adoptRevision(next.revision, next.enabledExperts)
}

/** Create isolated expert and team data for one plugin instance.
 * @param remote Native expert Remote namespace.
 * @returns Independent catalog and team snapshots.
 */
export function createExpertClientState(remote: Pick<AgencyCatalogRemote, 'getCatalog'> & Pick<AgencyTeamsRemote, 'getTeams'>): ExpertClientState {
  return {
    catalog: new ExpertCatalog(remote),
    teams: new ExpertTeams(remote),
  }
}
