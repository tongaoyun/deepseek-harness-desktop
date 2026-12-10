/** Source loading and renderer choice for independently mounted byte previews. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { ViewerControls } from './ViewerControls.tsx'
import { LoadingIndicator } from '../LoadingIndicator.tsx'
import { useDocumentViewer } from './selection.ts'
import { readPreview, type PreviewRead } from './read-preview.ts'
import { OFFICE_BODY_ID, officeFallback } from '../office/fallback.ts'
import type { DocumentContent } from './contract.ts'
import type { DocumentPreviewFile, DocumentPreviewSurfaceProps } from './surface-contract.ts'
import css from './DocumentPreviewSurface.module.css'

type Loaded = { readonly fileName: string; readonly reader: DocumentPreviewSurfaceProps['read'] | undefined; readonly revision: DocumentPreviewSurfaceProps['revision']; readonly attempt: number; readonly signal: AbortSignal } & PreviewRead<DocumentPreviewFile>

const ownsScrollport = (): void => {}

/** @param props - authorized source readers and framework renderer seats. @returns the original-file preview. */
export function DocumentPreviewSurface({
  fileName, read, renderOffice, revision, failureText, t, useDocumentPreviews, renderSlot,
}: DocumentPreviewSurfaceProps): ReactNode {
  const definitions = useDocumentPreviews(value => value)
  const [rendererId, setRendererId] = useState<string>()
  const { candidates, selected } = useDocumentViewer(definitions, fileName, rendererId)
  const [wrap, setWrap] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => { setAttempt(value => value + 1) }, [])
  const toggleWrap = useCallback(() => { setWrap(value => !value) }, [])
  const [loaded, setLoaded] = useState<Loaded>()
  const reader = selected?.id === OFFICE_BODY_ID && officeFallback(fileName) === 'pdf' ? renderOffice : read
  useEffect(() => {
    if (selected === undefined) return
    const controller = new AbortController()
    const source = { fileName, reader, revision, attempt, signal: controller.signal }
    setLoaded(undefined)
    readPreview(reader ?? (() => Promise.reject(new Error('Office preview requires an authorized converter.'))),
      controller.signal, (result) => { setLoaded({ ...source, ...result }) })
    return () => { controller.abort() }
  }, [fileName, reader, revision, attempt, selected !== undefined])
  const current = loaded !== undefined && loaded.fileName === fileName && loaded.reader === reader
    && loaded.revision === revision && loaded.attempt === attempt
    ? loaded : undefined
  const content = useMemo((): DocumentContent | undefined => {
    if (!current?.ok || selected === undefined) return undefined
    if (selected.loading !== 'text-pages') return { kind: 'bytes', data: current.value.data }
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(current.value.data)
      if (text.includes('\0')) return undefined
      return { kind: 'text', text, pages: [{ offset: 1, text, lines: text === '' ? 0 : text.split('\n').length }], eof: true }
    } catch {
      // Invalid text never falls back to replacement characters or binary source rendering.
      return undefined
    }
  }, [current, selected])
  if (selected === undefined) return <div className={css.status} role="alert">{t('unsupportedFile')}</div>
  if (current === undefined) return <LoadingIndicator label={t('loading')} />
  if (!current.ok) return <div className={css.status} role="alert" data-document-preview-failed>
    <span>{failureText === undefined ? t('readFailed') : failureText(current.error)}</span>
    <Button size="sm" onClick={retry}>{t('retry')}</Button>
  </div>
  if (content === undefined) return <div className={css.status} role="alert">{t('unsupportedFile')}</div>
  return <section className={css.surface} data-document-preview-surface data-document-preview={selected.id}>
    {(candidates.length > 1 || selected.wrap === true || (current.value.missingFonts?.length ?? 0) > 0) && <div className={css.toolbar}>
      {renderSlot('document.preview.fonts', { fonts: current.value.missingFonts ?? [] })}
      <ViewerControls candidates={candidates} selected={selected} wrap={wrap} onSelect={setRendererId}
        onWrap={toggleWrap} t={t} />
    </div>}
    <div className={clsx(css.body, wrap && css.wrap)} data-document-preview-surface-body>
      {renderSlot('document.preview.body', { fileName, content, signal: current.signal, wrap, scrollportRef: ownsScrollport }, {
        entryKey: selected.id, fallback: <div className={css.status} role="alert">{t('rendererUnavailable', { name: selected.title() })}</div>,
      })}
    </div>
  </section>
}
