import { agentSpecSlugSchema } from '@deepseek-harness/product/agent-spec'
import { createTypertRemoteInfo } from '@deepseek-ai/dsh-typert-protocol/remote-info'
import type { TypertRemoteCodecSpec, TypertRemoteMethodSpec } from '@deepseek-ai/dsh-typert-protocol'
import { fitsEncodedContentLimits } from '@deepseek-harness/product/content-paths'
import { z } from 'zod'
import { TYPERT_REMOTE as generated } from './generated/typert.remote-client.js'
import { teamInputSchema, teamSnapshotSchema } from './team-contract.ts'
import { catalogSnapshotSchema, customExpertInputSchema, expertEditSchema } from './expert-contract.ts'
import { ExpertError } from './expert-error.ts'

const enabledArraySchema = z.array(z.string())
const revisionSchema = z.number().int().min(0)
const enabledStateSchema = z.object({ enabled: enabledArraySchema, revision: revisionSchema })
const teamIdSchema = z.string().min(1).max(128)

type Methods = typeof generated.methods
type ValidationRule = { parameters: Readonly<Partial<Record<string, z.ZodType>>>; result: z.ZodType }
type ValidationRules = {
  [Endpoint in keyof Methods]: {
    parameters: { [Name in keyof Parameters<Methods[Endpoint]['invoke']>[1]]: z.ZodType }
    result: z.ZodType
  }
}

// Product semantics complement compiler-owned wire facts: TS cannot describe bounds,
// UUIDs, defaults, transformations or exact-object checks. Missing/new parameters fail closed.
const validationRules = {
  'agencyAgents/importExpert': { parameters: { source: z.union([agentSpecSlugSchema, z.record(z.string(), z.string()).refine(fitsEncodedContentLimits)]) }, result: customExpertInputSchema },
  'agencyAgents/exportExpert': { parameters: { slug: agentSpecSlugSchema }, result: z.object({ resourceKey: z.string(), files: z.record(z.string(), z.string()), catalog: z.record(z.string(), z.string()) }).strict() },
  'agencyAgents/getTeams': { parameters: {}, result: teamSnapshotSchema },
  'agencyAgents/saveTeam': { parameters: { team: teamInputSchema, enabled: z.boolean(), expectedRevision: revisionSchema }, result: teamSnapshotSchema },
  'agencyAgents/setTeamEnabled': { parameters: { id: teamIdSchema, enabled: z.boolean(), expectedRevision: revisionSchema }, result: teamSnapshotSchema },
  'agencyAgents/deleteTeam': { parameters: { id: teamIdSchema, expectedRevision: revisionSchema }, result: teamSnapshotSchema },
  'agencyAgents/exportTeam': { parameters: { id: teamIdSchema, expectedRevision: revisionSchema }, result: z.object({ resourceKey: z.string(), files: z.record(z.string(), z.string()) }).strict() },
  'agencyAgents/getCatalog': { parameters: { refreshCompany: z.boolean() }, result: catalogSnapshotSchema },
  'agencyAgents/saveCustomExpert': { parameters: { expert: customExpertInputSchema, enabled: z.boolean(), expectedRevision: revisionSchema }, result: catalogSnapshotSchema },
  'agencyAgents/deleteCustomExpert': { parameters: { slug: agentSpecSlugSchema, expectedRevision: revisionSchema }, result: catalogSnapshotSchema },
  'agencyAgents/getCustomExpert': { parameters: { slug: agentSpecSlugSchema }, result: expertEditSchema },
  'agencyAgents/setEnabled': { parameters: { enabled: enabledArraySchema, expectedRevision: revisionSchema }, result: enabledStateSchema },
  'agencyAgents/getPrompt': { parameters: { slug: z.string().min(1).max(128), division: z.string().min(1).max(64) }, result: z.object({ prompt: z.string() }) },
} satisfies ValidationRules

function semanticCodec(original: Pick<TypertRemoteCodecSpec, 'typeSymbol' | 'description'>, schema: z.ZodType): TypertRemoteCodecSpec {
  return {
    mode: 'strict', typeSymbol: original.typeSymbol, description: original.description,
    create: () => schema,
    // Inferred JSON Schema would omit product refinements and incorrectly advertise weaker inputs.
    jsonSchemaError: 'Product semantic validation has no lossless JSON Schema projection',
  }
}

const rules: Readonly<Record<string, ValidationRule | undefined>> = validationRules
const methods = Object.fromEntries(Object.entries(generated.methods).map(([endpoint, descriptor]) => {
  const rule = rules[endpoint]
  if (!rule || Object.keys(rule.parameters).length !== descriptor.parameters.length) throw new ExpertError(`Missing expert Remote validation: ${endpoint}`, 'EXPERT_INVALID_CONTENT')
  const parameters = descriptor.parameters.map((parameter) => {
    const schema = rule.parameters[parameter.name]
    if (parameter.source !== 'json' || parameter.codec.mode !== 'strict' || !schema) throw new ExpertError(`Unsupported expert Remote parameter: ${endpoint}/${parameter.name}`, 'EXPERT_INVALID_CONTENT')
    const codec = semanticCodec(parameter.codec, schema)
    return { ...parameter, codec, strictCodec: codec }
  })
  return [endpoint, { ...descriptor, parameters, result: semanticCodec(descriptor.result, rule.result) } satisfies TypertRemoteMethodSpec]
}))

/** Native Remote methods with the product's existing strict semantic parsers. */
// Method facts and argument order are copied exclusively from the generated index;
// the assertion retains its endpoint-specific type correlation after Object.entries.
export const TYPERT_REMOTE = createTypertRemoteInfo({ package: generated.package, methods }, z) as typeof generated
/** Shared Host/Client descriptors backed by the same native method instances. */
export const AGENCY_AGENTS_DESCRIPTORS = TYPERT_REMOTE.descriptors
