import { canMention, createMentionDirectory } from './catalog-search.ts'
import { preload, type ExpertClientState } from './client-state.ts'
import { TEAM_REFERENCE_SOURCE, teamReference } from './team-reference.ts'
import { createInsertionBindings } from './insertion-bindings.ts'
import { agencyText } from './locales.ts'
import { teamIssue } from './team-shared.tsx'
import { type Context as CordisClientContext } from '@deepseek-ai/cordis'
import { type InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { EXPERT_DIVISION_ORDER, localizedExpertName } from '../names.ts'
import { PLUGIN_ID, buildExpertMentionLexicon, inputTriggerSourceName, inputTriggerSourceId, buildExpertReference, expertMentionFromReference } from './expert-mentions.ts'
import { ExpertError } from '../expert-error.ts'

/** Register the stable reference owner and localized menu sources for this plugin. */
export function registerInputSources(ctx: CordisClientContext, cache: ExpertClientState, getActive: () => 'zh' | 'en',
  captureTeam: ReturnType<typeof createInsertionBindings>['captureTeam']) {
  const t = ctx.locale.bind('agency')

  const mentions = createMentionDirectory()
  const expertDivisions = (): string[] => {
    const listed = cache.catalog.getSnapshot().experts.filter(canMention).map(expert => expert.division)
    return [...new Set([...EXPERT_DIVISION_ORDER, ...listed])]
  }
  ctx.effect(() => ctx.inputTriggers.registerSource({
    trigger: '@', name: PLUGIN_ID, showGroupTitle: false,
    candidates: () => Promise.resolve([]),
    onPick: () => undefined,
    warm: () =>{  preload(cache.catalog) },
    codec: {
      clipboardText: slug => expertMentionFromReference(slug, getActive(), cache.catalog.getSnapshot().experts),
      serialize: async (slug) => {
        const current = await cache.catalog.refresh()
        if (!current.experts.some(expert => expert.slug === slug && canMention(expert)) || !current.enabled.has(slug)) throw new ExpertError(t('custom.unavailable'), 'EXPERT_DISABLED')
        return expertMentionFromReference(slug, getActive(), current.experts)
      },
    },
  }), 'agency-agents: expert references')
  const registerInputTriggerSources = (active: 'zh' | 'en', divisions: readonly string[]): (() => void) => {
    const disposers: Array<() => void> = []
    try {
      disposers.push(ctx.inputTriggers.registerSource({
        trigger: '@', name: TEAM_REFERENCE_SOURCE, order: 99,
        candidates: async (_session, request) => {
          const query = request.query
          const cached = cache.teams.getSnapshot()
          const snapshot = cached ?? await cache.teams.refresh()
          if (cached && !query) preload(cache.teams)
          if (request.signal.aborted) return []
          const section = agencyText(active, 'team.title')
          return mentions.teamIndex(snapshot).search(query)
            .map(team => ({ name: `${team.name} · ${section}`, hint: team.id, section }))
        },
        onPick: (pick) => {
          const snapshot = cache.teams.getSnapshot()
          const team = snapshot?.teams.find(team => team.id === pick.candidate.hint)
          if (!team || !snapshot?.enabledTeams.includes(team.id)) return undefined
          const selection = captureTeam(pick.session.sessionId)
          if (!selection) return { insert: teamReference(team, active) }
          void selection.insert(team, undefined, pick.span).catch((error: unknown) => {
            selection.notify('error', error instanceof Error ? error.message : agencyText(active, 'team.operationFailed'))
          })
          return 'handled'
        },
        codec: {
          clipboardText: id => agencyText(active, 'team.mention', {
            name: cache.teams.getSnapshot()?.teams.find(team => team.id === id)?.name ?? agencyText(active, 'team.removedMention'),
          }),
          serialize: async (id) => {
            const [snapshot, catalog] = await Promise.all([cache.teams.refresh(), cache.catalog.refresh()])
            const team = snapshot.teams.find(team => team.id === id)
            if (!team || !snapshot.enabledTeams.includes(id) || teamIssue(team, catalog.experts, [...catalog.enabled])) {
              throw new ExpertError(agencyText(active, 'team.unavailable'), 'EXPERT_DISABLED')
            }
            return agencyText(active, 'team.mention', { name: team.name })
          },
        },
      }))
      for (const [i, div] of divisions.entries()) {
        const source = {
          trigger: '@',
          name: inputTriggerSourceId(div),
          order: 100 + i,
          showGroupTitle: false,
          candidates: async (_session, req) => {
            const query = req.query
            const cached = cache.catalog.getSnapshot()
            const current = query && cached.revision >= 0 ? cached : await cache.catalog.refresh().catch(() => undefined)
            if (!current || req.signal.aborted) return []
            return mentions.division(current, div).search(query)
              .map(e => ({
                name: localizedExpertName(e, getActive()),
                hint: e.slug,
                section: inputTriggerSourceName(div, getActive()),
              }))
          },
          onPick: (pick) => {
            const slug = pick.candidate.hint ?? ''
            const expert = mentions.division(cache.catalog.getSnapshot(), div).experts.find(item => item.slug === slug)
            return expert === undefined ? undefined : { insert: buildExpertReference(expert, getActive()) }
          },
          lexicon: () => {
            const current = cache.catalog.getSnapshot()
            return current.revision < 0 ? undefined
              : buildExpertMentionLexicon(mentions.division(current, div).experts, current.enabled, getActive())
          },
          subscribeLexicon: (_session, listener) => cache.catalog.subscribe(listener),
        } satisfies InputTriggerSource
        disposers.push(ctx.inputTriggers.registerSource(source))
      }
    } catch (error) {
      for (const dispose of disposers.reverse()) dispose()
      throw error
    }
    return () => {
      for (const dispose of disposers.reverse()) dispose()
    }
  }

  ctx.effect(() => {
    let active = getActive()
    let divisions = expertDivisions()
    let disposeSources = registerInputTriggerSources(active, divisions)
    const reconcile = (): void => {
      const next = getActive()
      const nextDivisions = expertDivisions()
      const sameDivisions = nextDivisions.length === divisions.length && nextDivisions.every((value, index) => value === divisions[index])
      if (next === active && sameDivisions) return

      disposeSources()
      try {
        disposeSources = registerInputTriggerSources(next, nextDivisions)
        active = next
        divisions = nextDivisions
      } catch (error) {
        disposeSources = registerInputTriggerSources(active, divisions)
        console.error('[agency-agents] @ 菜单来源更新失败，已恢复原来源：', error)
      }
    }
    const localeDispose = ctx.locale.subscribe(reconcile)
    const catalogDispose = cache.catalog.subscribe(reconcile)
    return () => {
      localeDispose()
      catalogDispose()
      disposeSources()
    }
  }, 'agency-agents: @ menu sources')
}
