/** Mount the document bodies registered by the official Sidebar preview for files outside a Session. */
import type { ComponentType } from 'react'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { DocumentPreviewDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-documentpreview/client'
import type { StoredEntry } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { sessionFileAddress } from '@deepseek-ai/dsh-util-workspace-path'

const OFFICIAL = '@deepseek-ai/dsh-client-ui-sidebar-documentpreview'
const CODE_BODY = `${OFFICIAL}/code`
const OFFICE_BODY = `${OFFICIAL}/office`
/** Official bodies only read the file name from this address; no Session or workspace file is behind it. */
const LIBRARY_SESSION = 'product-library' as SessionId

interface Observable<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
}
/** One official body ready to render; values keep their identity for the mounted document. */
export interface OfficialBody {
  readonly Component: ComponentType<Record<string, unknown>>
  readonly props: Readonly<Record<string, unknown>>
  readonly sources: Readonly<Record<string, Observable<unknown>>>
}
/** Viewer selection and body lookup over the official registrations. */
export interface OfficialDocuments {
  readonly definitions: Observable<readonly DocumentPreviewDefinition[]>
  viewers(fileName: string): readonly DocumentPreviewDefinition[]
  body(viewer: DocumentPreviewDefinition, fileName: string): OfficialBody | undefined
  missingFonts(fonts: readonly string[]): string
}

/** @param fileName Library file name. @returns Whether the official Office body reads the original workbook bytes. */
function isWorkbook(fileName: string): boolean {
  return /\.xlsx?$/iu.test(fileName)
}

/** Whether the selected viewer needs an Office conversion before it can show the file.
 * @param viewer Selected viewer.
 * @param fileName Library file name.
 * @returns True for Office files other than workbooks.
 */
export function needsConversion(viewer: DocumentPreviewDefinition, fileName: string): boolean {
  return viewer.id === OFFICE_BODY && !isWorkbook(fileName)
}

function hookName(source: string): string {
  return `use${source.charAt(0).toUpperCase()}${source.slice(1)}`
}

/** Read the official document registries for files outside a Session.
 * @param ctx Context holding the official registries.
 * @returns Bodies usable without a Session tab.
 */
export function officialDocuments(ctx: ClientContext): OfficialDocuments {
  const entryOf = (viewer: DocumentPreviewDefinition, fileName: string): StoredEntry | undefined => {
    const officeSlot = isWorkbook(fileName) ? 'sidebar.right.tab.document.office.spreadsheet' : 'sidebar.right.tab.document.office.pdf'
    const slot = viewer.id === OFFICE_BODY ? officeSlot : 'sidebar.right.tab.document'
    return ctx.slots.entriesOfSlot(slot).find(entry => entry.options.key === viewer.id)
  }
  return {
    definitions: ctx.documentPreviews,
    viewers(fileName) {
      const matching = ctx.documentPreviews.candidates(fileName)
        .filter(viewer => viewer.loading !== 'renderer' || viewer.id === OFFICE_BODY)
      const dot = fileName.lastIndexOf('.')
      const extension = dot > 0 ? fileName.slice(dot + 1).toLowerCase() : ''
      if (matching.some(viewer => viewer.binaryExtensions?.includes(extension))) return matching
      const fallback = ctx.documentPreviews.getSnapshot().find(viewer => viewer.id === CODE_BODY)
      return fallback === undefined || matching.includes(fallback) ? matching : [...matching, fallback]
    },
    body(viewer, fileName) {
      const entry = entryOf(viewer, fileName)
      if (entry === undefined) return undefined
      const declared = typeof entry.store === 'function' ? entry.store() : entry.store
      const store = declared?.create()
      const inject = entry.inject as ((sessionId: SessionId, actions: unknown) => Record<string, unknown>) | undefined
      const { hooks, ...injected } = inject?.(LIBRARY_SESSION, store?.actions) ?? {}
      const sources = Object.fromEntries(Object.entries((hooks ?? {}) as Record<string, Observable<unknown>>)
        .map(([name, source]) => [hookName(name), source]))
      return {
        Component: entry.component as OfficialBody['Component'],
        props: {
          ...injected,
          ...(store === undefined ? {} : { actions: store.actions }),
          ...(entry.locale === undefined ? {} : { t: ctx.locale.bind(entry.locale as 'sidebarDocumentPreview') }),
          sessionId: LIBRARY_SESSION,
          resourceAddress: sessionFileAddress(LIBRARY_SESSION, fileName),
        },
        sources: {
          ...sources,
          ...(store === undefined ? {} : { useStore: store as Observable<unknown> }),
          // Library HTML stays static: its scripts and related files have no authorized workspace.
          useInteractivePreview: { getSnapshot: () => false, subscribe: () => () => {} },
        },
      }
    },
    missingFonts: fonts => ctx.locale.bind('sidebarOffice')('viewMissingFonts', { count: fonts.length }),
  }
}
