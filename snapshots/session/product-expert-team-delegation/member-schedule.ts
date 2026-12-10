import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-loop'

/** Release one background member per parent wait so replay has a stable event order. */
export function apply(ctx: Context): void {
  const waits = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  const children: string[] = []
  let nextWait = 0
  ctx.on('agent/created', ({ agent }) => {
    if (agent.session.header.parentSession !== undefined) children.push(agent.id)
  })
  ctx.on('session/event', (session, event) => {
    if (!session.header.parentSession && event.type === 'tool/call' && event.data.name === 'wait_agent') {
      waits[nextWait++]?.resolve()
    }
  })
  ctx.on('agent/pre-step', async ({ agent }, next) => {
    if (agent.session.header.parentSession !== undefined) {
      const wait = waits[children.indexOf(agent.id)]
      if (!wait) throw new Error('Unexpected expert team member')
      await wait.promise
    }
    return next()
  })
  ctx.effect(() => () => { for (const wait of waits) wait.resolve() })
}
