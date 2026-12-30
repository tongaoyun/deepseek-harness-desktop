/** Read one authorized library file and show it in the official document body. */
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Button, FailureNotice, Menu } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { DocumentContent, DocumentPreviewDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { FactoryComponentPropsOf } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { LibraryFile } from './library-data.ts'
import { needsConversion, type OfficialBody, type OfficialDocuments } from './official-documents.ts'
import css from '../DeepSeekHarnessProduct.module.css'

type LibrarySource = (signal: AbortSignal) => Promise<LibraryFile>

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface SlotFactoryMap {
    /** Library file preview over the official document bodies. */
    'product.library.document': {
      scope: 'root'
      props: {
        readonly fileName: string
        readonly read: LibrarySource
        /** Converted PDF bytes for Word and PowerPoint files. */
        readonly renderOffice: LibrarySource
        /** Changing the revision reads the file again. */
        readonly revision: string
        readonly failureText: (error: unknown) => string
        /** Failures that reading again cannot fix show no retry. */
        readonly isPermanentFailure: (error: unknown) => boolean
      }
      locale: 'sidebarDocumentPreview'
      inject: { readonly documents: OfficialDocuments }
    }
  }
}

type LibraryDocumentProps = FactoryComponentPropsOf<'product.library.document'>
type Loaded = { readonly file: LibraryFile } | { readonly error: unknown }

/** Decode complete text without replacement characters; undefined marks a file that is not text. */
function textContent(data: Uint8Array<ArrayBuffer>): DocumentContent | undefined {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
    if (text.includes('\0')) return undefined
    let lines = text === '' ? 0 : 1
    for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) lines++
    return { kind: 'text', text, eof: true, pages: [{ offset: 1, text, lines }] }
  } catch {
    // Invalid UTF-8 is reported as an unsupported file.
    return undefined
  }
}

const noop = (): void => {}
const noResource = (): object => ({})
const noContextMenu = (): object => ({ getTriggerProps: noResource })

/** Bind one official store to a hook with a stable subscription. */
function observe(source: OfficialBody['sources'][string]) {
  const subscribe = (listener: () => void) => source.subscribe(listener)
  return function useSource(select: (value: unknown) => unknown): unknown {
    return useSyncExternalStore(subscribe, () => select(source.getSnapshot()))
  }
}

/** The remounted component owns one stand-in tab, so official bodies release their view state on unmount. */
function Body({ body, content, wrap, renderFactorySlot }: {
  readonly body: OfficialBody
  readonly content: DocumentContent
  readonly wrap: boolean
  readonly renderFactorySlot: LibraryDocumentProps['renderFactorySlot']
}): ReactNode {
  const [lifetime, setLifetime] = useState<AbortController>()
  useEffect(() => {
    const controller = new AbortController()
    setLifetime(controller)
    return () => { controller.abort() }
  }, [])
  const hooks = useMemo(() => Object.fromEntries(Object.entries(body.sources).map(([name, source]) => [
    name, observe(source),
  ])), [body])
  const tab = useMemo(() => lifetime && { tab: { id: 'product-library', signal: lifetime.signal, navigation: {} } }, [lifetime])
  const useTabInfo = useCallback(() => tab, [tab])
  if (tab === undefined) return null
  return <body.Component {...body.props} {...hooks} renderFactorySlot={renderFactorySlot} useTabInfo={useTabInfo}
    useResource={noResource} useContextMenu={noContextMenu}
    content={content} wrap={wrap} scrollportRef={noop} addResource={noop} setResources={noop} />
}

/** Render a library file with the viewer the official registry selects.
 * @param props Authorized readers, localized failure text and the official registrations.
 * @returns The preview, its loading state or a failure, with retry when reading again can succeed.
 */
export function LibraryDocument({
  fileName, read, renderOffice, revision, failureText, isPermanentFailure, documents, t, renderFactorySlot,
}: LibraryDocumentProps): ReactNode {
  const subscribe = useCallback((listener: () => void) => documents.definitions.subscribe(listener), [documents])
  const definitions = useSyncExternalStore(subscribe, () => documents.definitions.getSnapshot())
  const viewers = useMemo(() => documents.viewers(fileName), [documents, definitions, fileName])
  const docKey = `${fileName}:${revision}`
  const [viewerChoice, setViewerChoice] = useState<{ key: string; id: string }>()
  const viewerId = viewerChoice?.key === docKey ? viewerChoice.id : undefined
  const [menuOpen, setMenuOpen] = useState(false)
  const [wrap, setWrap] = useState(true)
  const [attempt, setAttempt] = useState(0)
  const [loadedState, setLoadedState] = useState<{ key: string; result: Loaded }>()
  const viewer: DocumentPreviewDefinition | undefined = viewers.find(item => item.id === viewerId) ?? viewers[0]
  const reader = viewer !== undefined && needsConversion(viewer, fileName) ? renderOffice : read
  const loadKey = `${docKey}:${viewer?.id ?? ''}:${attempt}`
  const loaded = loadedState?.key === loadKey ? loadedState.result : undefined
  useEffect(() => {
    const controller = new AbortController()
    const settle = (result: Loaded): void => { if (!controller.signal.aborted) setLoadedState({ key: loadKey, result }) }
    void reader(controller.signal).then((file) => { settle({ file }) }, (error: unknown) => { settle({ error }) })
    return () => { controller.abort() }
  }, [reader, loadKey])
  const body = useMemo(() => viewer && documents.body(viewer, fileName), [documents, definitions, viewer, fileName])
  const file = loaded !== undefined && 'file' in loaded ? loaded.file : undefined
  const content = useMemo((): DocumentContent | undefined => {
    if (file === undefined || viewer === undefined) return undefined
    return viewer.loading === 'text-pages' ? textContent(file.data) : { kind: 'bytes', data: new Blob([file.data]) }
  }, [file, viewer])
  const retry = useCallback(() => { setAttempt(value => value + 1) }, [])
  const toggleMenu = useCallback(() => { setMenuOpen(value => !value) }, [])
  const closeMenu = useCallback(() => { setMenuOpen(false) }, [])
  const selectViewer = useCallback((id: string) => { setViewerChoice({ key: docKey, id }); setMenuOpen(false) }, [docKey])
  const toggleWrap = useCallback(() => { setWrap(value => !value) }, [])
  if (loaded === undefined) return <div className={css.libraryDocumentStatus} role="status">{t('loading')}</div>
  if ('error' in loaded) {
    const canRetry = !isPermanentFailure(loaded.error)
    return <FailureNotice className={css.libraryDocumentStatus} message={failureText(loaded.error)}
      retryLabel={canRetry ? t('retry') : undefined} onRetry={canRetry ? retry : undefined} />
  }
  if (viewer === undefined || body === undefined || content === undefined) {
    return <div className={css.libraryDocumentStatus} role="alert">{t('unsupportedFile')}</div>
  }
  const fonts = loaded.file.missingFonts ?? []
  return <section className={css.libraryDocument} data-library-document={viewer.id}>
    {(viewers.length > 1 || viewer.wrap === true || fonts.length > 0) && <div className={css.libraryDocumentToolbar}>
      {fonts.length > 0 && <span title={fonts.join(', ')}>{documents.missingFonts(fonts)}</span>}
      {viewers.length > 1 && <Menu open={menuOpen} align="end" portal dense
        anchor={<Button size="sm" variant="ghost" aria-label={t('openWith')}
          onClick={toggleMenu}>{viewer.title()}</Button>}
        items={viewers.map(item => ({ id: item.id, label: item.title() }))} selectedId={viewer.id}
        onSelect={selectViewer} onClose={closeMenu} />}
      {viewer.wrap === true && <Button size="sm" variant="ghost" aria-pressed={wrap}
        onClick={toggleWrap}>{t('wrap.aria')}</Button>}
    </div>}
    <div className={css.libraryDocumentBody} data-library-document-body data-wrap={wrap || undefined}>
      <Body key={`${viewer.id}:${revision}:${attempt}`} body={body} content={content} wrap={wrap} renderFactorySlot={renderFactorySlot} />
    </div>
  </section>
}
