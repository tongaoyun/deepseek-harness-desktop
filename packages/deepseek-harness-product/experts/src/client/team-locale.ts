import React from 'react'
import { teamText, type TeamLocale } from '../team-i18n.ts'
import type { ExpertSummary } from '../expert-contract.ts'
export function localizedExpert(expert: ExpertSummary, locale: TeamLocale): ExpertSummary {
  return locale === 'en' ? { ...expert, name: expert.nameEn, description: expert.descriptionEn } : expert
}

export function localizedExperts(experts: readonly ExpertSummary[], locale: TeamLocale): ExpertSummary[] {
  return experts.map(expert => localizedExpert(expert, locale))
}
export const TeamLocaleContext = React.createContext<TeamLocale>('zh')
export function useTeamLocale() {
  const locale = React.useContext(TeamLocaleContext)
  // 含 {0} 的词条必须传入 values。缺值时 teamText 会原样留下占位符。
  return { locale, tx: (key: string, values?: readonly unknown[]) => teamText(locale, key, values) }
}
