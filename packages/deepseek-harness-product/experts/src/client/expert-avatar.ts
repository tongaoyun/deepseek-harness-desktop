import type { ExpertSummary } from '../expert-contract.ts'
import { EXPERT_AVATAR_URLS } from './avatars.ts'

/** Select the same portrait for a card, picker or team member.
 * @param expert - Expert whose package names the portrait; a removed member shows the first one.
 * @returns Bundled image address.
 */
export function expertAvatarUrl(expert?: Pick<ExpertSummary, 'avatar'>): string {
  return EXPERT_AVATAR_URLS[expert?.avatar ?? 0] ?? EXPERT_AVATAR_URLS[0]
}
