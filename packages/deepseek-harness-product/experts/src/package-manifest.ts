/** Manifest encoding shared by the expert editor and immutable package storage. */
import { bytesToBase64, randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { agentSpecManifest } from '@deepseek-harness/product/agent-spec'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { expertExamplesSchema, type CustomExpertInput } from './expert-contract.ts'
import { z } from 'zod'
import { ExpertError } from './expert-error.ts'

/** Generate an identifier for a new personal expert. */
export function newExpertSlug(): string { return `custom-${randomUUID()}` }

/** Write the edited fields into the package manifest, keeping its connectors and any other upstream fields.
 * @param slug - Package identifier used when creating a manifest.
 * @param input - Edited fields and the original manifest, when there is one.
 * @returns Original JSON when nothing changed, otherwise JSON with the edited fields.
 */
function expertPackageManifest(slug: string, input: CustomExpertInput): string {
  const source = input.manifest === undefined ? undefined : z.record(z.string(), z.unknown()).parse(JSON.parse(input.manifest))
  const { examples: _examples, ...kept } = source ?? { worker: { suggested_name: slug } }
  const name = input.name.trim(), examples = expertExamplesSchema.parse(input.examples)
  // The editor shows a shortened description; an untouched one keeps its full text.
  const description = typeof source?.description === 'string' && expertDescriptionSummary(source.description) === input.description.trim()
    ? source.description : input.description
  const document = { ...kept, ...(name === '' ? {} : { name }), description, category: input.division, avatar: input.avatar ?? 0,
    ...(examples.length === 0 ? {} : { examples }) }
  return input.manifest !== undefined && deepEqualJson(document, source) ? input.manifest : JSON.stringify(document, null, 2)
}

/** Project an AgentSpec description into the editable display summary.
 * @param description - Full manifest description.
 * @returns Trimmed summary accepted by the expert editor.
 */
export function expertDescriptionSummary(description: string): string {
  return description.trim().slice(0, 160).trim()
}

/** Assemble the same portable AgentSpec files for editor export and immutable storage. */
export function assembleExpertPackage(input: CustomExpertInput, expectedSlug?: string): Record<string, string> {
  const manifest = expertPackageManifest(expectedSlug ?? input.slug ?? newExpertSlug(), input)
  const slug = agentSpecManifest(manifest).worker.suggested_name
  if (expectedSlug !== undefined && slug !== expectedSlug) throw new ExpertError('AgentSpec 标识与专家不一致', 'EXPERT_INVALID_CONTENT')
  const root = `experts/${slug}/`
  const encode = (text: string) => bytesToBase64(new TextEncoder().encode(text))
  const files: Record<string, string> = { [root + 'manifest.json']: encode(manifest), [root + 'config/SOUL.md']: encode(input.prompt) }
  if (input.agents !== undefined) files[root + 'config/AGENTS.md'] = encode(input.agents)
  for (const [path, value] of Object.entries(input.resources ?? {})) {
    if (Object.hasOwn(files, root + path) || path === 'config/AGENTS.md') {
      throw new ExpertError('附件路径与专家说明冲突', 'EXPERT_INVALID_CONTENT')
    }
    files[root + path] = value
  }
  return files
}
