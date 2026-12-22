import type { ReactNode } from 'react'
import { IconAgentPresetOutlineRegular, IconDatabaseOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'

export const CAPABILITY_PANELS = [
  { id: 'deepseek-harness-library' as MainPanelId, labelKey: 'library', icon: IconDatabaseOutlineRegular },
] as const

export const EXTENSION_PANELS = [
  { id: 'deepseek-harness-experts' as MainPanelId, labelKey: 'expertKits', icon: IconAgentPresetOutlineRegular },
] as const

/** Bind one capability icon to the official sidebar panel-icon contract. */
export function panelIcon(Icon: typeof IconDatabaseOutlineRegular) {
  return function PanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
    return <Icon size={size} />
  }
}
