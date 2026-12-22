/** Manifest encoding shared by the expert editor and immutable package storage. */
import { bytesToBase64, randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { agentSpecManifest } from '@deepseek-harness/product/agent-spec'
import type { CustomExpertInput } from './expert-contract.ts'
import { z } from 'zod'
import { ExpertError } from './expert-error.ts'

/** Generate an identifier for a new personal expert. */
export function newExpertSlug(): string { return `custom-${randomUUID()}` }

/** Retain imported metadata verbatim until its display summary changes.
 * @param slug - Package identifier used when creating a manifest.
 * @param description - Editable display summary, limited to 160 characters.
 * @param source - Original manifest; omitted for a newly created package.
 * @returns Original JSON when the summary is unchanged, otherwise JSON with the edited description.
 */
function expertPackageManifest(slug: string, description: string, source?: string): string {
  if (source === undefined) return JSON.stringify({ worker: { suggested_name: slug }, description }, null, 2)
  const document = z.record(z.string(), z.unknown()).parse(JSON.parse(source))
  if (typeof document.description === 'string' && expertDescriptionSummary(document.description) === description.trim()) return source
  return JSON.stringify({ ...document, description }, null, 2)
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
  const manifest = expertPackageManifest(expectedSlug ?? input.slug ?? newExpertSlug(), input.description, input.manifest)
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
