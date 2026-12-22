/** Interface language shared by the expert team components. */
import React from 'react'
import { agencyText, type AgencyKey } from './locales.ts'

/** Languages with a complete interface dictionary. */
export type TeamLocale = 'zh' | 'en'

/** Dictionary lookup accepted by components shared with the expert pages. */
export type AgencyTranslate = (key: AgencyKey, params?: Readonly<Record<string, string | number>>) => string

/** Current interface language; the owning page provides it on every language change. */
export const TeamLocaleContext = React.createContext<TeamLocale>('zh')

/** @returns Current language and its dictionary lookup, stable until the language changes. */
export function useTeamLocale(): { readonly locale: TeamLocale; readonly t: AgencyTranslate } {
  const locale = React.useContext(TeamLocaleContext)
  return React.useMemo(() => ({ locale, t: (key, params) => agencyText(locale, key, params) }), [locale])
}
