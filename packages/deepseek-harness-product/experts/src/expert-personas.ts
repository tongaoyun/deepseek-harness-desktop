/** Give each summoned expert its verified instructions on top of the parent's native composition. */
import { createHash, randomUUID } from 'node:crypto'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { SessionId } from '@deepseek-ai/dsh-session'
import { PERSONA_PREFIX_SECTION } from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'
import { contentDirectory, hasFileCode } from '@deepseek-harness/product/content-files'

/** Experts work alone; only the parent Session reads or summons the roster. */
const ROSTER_TOOLS = ['summon_expert', 'summon_experts', 'list_experts', 'list_expert_teams',
  'get_expert_team', 'summon_expert_team', 'create_custom_expert', 'create_expert_team', 'list_creation_experts']

/** Start one native child whose reserved id carries expert instructions. */
export type StartExpert = <T>(persona: string, start: (childId: SessionId) => Promise<T>) => Promise<T>

/**
 * Attach expert instructions when a reserved child is created or resumed.
 * @param ctx Expert plugin lifecycle.
 * @param root Employee-owned directory that keeps instructions for resumed children, when signed in.
 * @returns Runs a native start with a reserved child id and discards the instructions if it fails.
 */
export function bindExpertPersonas(ctx: Context, root: string | undefined): StartExpert {
  const personas = new Map<string, string>()
  const attached = new Map<Agent, () => void>()
  const fileOf = (directory: string, id: string): string =>
    join(directory, `${createHash('sha256').update(id).digest('hex')}.md`)
  const personaOf = async (id: string): Promise<string | undefined> => {
    const known = personas.get(id)
    if (known !== undefined || root === undefined) return known
    try { return await readFile(fileOf(root, id), 'utf8') }
    catch (error) { if (hasFileCode(error, 'ENOENT')) return undefined; throw error }
  }
  const attach = async (agent: Agent): Promise<void> => {
    if (agent.session.header.origin !== 'subagent' || attached.has(agent)) return
    const persona = await personaOf(agent.id)
    if (persona === undefined || attached.has(agent)) return
    const { systemPrompt, tools } = agent.ctx
    const section = systemPrompt.section({
      name: PERSONA_PREFIX_SECTION, order: systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
      text: persona, interpolate: false,
    })
    const mask = tools.restrict({ deny: ROSTER_TOOLS })
    attached.set(agent, () => { mask(); section() })
  }
  ctx.on('agent/created', async ({ agent }) => {
    await attach(agent)
    return undefined
  }, { global: true })
  ctx.on('agent/disposed', ({ agent }) => {
    attached.delete(agent)
    if (root !== undefined) personas.delete(agent.id)
  }, { global: true })
  ctx.effect(() => () => {
    for (const detach of attached.values()) detach()
    attached.clear()
  }, 'expert personas')
  for (const agent of ctx.get('agents')?.list() ?? []) {
    void attach(agent).catch((error: unknown) => { ctx.logger.error(error) })
  }
  // Saving one at a time starts concurrently summoned team members in roster order.
  let saved: Promise<void> = Promise.resolve()
  return async (persona, start) => {
    const childId = SessionId(randomUUID())
    if (root !== undefined) {
      const saving = saved.then(async () => {
        await contentDirectory(root, true)
        await writeFileAtomic(fileOf(root, childId), persona, { mode: 0o600 })
      })
      // A failed save rejects its own caller below; later members still start.
      saved = saving.catch(() => undefined)
      await saving
    }
    personas.set(childId, persona)
    try { return await start(childId) }
    catch (error) {
      personas.delete(childId)
      if (root !== undefined) await rm(fileOf(root, childId), { force: true })
      throw error
    }
  }
}
