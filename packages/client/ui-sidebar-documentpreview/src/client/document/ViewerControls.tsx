import { useCallback, useState } from 'react'
import { IconNowrapFillRegular, IconWrapFillRegular, Menu, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DocumentPreviewDefinition } from './registry.ts'
import css from '../TextPreview.module.css'

interface ViewerControlsProps extends PropsLocale<'sidebarDocumentPreview'> {
  readonly candidates: readonly DocumentPreviewDefinition[]
  readonly selected: DocumentPreviewDefinition
  readonly wrap: boolean
  readonly onSelect: (id: string) => void
  readonly onWrap: () => void
}

/** Renderer and wrapping controls shared by workspace and library documents. */
export function ViewerControls({ candidates, selected, wrap, onSelect, onWrap, t }: ViewerControlsProps) {
  const [menuOpen, setMenuOpen] = useState(false)
  const closeMenu = useCallback(() => { setMenuOpen(false) }, [])
  const selectViewer = useCallback((id: string) => {
    onSelect(id)
    closeMenu()
  }, [onSelect, closeMenu])
  return <>
    {candidates.length > 1 && <Menu
      open={menuOpen}
      anchor={<button type="button" className={`${css.tool} ${css.viewerTool}`} aria-label={t('openWith')}
        title={selected.title()} data-document-viewer-menu onClick={() => { setMenuOpen(value => !value) }}>
        {selected.title()}
      </button>}
      items={candidates.map(candidate => ({ id: candidate.id, label: candidate.title() }))}
      selectedId={selected.id}
      onSelect={selectViewer}
      onClose={closeMenu}
      align="end"
      portal
      dense
    />}
    {selected.wrap === true && <Tooltip label={t(wrap ? 'wrap.disable' : 'wrap.enable')} side="bottom" delayMs={500}>
      <button type="button" className={css.tool} aria-pressed={wrap} aria-label={t('wrap.aria')}
        data-textpreview-tool="wrap" onClick={onWrap}>
        {wrap ? <IconNowrapFillRegular /> : <IconWrapFillRegular />}
      </button>
    </Tooltip>}
  </>
}
