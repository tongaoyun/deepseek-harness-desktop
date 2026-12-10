/** Literal AgentSpec instructions and roster restrictions for a native preset. */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { PERSONA_PREFIX_SECTION } from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-tools'

export const inject = ['systemPrompt', 'tools']

export const Config = z.object({ persona: z.string().required() })

/** @param ctx Preset scope. @param config Verified instructions for the selected expert version. */
export function apply(ctx: Context, config: { persona: string }): void {
  ctx.effect(() => ctx.systemPrompt.section({
    name: PERSONA_PREFIX_SECTION,
    order: ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX'),
    text: config.persona,
    interpolate: false,
  }))
  ctx.effect(() => ctx.tools.restrict({
    deny: ['summon_expert', 'summon_experts', 'list_experts', 'list_expert_teams',
      'get_expert_team', 'summon_expert_team', 'create_custom_expert', 'create_expert_team', 'list_creation_experts'],
  }))
}
