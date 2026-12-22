/* oxlint-disable -- Imported community source keeps its upstream style. */
import { localizedExpertName, localizedExpertDescription } from '../names.ts'
import React from 'react'
import type { ExpertView } from './catalog.ts'
import type { AgencyKey } from './locales.ts'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useLibraryRemovalFocus } from './library-ui.tsx'

interface DiscoveryProps {
  readonly experts: readonly ExpertView[]
  readonly enabled: ReadonlySet<string>
  readonly locale: 'zh' | 'en'
  readonly t: (key: AgencyKey) => string
  readonly query: string
  readonly busy: boolean
  readonly ready: boolean
  readonly hasMore: boolean
  readonly onQuery: (query: string) => void
  readonly onPick: (slug: string) => void
  readonly avatarSrc: (expert: ExpertView) => string
}

function discoveryEmptyMessage(props: DiscoveryProps): string {
  if (props.busy) return props.t('discovery.working')
  if (!props.ready) return ''
  return props.t(props.query.trim() !== '' ? 'discovery.noResults' : 'discovery.empty')
}

/** 按分区排列专家并保留条目身份；聚焦条目消失时将焦点交还搜索。 */
export function ExpertDiscovery(props: DiscoveryProps): React.ReactElement {
  const search = React.useRef<HTMLInputElement>(null)
  const [focused, setFocused] = React.useState<string | null>(null)
  const choiceFocus = useLibraryRemovalFocus(() => search.current)
  const groups = new Map<string, ExpertView[]>()
  for (const expert of props.experts) {
    const group = groups.get(expert.division) ?? []
    group.push(expert)
    groups.set(expert.division, group)
  }
  const emptyMessage = discoveryEmptyMessage(props)
  return React.createElement(React.Fragment, null,
    React.createElement('div', { className: 'aag-discovery-tools' },
      React.createElement(Input, { ...{ 'data-modal-autofocus': true }, ref: search, type: 'search', className: 'aag-discovery-search', value: props.query,
        'aria-label': props.t('discovery.search'), placeholder: props.t('discovery.search'),
        onFocus: () => setFocused(null),
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => props.onQuery(event.target.value) })),
    React.createElement('div', { className: 'aag-discovery-results', 'aria-busy': props.busy },
      props.experts.length === 0 && React.createElement('p', { className: 'aag-menu-empty',
        role: emptyMessage === '' ? undefined : 'status', 'aria-hidden': emptyMessage === '' || undefined }, emptyMessage),
      props.hasMore ? React.createElement('p', { className: 'aag-menu-empty' }, props.t('discovery.refine')) : null,
      [...groups.entries()].flatMap(([division, experts]) => [
        React.createElement('div', { key: `division:${division}`, className: 'aag-menu-title' }, props.locale === 'en' ? experts[0].divisionEn : experts[0].divisionZh),
        ...experts.map(expert => {
          const name = localizedExpertName(expert, props.locale)
          const enableAction = props.enabled.has(expert.slug) ? '' : props.t('discovery.enableSelect')
          const action = expert.conflict ? props.t('discovery.conflict') : enableAction
          return React.createElement('button', {
            key: `expert:${expert.slug}`, ref: expert.slug === focused ? choiceFocus : undefined,
            onFocus: () => setFocused(expert.slug), type: 'button', className: 'aag-menu-item aag-discovery-row',
            'aria-label': action === '' ? name : `${name} · ${action}`,
            title: localizedExpertDescription(expert, props.locale),
            disabled: expert.conflict === true, 'aria-disabled': props.busy || expert.conflict === true,
            onClick: () => { if (!props.busy && !expert.conflict) props.onPick(expert.slug) },
          }, React.createElement('img', {
            className: 'aag-discovery-avatar', src: props.avatarSrc(expert), alt: '', width: 22, height: 22, loading: 'lazy', decoding: 'async',
          }),
          React.createElement('span', { className: 'aag-discovery-name' }, name),
          action === '' ? null : React.createElement('span', { className: 'aag-discovery-action' }, action))
        })])))
}

export const DISCOVERY_CSS = `
.aag-menu.aag-discovery{width:340px;max-width:calc(100vw - 24px);max-height:min(360px,calc(100dvh - 12px - max(12px,var(--dsh-frame-overlay-top,12px))));overflow:hidden;padding:6px;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;line-height:1.5}
.aag-discovery-tools{box-sizing:border-box;padding:8px 2px 6px;flex:none}
.aag-discovery-search{box-sizing:border-box;width:100%}
.aag-discovery button.aag-discovery-row{display:flex;align-items:center;width:100%;gap:10px;padding:8px 10px;border:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:inherit;text-align:left;cursor:pointer;transition:background 100ms ease}
.aag-discovery button.aag-discovery-row:hover:not(:disabled),.aag-discovery button.aag-discovery-row:focus-visible{background:var(--dsw-alias-interactive-bg-hover);outline:none}
.aag-discovery button:disabled{opacity:.55;cursor:default}
.aag-discovery button[aria-disabled=true]:not(:disabled){cursor:progress}
.aag-discovery-results{overflow-y:auto;min-height:0;overscroll-behavior:contain;padding-top:2px}
.aag-discovery-results>.aag-menu-empty{min-height:1lh}
.aag-discovery-avatar{flex:none;width:24px;height:24px;border-radius:50%;corner-shape:round;object-fit:cover;object-position:center 20%}
.aag-discovery-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.aag-discovery-action{flex:none;color:var(--dsw-alias-label-secondary);font-size:11px;padding:2px 6px;border-radius:var(--dsw-radius-xs,4px);background:var(--dsw-alias-bg-layer-2)}
.aag-discovery-feedback{display:flex;align-items:center;gap:8px;flex:none;min-height:48px;padding:4px 2px;box-sizing:border-box}
.aag-discovery-feedback>.aag-editor-feedback{flex:1;height:60px}
.aag-discovery-feedback>.aag-editor-feedback>.aag-error{box-sizing:border-box;padding:0 4px}
`
