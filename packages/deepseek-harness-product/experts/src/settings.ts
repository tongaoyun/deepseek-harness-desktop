import { z } from 'zod'
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'
import { teamSchema } from './team-contract.ts'
import { validateAgencySettings, type AgencySettings } from './expert-library.ts'

/** Employee namespaces stored in the live personalLibraries field. */
export const personalLibrariesSchema = z.record(z.string(), z.unknown())

/** Stable official Settings namespace for personal expert content. */
export function expertSettingsNamespace(value: string): SettingsNamespace {
  return value as SettingsNamespace
}

function stringList(value: unknown): string[] {
  return z.array(z.string()).default([]).parse(value)
}

function objectList(value: unknown): unknown[] {
  return z.array(z.unknown()).default([]).parse(value)
}

/** Validate one employee's settings from the current DSH configuration snapshot. */
export function readAgencySettings(config: object, locale: 'zh' | 'en' = 'zh'): AgencySettings {
  const record = config as {
    enabled?: unknown
    customExperts?: unknown
    customTeams?: unknown
    enabledTeams?: unknown
  }
  const value: AgencySettings = {
    enabled: stringList(record.enabled),
    customExperts: objectList(record.customExperts) as AgencySettings['customExperts'],
    customTeams: objectList(record.customTeams).map((item) => {
      const document = z.object({ schemaVersion: z.literal(1), id: z.string(),
        team: z.record(z.string(), z.unknown()) }).strict().parse(item)
      return teamSchema.parse({ ...document.team, id: document.id })
    }),
    enabledTeams: stringList(record.enabledTeams),
  }
  validateAgencySettings(value, locale)
  return structuredClone(value)
}

/** Persist personal teams as the same versioned document used for company teams.
 * @param value - Validated team projections.
 * @returns Versioned team documents.
 */
export function personalTeamDocuments(value: unknown): unknown[] {
  return z.array(teamSchema).parse(value).map(({ id, ...team }) => ({ schemaVersion: 1, id, team }))
}
