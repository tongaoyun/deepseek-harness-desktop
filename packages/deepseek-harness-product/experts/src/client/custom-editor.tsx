import { Button, Modal, Input, fileSizeText, focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { errorMessage } from '@deepseek-ai/dsh-error'
import { AGENT_SPEC_TEXT_MAX_BYTES } from '@deepseek-harness/product/agent-spec'
import type { FileActions } from '@deepseek-ai/dsh-client-ui-file-actions/client'
import {
  PackageTransferError, importPackageFiles, draftPackageFiles, downloadPackage, addPackageResources, base64ByteLength, renamedManifest,
} from './package-files.ts'
import { ConflictReview, DiscardConfirm, useDraftGuard } from './editor-draft.tsx'
import { adjacentItem, LibraryConfirm, LibraryEditorFooter, LibraryItemButton, useLibraryActionFocus } from './library-ui.tsx'
import { isAborted } from './abort.ts'
import { useEventHandler } from './use-event-handler.ts'
import { useKeyedRef } from './use-keyed-ref.ts'
import { ExampleFields } from './example-fields.tsx'
import { TextArea } from './text-area.tsx'
import css from './Experts.module.css'
import React from 'react'
import clsx from 'clsx'
import { deepEqualJson } from '@deepseek-ai/dsh-util-values'
import { CategorySelect } from './category-select.tsx'
import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots/client'
import { customExpertInputSchema, isExpertConflict, type CatalogSnapshot, type CustomExpertInput } from '../expert-contract.ts'
import type { AgencyCatalogRemote } from './remote.ts'
import { EXPERT_AVATAR_URLS } from './avatars.ts'
import { resolveContentCategory } from '@deepseek-harness/product/content-categories'

import { loadEditorReview, continueEditorReview, type EditorReview } from './editor-review.ts'

/** Fill the optional package fields that the form always edits. */
function editableDraft(expert: CustomExpertInput) {
  return {
    ...expert, resources: expert.resources ?? {}, avatar: expert.avatar ?? 0, examples: expert.examples ?? [],
  }
}

type EditorError = { key: 'custom.invalid' | 'custom.conflict' | PackageTransferError['key'] } | { message: string }
function editorError(cause: unknown): EditorError {
  if (isExpertConflict(cause)) return { key: 'custom.conflict' }
  if (cause instanceof PackageTransferError) return { key: cause.key }
  return { message: errorMessage(cause) }
}
export interface CustomEditorProps {
  readonly fileActions: Pick<FileActions, 'save'>
  readonly expert?: CustomExpertInput
  readonly importOnly?: boolean
  readonly enabled: boolean
  readonly revision: number
  readonly divisions: readonly string[]
  readonly remote: AgencyCatalogRemote
  readonly signal?: AbortSignal
  readonly t: TranslateNS<'agency'>
  readonly locale: 'zh' | 'en'
  /** Capture the owner's current directory before dispatch.
   * @returns Success consumer for this one write.
   */
  readonly prepareSave: () => (catalog: CatalogSnapshot) => void
  readonly onClose: () => void
}

/** Hidden file input opened by a visible button; choosing the same files again still reports them. */
function FilePicker({ label, active, busy, locked, directory, buttonRef, onFiles, ...input }: {
  readonly label: string
  /** This picker's files are being read. */
  readonly active: boolean
  readonly busy: boolean
  /** Operation lock read at the moment of the click. */
  readonly locked: React.RefObject<boolean>
  readonly directory?: boolean
  readonly buttonRef?: React.Ref<HTMLButtonElement>
  readonly onFiles: (files: readonly File[]) => void
} & Pick<React.ComponentProps<'input'>, 'accept' | 'multiple'>) {
  const field = React.useRef<HTMLInputElement>(null)
  const open = useEventHandler(() => { if (!locked.current) field.current?.click() })
  return <>
    <input {...input} {...(directory ? { webkitdirectory: '' } : {})} ref={field} type="file" hidden disabled={busy} aria-label={label}
      onChange={(event) => {
        const files = Array.from(event.currentTarget.files ?? [])
        event.currentTarget.value = ''
        if (files.length) onFiles(files)
      }} />
    <Button ref={buttonRef} variant="outline" aria-disabled={busy} className={busy ? 'product-control-pending' : undefined} aria-busy={active}
      onClick={open}>{label}</Button>
  </>
}

/** One attachment with its size and remove button. */
function ResourceItem({ path, value, busy, buttons, removeLabel, onRemove }: {
  readonly path: string
  readonly value: string
  readonly busy: boolean
  readonly buttons: React.RefObject<Map<string, HTMLButtonElement>>
  readonly removeLabel: string
  readonly onRemove: (path: string) => void
}) {
  const button = useKeyedRef(buttons, path)
  return <li>
    <span className={css.resourcePath} title={path}>{path}</span>
    <span className={css.resourceSize}>{fileSizeText(base64ByteLength(value))}</span>
    <LibraryItemButton item={path} ref={button} variant="outline" disabled={busy} className={busy ? 'product-control-pending' : undefined}
      aria-label={`${removeLabel}: ${path}`} onActivate={onRemove}>{removeLabel}</LibraryItemButton>
  </li>
}

type FieldEvent = React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>

/** 原生模态窗口承载表单与固定导入错误区；读取成功后恢复被移除控件的焦点，未保存修改由独立确认层保护。 */
export function CustomExpertEditor(props: CustomEditorProps) {
  const { t } = props
  const lifecycle = React.useRef(new AbortController())
  React.useEffect(() => {
    if (lifecycle.current.signal.aborted) lifecycle.current = new AbortController()
    const owner = lifecycle.current
    return () => { owner.abort() }
  }, [])
  const readSignal = () => props.signal ? AbortSignal.any([props.signal, lifecycle.current.signal]) : lifecycle.current.signal
  const [initial, setInitial] = React.useState(() => ({
    ...props.expert,
    name: props.expert?.name ?? '', description: props.expert?.description ?? '',
    division: props.expert?.division ?? 'specialized', prompt: props.expert?.prompt ?? '', resources: props.expert?.resources ?? {},
    avatar: props.expert?.avatar ?? 0, examples: props.expert?.examples ?? [],
  }))
  const [draft, setDraft] = React.useState(initial)
  const [revision, setRevision] = React.useState(props.revision)
  const [enabled, setEnabled] = React.useState(props.enabled)
  const [needsReview, setNeedsReview] = React.useState(false)
  const [review, setReview] = React.useState<EditorReview | null>(null)
  const [activity, setActivity] = React.useState<'export' | 'zip' | 'directory' | 'attachments' | 'save' | 'primary' | 'review' | null>(null)
  const busy = activity !== null
  const pendingClass = busy ? 'product-control-pending' : undefined
  const dirty = !deepEqualJson(draft, initial)
  const saving = React.useRef(false)
  const [error, setError] = React.useState<EditorError | null>(null)
  const form = React.useRef<HTMLFormElement | null>(null)
  const preserveReadFocus = useLibraryActionFocus(busy, 'expert-editor', form,
    () => form.current?.querySelector<HTMLInputElement>('input[name="name"]'))
  const reviewArea = React.useRef<HTMLElement | null>(null)
  const reviewTrigger = React.useRef<HTMLButtonElement | null>(null)
  const avatarTrigger = React.useRef<HTMLButtonElement | null>(null)
  const promptInput = React.useRef<HTMLTextAreaElement | null>(null)
  const attachmentTrigger = React.useRef<HTMLButtonElement | null>(null)
  const resourceButtons = React.useRef(new Map<string, HTMLButtonElement>())
  const resources = Object.entries(draft.resources).sort(([a], [b]) => a.localeCompare(b))
  const [avatarExpanded, setAvatarExpanded] = React.useState(false)
  const { discarding, requestClose: close, keepEditing } = useDraftGuard(dirty, busy, () => saving.current, props.onClose)
  const set = (key: 'name' | 'description' | 'division' | 'prompt' | 'agents', value: string): void => {
    setDraft(current => ({ ...current, [key]: value }))
    setError(null)
  }
  const release = (): void => {
    saving.current = false
    if (!lifecycle.current.signal.aborted) setActivity(null)
  }
  const refreshReview = useEventHandler((): void => {
    const signal = readSignal()
    if (saving.current || signal.aborted) return
    saving.current = true
    setActivity('review')
    void loadEditorReview(props.remote, draft.slug, props.locale, signal)
      .then((value) => { signal.throwIfAborted(); setReview(value) })
      .catch((cause: unknown) => {
        if (lifecycle.current.signal.aborted) return
        const trigger = reviewTrigger.current
        if (trigger && reviewArea.current?.contains(trigger.ownerDocument.activeElement)) focusWithoutRing(trigger)
        setReview(null)
        if (!signal.aborted) setError(editorError(cause))
      })
      .finally(release)
  })
  const continueReview = useEventHandler((useLatest: boolean): void => {
    if (saving.current || review === null) return
    const name = form.current?.querySelector<HTMLInputElement>('input[name="name"]')
    if (name && reviewArea.current?.contains(name.ownerDocument.activeElement)) focusWithoutRing(name)
    const next = continueEditorReview(review, draft, useLatest)
    setDraft(editableDraft(next.expert))
    if (review.expert !== undefined) setInitial(editableDraft(customExpertInputSchema.parse(review.expert)))
    setRevision(next.revision)
    setEnabled(next.enabled)
    setReview(null)
    setNeedsReview(false)
    setError(null)
  })
  const importFiles = useEventHandler((selection: readonly File[]): void => {
    const signal = readSignal()
    if (saving.current || signal.aborted) return
    saving.current = true
    setActivity(selection.length === 1 && selection[0].name.toLowerCase().endsWith('.zip') ? 'zip' : 'directory')
    void importPackageFiles(selection, signal).then(async (files) => {
      signal.throwIfAborted()
      const result = await props.remote.importExpert(files, signal)
      signal.throwIfAborted()
      if (!result.ok) throw result.error
      const { manifest } = result.value
      preserveReadFocus()
      setDraft(editableDraft({
        ...result.value, slug: draft.slug, manifest: draft.slug && manifest ? renamedManifest(manifest, draft.slug) : manifest,
      }))
      setError(null)
    }).catch((cause: unknown) => { if (!signal.aborted) setError(editorError(cause)) })
      .finally(release)
  })
  const exportZip = async (): Promise<void> => {
    const signal = readSignal()
    if (saving.current || signal.aborted) return
    saving.current = true
    setActivity('export')
    try {
      await downloadPackage(draftPackageFiles(draft), props.fileActions)
      if (!isAborted(signal)) setError(null)
    } catch (cause) { if (!isAborted(signal)) setError(editorError(cause)) }
    finally { release() }
  }
  const attachments = async (selection: readonly File[]): Promise<void> => {
    const signal = readSignal()
    if (saving.current || signal.aborted) return
    saving.current = true; setActivity('attachments')
    try {
      const resources = await addPackageResources(draft, selection, signal)
      signal.throwIfAborted()
      preserveReadFocus()
      setDraft(current => ({ ...current, resources }))
      setError(null)
    } catch (cause) { if (!isAborted(signal)) setError(editorError(cause)) }
    finally { release() }
  }
  const submit = (enabled: boolean): void => {
    const signal = readSignal()
    if (saving.current || signal.aborted || needsReview || form.current?.reportValidity() !== true) return
    const parsed = customExpertInputSchema.safeParse(draft)
    if (!parsed.success) {
      const fields = parsed.error.issues.map(issue => issue.path[0])
      if (fields.includes('prompt') || fields.includes('agents')) setError({ key: 'custom.instructionsInvalid' })
      else setError({ key: fields.includes('manifest') ? 'custom.packageInvalid' : 'custom.invalid' })
      return
    }
    // 名称以 Host 当前名册为准；旧本地名册不能拦截已被其他窗口释放的名称。
    saving.current = true
    setActivity(draft.slug || enabled ? 'primary' : 'save')
    const saved = props.prepareSave()
    void props.remote.saveCustomExpert(parsed.data, enabled, revision, signal).then((result) => {
      signal.throwIfAborted()
      if (!result.ok) throw result.error
      setError(null)
      saved(result.value)
    }).catch((cause: unknown) => {
      if (signal.aborted) return
      const conflict = isExpertConflict(cause)
      setNeedsReview(conflict)
      if (conflict) setReview(null)
      setError(editorError(cause))
    }).finally(release)
  }
  const exportPackage = useEventHandler(() => { void exportZip() })
  const attachFiles = useEventHandler((files: readonly File[]) => { void attachments(files) })
  const saveDraft = useEventHandler(() => { submit(false) })
  const savePrimary = useEventHandler(() => { submit(!draft.slug || enabled) })
  const toggleAvatars = useEventHandler(() => { setAvatarExpanded(value => !value) })
  const changeName = useEventHandler((event: FieldEvent) => { set('name', event.currentTarget.value) })
  const changeDescription = useEventHandler((event: FieldEvent) => { set('description', event.currentTarget.value) })
  const changeDivision = useEventHandler((value: string) => { set('division', value) })
  const changePrompt = useEventHandler((event: FieldEvent) => { set('prompt', event.currentTarget.value) })
  const changeAgents = useEventHandler((event: FieldEvent) => { set('agents', event.currentTarget.value) })
  const changeExamples = useEventHandler((examples: string[]) => { setDraft(current => ({ ...current, examples })); setError(null) })
  const fillTemplate = useEventHandler((event: React.MouseEvent<HTMLButtonElement>) => {
    if (promptInput.current && event.currentTarget.ownerDocument.activeElement === event.currentTarget) {
      focusWithoutRing(promptInput.current, { preventScroll: true })
    }
    set('prompt', t('custom.templateText'))
  })
  const field = (text: string, control: React.ReactNode, required = false) => <label className={css.field}>
    <span>{text}{required && <small>{t('custom.required')}</small>}</span>{control}
  </label>
  const removeResource = useEventHandler((path: string): void => {
    const adjacent = adjacentItem(resources, resources.findIndex(([name]) => name === path))
    const target = adjacent ? resourceButtons.current.get(adjacent[0]) : attachmentTrigger.current
    if (target) focusWithoutRing(target, { preventScroll: true })
    setError(null)
    setDraft((current) => {
      const kept = Object.entries(current.resources).filter(([name]) => name !== path)
      return { ...current, resources: Object.fromEntries(kept) }
    })
  })
  const waitingForImport = props.importOnly === true && draft.prompt.trim() === ''
  const failureText = () => {
    if (error === null) return ''
    return 'key' in error ? t(error.key) : error.message
  }
  const errorText = failureText()
  const editTitle = draft.slug ? 'custom.edit' : 'creation.expert'
  const latest = review?.expert
  const writing = activity === 'save' || activity === 'primary' ? activity : false
  const primaryLabel = t(draft.slug ? 'custom.saveChanges' : 'custom.saveEnable')
  const reviewContent = () => {
    if (review === null) return undefined
    if (latest === undefined) return <p>{t(draft.slug ? 'custom.reviewDeleted' : 'custom.reviewNew')}</p>
    return <>
      <p>{latest.name}</p>
      <p>{latest.description}</p>
      <p>{resolveContentCategory(latest.division)[props.locale]}</p>
      <img src={EXPERT_AVATAR_URLS[latest.avatar ?? 0]} width={36} height={36} alt={t('custom.avatar')} />
      <TextArea readOnly value={latest.prompt} aria-label={t('custom.latestContent')} rows={8} />
    </>
  }
  return <Modal open className={css.wideModal} contentClassName={css.modalContent}
    title={t(props.importOnly ? 'custom.importPackage' : editTitle)} closeLabel={t('settings.promptClose')} onClose={close}
    footer={waitingForImport
      ? <Button variant="outline" onClick={close} aria-disabled={busy} className={pendingClass}>{t('custom.cancel')}</Button>
      : <LibraryEditorFooter editing={!!draft.slug} busy={busy} saving={writing}
        blocked={needsReview} error={errorText} help={t('custom.enableHint')} cancelLabel={t('custom.cancel')} saveLabel={t('custom.save')}
        primaryLabel={primaryLabel} pendingLabel={t('custom.saving')}
        close={close} save={saveDraft} primary={savePrimary} />}>
    <form ref={form} className={css.form} data-testid="expert-form" onSubmit={(event) => { event.preventDefault() }}>
      <p className={css.formIntro}>{t(waitingForImport ? 'custom.importHint' : 'custom.intro')}</p>
      <div className={css.packageToolbar} role="group" aria-label={t('custom.packageActions')}>
        <FilePicker label={t('custom.importZip')} accept=".zip" active={activity === 'zip'} busy={busy} locked={saving} onFiles={importFiles} />
        <FilePicker label={t('custom.importDirectory')} multiple directory active={activity === 'directory'} busy={busy} locked={saving}
          onFiles={importFiles} />
        <Button variant="outline" className={clsx(css.packageExport, busy && draft.prompt.trim() && 'product-control-pending')}
          disabled={busy || !draft.prompt.trim()} onClick={exportPackage}>{t('custom.exportZip')}</Button>
      </div>
      {!waitingForImport && <>
        <div className={css.identity}>
          <img src={EXPERT_AVATAR_URLS[draft.avatar]} width={44} height={44} alt="" />
          <Button variant="outline" ref={avatarTrigger} disabled={busy} className={pendingClass} aria-expanded={avatarExpanded}
            aria-controls="aag-custom-avatars" onClick={toggleAvatars}>{t('custom.changeAvatar')}</Button>
        </div>
        {avatarExpanded && <fieldset id="aag-custom-avatars" className={css.avatarChoices} disabled={busy}>
          <legend>{t('custom.avatar')}</legend>
          {EXPERT_AVATAR_URLS.map((url, index) => <button key={url} type="button" aria-label={`${t('custom.avatar')} ${index + 1}`}
            aria-pressed={draft.avatar === index}
            onClick={() => {
              if (avatarTrigger.current) focusWithoutRing(avatarTrigger.current, { preventScroll: true })
              setDraft(current => ({ ...current, avatar: index })); setAvatarExpanded(false)
            }}><img src={url} width={36} height={36} alt="" loading="lazy" /></button>)}
        </fieldset>}
        {field(t('custom.name'), <Input name="name" value={draft.name} maxLength={40} required disabled={busy} aria-label={t('custom.name')}
          placeholder={t('custom.namePlaceholder')} onChange={changeName} />, true)}
        {field(t('custom.description'), <TextArea value={draft.description} rows={2} maxLength={160} required disabled={busy}
          aria-label={t('custom.description')} placeholder={t('custom.descriptionPlaceholder')} onChange={changeDescription} />, true)}
        <div className={css.field}>
          <label htmlFor="aag-custom-division">{t('custom.division')}</label>
          <CategorySelect id="aag-custom-division" value={resolveContentCategory(draft.division).id} pending={busy} label={t('custom.division')}
            onChange={changeDivision}
            options={props.divisions.map(division => ({ value: division, label: resolveContentCategory(division)[props.locale] }))} />
        </div>
        <fieldset className={css.resources}>
          <legend>{t('custom.examples')}</legend>
          <p className={css.note}>{t('custom.examplesHint')}</p>
          <ExampleFields examples={draft.examples} disabled={busy} t={t} onChange={changeExamples} />
        </fieldset>
        <div className={css.fieldHead}>
          <label htmlFor="aag-custom-prompt">{t('custom.prompt')}</label>
          {draft.prompt === '' && <Button variant="outline" disabled={busy} className={pendingClass}
            onClick={fillTemplate}>{t('custom.template')}</Button>}
        </div>
        <TextArea ref={promptInput} id="aag-custom-prompt" className={css.instructions} value={draft.prompt} rows={8} required
          maxLength={AGENT_SPEC_TEXT_MAX_BYTES} disabled={busy} aria-label={t('custom.prompt')} placeholder={t('custom.promptPlaceholder')}
          onChange={changePrompt} />
        {field(t('custom.agents'), <TextArea value={draft.agents ?? ''} rows={5} maxLength={AGENT_SPEC_TEXT_MAX_BYTES} disabled={busy}
          onChange={changeAgents} />)}
        <section className={css.resources} aria-label={t('custom.resources')}>
          <div className={css.fieldHead}>
            <h4>{t('custom.resources')}</h4>
            <FilePicker label={t('custom.attachments')} multiple active={activity === 'attachments'} busy={busy} locked={saving}
              buttonRef={attachmentTrigger} onFiles={attachFiles} />
          </div>
          {resources.length === 0
            ? <p className={css.note}>{t('custom.resourcesHint')}</p>
            : <ul className={css.resourceList}>{resources.map(([path, value]) => <ResourceItem key={path} path={path} value={value}
              busy={busy} buttons={resourceButtons} removeLabel={t('custom.removeAttachment')} onRemove={removeResource} />)}</ul>}
        </section>
      </>}
      {waitingForImport && <div className={css.feedback}>
        {errorText && <p className={css.error} role="alert" tabIndex={0}>{errorText}</p>}
      </div>}
      {needsReview && <ConflictReview t={t} areaRef={reviewArea} triggerRef={reviewTrigger} busy={busy}
        reading={activity === 'review'} onRead={refreshReview} exists={latest !== undefined}
        keepLabel={t(draft.slug && latest === undefined ? 'custom.continueAsNew' : 'custom.keepDraft')} onContinue={continueReview}>
        {reviewContent()}
      </ConflictReview>}
    </form>
    {discarding && <DiscardConfirm t={t} keep={keepEditing} discard={props.onClose} />}
  </Modal>
}

/** Confirm permanent deletion of a personal expert.
 * @param props Expert name, pending state, failure and the two outcomes.
 * @returns The shared destructive confirmation.
 */
export function CustomDeleteDialog(props: {
  readonly name: string
  readonly busy: boolean
  readonly error: string | null
  readonly t: TranslateNS<'agency'>
  readonly close: () => void
  readonly confirm: () => void
}) {
  const { t } = props
  return <LibraryConfirm closeLabel={t('dialog.close')} title={t('custom.deleteTitle')} description={t('custom.deleteHint')}
    busy={props.busy} error={props.error} cancelLabel={t('custom.cancel')} confirmLabel={t('custom.delete')} danger
    close={props.close} confirm={props.confirm}><p>{props.name}</p></LibraryConfirm>
}
