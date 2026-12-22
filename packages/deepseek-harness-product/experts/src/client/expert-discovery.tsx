/** Expert list of the composer picker. */
import { useRef, useState, type ChangeEvent } from 'react'
import clsx from 'clsx'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { localizedExpertDescription, localizedExpertName } from '../names.ts'
import type { ExpertView } from './catalog.ts'
import { expertAvatarUrl } from './expert-avatar.ts'
import { inputTriggerSourceName } from './expert-mentions.ts'
import { useLibraryRemovalFocus } from './library-ui.tsx'
import type { AgencyKey } from './locales.ts'
import { useEventHandler } from './use-event-handler.ts'
import css from './Experts.module.css'

interface DiscoveryProps {
  readonly experts: readonly ExpertView[]
  readonly enabled: ReadonlySet<string>
  readonly locale: 'zh' | 'en'
  readonly t: (key: AgencyKey) => string
  readonly query: string
  readonly busy: boolean
  readonly ready: boolean
  /** Notice above the list, such as a truncated result. */
  readonly hint: string | undefined
  readonly onQuery: (query: string) => void
  readonly onPick: (slug: string) => void
}

function emptyMessage(props: DiscoveryProps): string {
  if (props.busy) return props.t('discovery.working')
  if (!props.ready) return ''
  return props.t(props.query.trim() !== '' ? 'discovery.noResults' : 'discovery.empty')
}

/** List experts by category; focus returns to the search when a focused entry disappears.
 * @param props Experts in display order, search state and the selection command.
 * @returns Search input and the grouped list.
 */
export function ExpertDiscovery(props: DiscoveryProps) {
  const { locale, t } = props
  const search = useRef<HTMLInputElement>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const choiceFocus = useLibraryRemovalFocus(() => search.current)
  const changeQuery = useEventHandler((event: ChangeEvent<HTMLInputElement>) => { props.onQuery(event.currentTarget.value) })
  const clearFocused = useEventHandler(() => { setFocused(null) })
  const message = props.experts.length === 0 ? emptyMessage(props) : ''
  const groups = Map.groupBy(props.experts, expert => inputTriggerSourceName(expert.division, locale))
  const choice = (expert: ExpertView) => {
    const name = localizedExpertName(expert, locale)
    const enableAction = props.enabled.has(expert.slug) ? '' : t('discovery.enableSelect')
    const action = expert.conflict ? t('discovery.conflict') : enableAction
    return <button key={expert.slug} ref={expert.slug === focused ? choiceFocus : undefined} type="button"
      className={clsx(css.pickerChoice, props.busy && 'product-control-pending')}
      aria-label={action === '' ? name : `${name} · ${action}`} title={localizedExpertDescription(expert, locale)}
      disabled={expert.conflict === true} aria-disabled={props.busy || expert.conflict === true} onFocus={() => { setFocused(expert.slug) }}
      onClick={() => { if (!props.busy && !expert.conflict) props.onPick(expert.slug) }}>
      <img className={css.pickerAvatar} src={expertAvatarUrl(expert)} alt="" width={24} height={24} loading="lazy" decoding="async" />
      <span className={css.pickerName}>{name}</span>
      {action !== '' && <span className={css.pickerHint}>{action}</span>}
    </button>
  }
  return <>
    <Input ref={search} data-modal-autofocus type="search" className={css.pickerSearch} aria-label={t('discovery.search')} placeholder={t('discovery.search')}
      value={props.query} onChange={changeQuery} onFocus={clearFocused} />
    <div className={css.pickerList} data-testid="picker-list" aria-busy={props.busy}>
      {props.experts.length === 0 && <p className={css.pickerEmpty} role={message === '' ? undefined : 'status'}
        aria-hidden={message === '' || undefined}>{message}</p>}
      {props.hint !== undefined && <p className={css.pickerEmpty}>{props.hint}</p>}
      {/* One keyed list keeps a focused entry mounted when its category changes. */}
      {[...groups].flatMap(([category, experts]) => [
        <div key={`category:${category}`} className={css.pickerTitle}>{category}</div>, ...experts.map(choice),
      ])}
    </div>
  </>
}
