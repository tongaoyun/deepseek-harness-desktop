/** Create folders or upload to the current directory; otherwise choose a destination. */
import { useCallback, useState, type ReactNode } from 'react'
import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRenderFactories } from '@deepseek-ai/dsh-client-ui-slots/client'
import { LibraryDirectoryPicker } from './LibraryDirectoryPicker.tsx'
import { type LibraryLocation, type LibraryText } from './library-data.ts'
import { LibraryMutation } from './LibraryMutation.tsx'
import { LibraryUpload } from './LibraryUpload.tsx'
import css from '../DeepSeekHarnessProduct.module.css'
/** Reuse the directory picker and existing mutation dialogs.
 * @param props Operation, native preview factory and completed-write callback.
 * @returns Folder form, current-directory upload or upload destination chooser.
 */
export function LibraryDestination(props: PropsRenderFactories & {
  readonly kind: 'upload' | 'folder'
  readonly t: LibraryText
  readonly initialLocation?: LibraryLocation
  /** Files dropped on the page before a destination was chosen. */
  readonly paths?: readonly string[]
  readonly onClose: () => void
  readonly onCommitted: (location?: LibraryLocation) => void
}): ReactNode {
  const [location, setLocation] = useState<LibraryLocation>()
  const [destination, setDestination] = useState<LibraryLocation | undefined>(props.initialLocation)
  const changeLocation = useCallback((value: LibraryLocation | undefined) => { setLocation(value) }, [])
  const finishUpload = useCallback(() => { props.onCommitted(destination) }, [destination, props])
  const chooseDestination = useCallback(() => {
    if (location?.library.canManage) setDestination(location)
  }, [location])
  if (props.kind === 'folder') return <LibraryMutation renderFactorySlot={props.renderFactorySlot} kind="folder" t={props.t}
    {...(props.initialLocation ? { location: props.initialLocation } : {})} onClose={props.onClose} onCommitted={props.onCommitted} />
  if (destination) return <LibraryUpload location={destination} t={props.t}
    {...(props.paths ? { initialPaths: props.paths } : {})} onClose={props.onClose}
    onCommitted={finishUpload} />
  return <Modal open title={props.t('libraryUploadDestination')} closeLabel={props.t('close')}
    onClose={props.onClose} className={`${css.detailModal} ${css.libraryModal} ${css.libraryPicker}`}
    contentClassName={css.detailModalContent as string} footer={<div className={css.libraryPickerActions}>
      <Button variant="outline" onClick={props.onClose}>{props.t('cancel')}</Button>
      <Button variant="primary" aria-disabled={!location?.library.canManage} onClick={chooseDestination}>{props.t('libraryChoose')}</Button>
    </div>}>
    <LibraryDirectoryPicker t={props.t} renderFactorySlot={props.renderFactorySlot} onLocation={changeLocation} />
  </Modal>
}
