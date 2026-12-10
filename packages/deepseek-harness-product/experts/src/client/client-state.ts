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

/** Publish enabled experts from the team revision accepted by the live cache. */
export async function acceptTeamMutation(cache: ExpertClientState, value: TeamSnapshot, started: TeamSnapshot | null, signal: AbortSignal) {
  signal.throwIfAborted()
  const next = await cache.teams.acceptMutation(value, started)
  signal.throwIfAborted()
  cache.catalog.adoptRevision(next.revision, next.enabledExperts)
}

/** Create isolated expert data for a plugin instance; partial remotes support expert-only consumers.
 * @param remote Native expert Remote namespace.
 * @returns Independent catalog and team snapshots.
 */
export function createExpertClientState(remote: AgencyCatalogRemote & Partial<AgencyTeamsRemote>): ExpertClientState {
  return {
    catalog: new ExpertCatalog(remote),
    teams: new ExpertTeams({
      getTeams: (signal) => {
        if (!remote.getTeams) return Promise.reject(new Error('Expert team Remote is unavailable'))
        return remote.getTeams(signal)
      },
    }),
  }
}
