/** Team snapshots owned by one plugin instance, with committed-write ordering. */
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import type { TeamSnapshot } from '../team-contract.ts'
import type { AgencyTeamsRemote } from './remote.ts'
import { SnapshotLifecycle } from './snapshot-lifecycle.ts'

function sameSnapshot(current: TeamSnapshot, next: TeamSnapshot): boolean {
  return current.revision === next.revision
    && deepEqualJson(current.teams, next.teams)
    && deepEqualJson(current.enabledTeams, next.enabledTeams)
    && deepEqualJson(current.enabledExperts, next.enabledExperts)
}

/** Share team queries and notifications without retaining state across plugin instances. */
export class ExpertTeams extends SnapshotLifecycle<TeamSnapshot | null, TeamSnapshot> {
  constructor(private readonly remote: Pick<AgencyTeamsRemote, 'getTeams'>) { super(null) }
  reset(): void { this.resetTo(null) }
  dispose(): void { this.disposeTo(null) }

  refresh(): Promise<TeamSnapshot> {
    return this.read(signal => this.remote.getTeams(signal))
  }

  protected project(value: TeamSnapshot, current: TeamSnapshot | null): TeamSnapshot {
    return current && sameSnapshot(current, value) ? current : value
  }
}
