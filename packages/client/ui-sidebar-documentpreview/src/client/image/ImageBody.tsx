/** Complete image bytes rendered in a shared zoom viewport. */
import type { ContextMenuTriggerProps } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefCallback, type SyntheticEvent } from 'react'
import { DraggableImage } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { bindImagePan } from './pan.ts'
import type { PropsLocale, PropsStore } from '@deepseek-ai/dsh-client-ui-slots/client'
import { pathPartsOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { DocumentPreviewProps } from '../document/contract.ts'
import { LoadingIndicator } from '../LoadingIndicator.tsx'
import { hostFileOf } from '../rpc.ts'
import { ZoomViewport, zoomSurfaceClass } from '../zoom/ZoomViewport.tsx'
import { DEFAULT_ZOOM, type ZoomInjected, type ZoomStore } from '../zoom/store.ts'
import type { ZoomLabels, ZoomPreference } from '../zoom/types.ts'
import type {} from './locales.ts'
import css from './ImageBody.module.css'

const IMAGE_MEDIA_TYPES = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
  svg: 'image/svg+xml',
} as const

type ImageMediaType = typeof IMAGE_MEDIA_TYPES[keyof typeof IMAGE_MEDIA_TYPES]

/** Image-only operations injected alongside the shared zoom lifecycle. */
export interface ImageBodyInjected extends ZoomInjected {
  readonly fileDrag: import('@deepseek-ai/dsh-client-ui-primitives/client').FileDragActions
}

/** Standard document props plus the image renderer's dictionary. */
export type ImageBodyProps = DocumentPreviewProps & PropsLocale<'sidebarImage'> & PropsStore<ZoomStore> & ImageBodyInjected

type ImageSource =
  | {
    readonly kind: 'ready'
    readonly data: Uint8Array<ArrayBuffer>
    readonly mediaType: ImageMediaType
    readonly url: string
    readonly file: File
  }
  | { readonly kind: 'failed'; readonly data: Uint8Array<ArrayBuffer>; readonly mediaType: ImageMediaType }

/**
 * Resolve a supported filename to the media type assigned to its Blob.
 * @param path - decoded workspace file path.
 * @returns the image media type, or undefined for an unregistered suffix.
 */
export function imageMediaType(path: string): ImageMediaType | undefined {
  const normalized = path.replaceAll('\\', '/')
  const name = normalized.slice(normalized.lastIndexOf('/') + 1).toLowerCase()
  const extension = name.slice(name.lastIndexOf('.') + 1) as keyof typeof IMAGE_MEDIA_TYPES
  return IMAGE_MEDIA_TYPES[extension]
}

/**
 * Present complete image bytes with fit-width and fixed-scale viewing.
 * @param props - document bytes, resource identity, and locale.
 * @returns a rounded image fitted or scaled at its intrinsic aspect ratio.
 */
export function ImageBody(props: ImageBodyProps): ReactNode {
  const { getTriggerProps } = props.useContextMenu()
  const { content, resourceAddress, t } = props
  const { tab } = props.useTabInfo()
  const preference = props.useStore(state => state.byTab[tab.id] ?? DEFAULT_ZOOM)
  const path = useMemo(() => hostFileOf(resourceAddress).path, [resourceAddress])
  const setPreference = useCallback((value: ZoomPreference): void => {
    props.actions.zoom(tab.id, value)
  }, [props.actions, tab.id])

  const { retainTab } = props
  useEffect(() => { retainTab(tab.id, tab.signal) }, [retainTab, tab.id, tab.signal])

  return <ImageDocumentView path={path} data={content.kind === 'bytes' ? content.data : undefined}
    preference={preference} onPreference={setPreference} signal={tab.signal}
    contextMenu={(url, mediaType) => getTriggerProps({ kind: 'image', value: { sessionId: props.sessionId, path, url, mediaType } })}
    scrollportRef={props.scrollportRef} t={t} drag={{ fileDrag: props.fileDrag, resourceAddress }} />
}

/** Authorized image bytes with caller-owned zoom and optional native file dragging. */
export interface ImageDocumentProps extends PropsLocale<'sidebarImage'> {
  readonly path: string
  readonly data: Uint8Array<ArrayBuffer> | undefined
  readonly preference: ZoomPreference
  readonly onPreference: (value: ZoomPreference) => void
  readonly signal: AbortSignal
  readonly scrollportRef: RefCallback<HTMLElement>
  readonly drag?: { readonly fileDrag: ImageBodyInjected['fileDrag']; readonly resourceAddress: string }
  /** Workspace consumers supply the native image-menu trigger; external sources omit workspace actions. */
  readonly contextMenu?: (url: string, mediaType: ImageMediaType) => ContextMenuTriggerProps
}

/** Reuse the native image renderer for authorized bytes without requiring a workspace resource.
 * @param props - complete bytes, viewing lifetime, zoom and optional workspace drag identity.
 * @returns the ordinary zoomable image view.
 */
export function ImageDocumentView({
  path, data, preference, onPreference, signal, scrollportRef, t, drag, contextMenu,
}: ImageDocumentProps): ReactNode {
  const mediaType = imageMediaType(path)
  const [source, setSource] = useState<ImageSource>()

  useEffect(() => {
    if (data === undefined || mediaType === undefined) return
    let url: string | undefined
    try {
      const file = new File([data], pathPartsOf(path).name, { type: mediaType })
      url = URL.createObjectURL(file)
      setSource({ kind: 'ready', data, mediaType, url, file })
    } catch {
      setSource({ kind: 'failed', data, mediaType })
    }
    return () => {
      if (url !== undefined) URL.revokeObjectURL(url)
    }
  }, [data, mediaType, path])

  if (data === undefined || mediaType === undefined) {
    return <p className={css.status} role="alert">{t('unsupported')}</p>
  }
  if (source?.data !== data || source.mediaType !== mediaType) {
    return <LoadingIndicator label={t('loading')} />
  }
  if (source.kind === 'failed') return <p className={css.status} role="alert">{t('failed')}</p>
  const { name } = pathPartsOf(path)
  const labels: ZoomLabels = {
    controls: t('zoomControls'), menu: t('zoomMenu'), out: t('zoomOut'), into: t('zoomIn'),
    fitWidth: t('zoomFitWidth'), value: percent => t('zoomValue', { percent }),
  }
  return <LoadedImage key={source.url} url={source.url} name={name} file={source.file}
    preference={preference} onPreference={onPreference} labels={labels} signal={signal}
    scrollportRef={scrollportRef} t={t} drag={drag} contextMenuProps={contextMenu?.(source.url, mediaType)} />
}

/** SVG stays in the browser's static image mode because its bytes only reach an img Blob URL. */
function LoadedImage({ url, name, file, preference, onPreference, labels, signal, scrollportRef, t, drag, contextMenuProps }: {
  readonly drag: ImageDocumentProps['drag']
  readonly contextMenuProps: ContextMenuTriggerProps | undefined
  readonly url: string
  readonly name: string
  readonly file: File
  readonly preference: ZoomPreference
  readonly onPreference: (preference: ZoomPreference) => void
  readonly labels: ZoomLabels
  readonly signal: AbortSignal
  readonly scrollportRef: ImageBodyProps['scrollportRef']
  readonly t: ImageBodyProps['t']
}): ReactNode {
  const releasePan = useRef<() => void>(undefined)
  const attachImage = useCallback((image: HTMLImageElement | null): void => {
    releasePan.current?.()
    releasePan.current = image === null ? undefined : bindImagePan(image)
  }, [])
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [width, setWidth] = useState<number>()
  const handleLoad = useCallback((event: SyntheticEvent<HTMLImageElement>): void => {
    setWidth(event.currentTarget.naturalWidth)
    setState('ready')
  }, [])
  const handleError = useCallback((): void => { setState('failed') }, [])
  return <ZoomViewport
    preference={preference}
    intrinsicWidth={width}
    horizontalInset={24}
    labels={labels}
    signal={signal}
    scrollportRef={scrollportRef}
    onPreference={onPreference}
  >
    <div className={css.frame} data-image-preview>
      {state === 'loading' && <LoadingIndicator label={t('loading')} />}
      {state === 'failed' && <p className={css.status} role="alert">{t('failed')}</p>}
      <div className={`${css.surface} ${zoomSurfaceClass}`} data-document-zoom-surface
        style={{ '--document-zoom-width': `${width ?? 0}px` } as CSSProperties} hidden={state !== 'ready'}>
        {drag ? <DraggableImage
          {...contextMenuProps}
          fileDrag={drag.fileDrag}
          resourceAddress={drag.resourceAddress}
          ref={attachImage}
          className={css.image}
          src={url}
          alt={t('preview', { name })}
          decoding="async"
          name={name}
          original={file}
          referrerPolicy="no-referrer"
          onLoad={handleLoad}
          onError={handleError}
        /> : <img {...contextMenuProps} ref={attachImage} className={css.image} src={url}
          alt={t('preview', { name })} decoding="async" draggable={false} referrerPolicy="no-referrer"
          onLoad={handleLoad} onError={handleError} />}
      </div>
    </div>
  </ZoomViewport>
}
