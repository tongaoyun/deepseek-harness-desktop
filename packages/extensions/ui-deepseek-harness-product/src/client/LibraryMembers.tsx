/** Explicit team membership managed with native dialogs and the existing library transport. */
import { type ChangeEvent, useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Button, IconCheckOutlineRegular, IconChevronDownOutlineRegular, IconEllipsisOutlineRegular, IconSearchOutlineRegular, IconUserOutlineRegular, IconUsersOutlineRegular, Input, Menu, Modal, SegmentedControl, Tooltip, focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { LibrarySchema, LibraryMemberPageSchema, LibraryCandidateSchema, LibraryCandidatePageSchema, type Library, type LibraryMember } from '@deepseek-harness/product/library'
import { z } from 'zod'
import { productFailure } from '@deepseek-harness/product/errors'
import type { LibraryText } from './library-data.ts'
import { readLibrary, useLibraryRequests } from './library-data.ts'
import { useResultFocus } from './useResultFocus.ts'
import { useSearchText } from './useSearchText.ts'
import { productErrorMessage } from './product-errors.ts'
import { LibraryPagination } from './LibraryPagination.tsx'
import { LibraryItemButton } from './LibraryItemButton.tsx'
import css from '../DeepSeekHarnessProduct.module.css'

const ROLE_LABELS = { OWNER: 'libraryOwner', EDITOR: 'libraryEditor', VIEWER: 'libraryViewer' } as const
const SUBJECT_LABELS = { EMPLOYEE: 'libraryEmployee', DEPARTMENT: 'libraryDepartment', COMPANY: 'libraryCompany' } as const

type MemberAction = { readonly kind: 'invite' | 'transfer' }
  | { readonly kind: 'access' | 'remove'; readonly subjectType: LibraryMember['subjectType']; readonly subjectId: string }

/** Native access menu closes unchanged choices without submitting or refreshing. */
function MemberAccess({ value, label, locked, pending = false, t, onChange }: {
  readonly value: 'EDITOR' | 'VIEWER'
  readonly label: string
  readonly locked: boolean
  readonly pending?: boolean
  readonly t: LibraryText
  readonly onChange: (value: 'EDITOR' | 'VIEWER') => void
}): ReactNode {
  const [open, setOpen] = useState(false)
  const closeMenu = useCallback(() => { setOpen(false) }, [])
  const selectRole = useCallback((id: string) => {
    if (locked || (id !== 'VIEWER' && id !== 'EDITOR')) return
    setOpen(false)
    if (id !== value) onChange(id)
  }, [locked, onChange, value])
  const toggleMenu = useCallback(() => { if (!locked) setOpen(!open) }, [locked, open])
  return <Menu portal align="end" open={open} onClose={closeMenu} selectedId={value}
    items={[{ id: 'VIEWER', label: t('libraryViewer') }, { id: 'EDITOR', label: t('libraryEditor') }]}
    onSelect={selectRole} anchor={<Button variant="ghost" size="sm" aria-label={label} aria-description={t(value === 'EDITOR' ? 'libraryEditor' : 'libraryViewer')} aria-haspopup="menu" aria-expanded={open}
      aria-disabled={locked} aria-busy={pending} onClick={toggleMenu}>
      {t(value === 'EDITOR' ? 'libraryEditor' : 'libraryViewer')}<IconChevronDownOutlineRegular size={14} />
    </Button>} />
}

function MemberActions({ member, role, locked, mutation, t, write }: {
  readonly member: LibraryMember
  readonly role: 'EDITOR' | 'VIEWER'
  readonly locked: boolean
  readonly mutation: MemberAction | undefined
  readonly t: LibraryText
  readonly write: (method: string, payload: Readonly<Record<string, unknown>>, action: MemberAction) => Promise<void>
}) {
  const { subjectType, subjectId } = member
  const changeRole = useCallback((value: 'EDITOR' | 'VIEWER') => {
    void write('library.members.save', { subjectType, subjectId, role: value }, { kind: 'access', subjectType, subjectId })
  }, [subjectId, subjectType, write])
  const [confirming, setConfirming] = useState(false)
  const requestRemoval = useCallback(() => { if (!locked) setConfirming(true) }, [locked])
  const cancelRemoval = useCallback(() => { setConfirming(false) }, [])
  const remove = useCallback(() => {
    setConfirming(false)
    void write('library.members.remove', { subjectType, subjectId }, { kind: 'remove', subjectType, subjectId })
  }, [subjectId, subjectType, write])
  const active = mutation && 'subjectType' in mutation && mutation.subjectType === subjectType && mutation.subjectId === subjectId
  return <>
    <MemberAccess value={role} label={`${t('libraryMemberRole')}: ${member.name}`} locked={locked} t={t}
      pending={Boolean(active && mutation.kind === 'access')} onChange={changeRole} />
    <Button variant="ghost" size="sm" aria-label={`${t('libraryMemberRemove')}: ${member.name}`} aria-disabled={locked}
      aria-busy={Boolean(active && mutation.kind === 'remove')} onClick={requestRemoval}>{t('libraryMemberRemove')}</Button>
    {confirming && <Modal open title={t('libraryMemberRemoveTitle')} closeLabel={t('close')} onClose={cancelRemoval}
      className={`${css.detailModal} ${css.libraryModal} ${css.libraryDialog}`} contentClassName={css.detailModalContent as string}
      footer={<>
        <Button variant="outline" onClick={cancelRemoval}>{t('cancel')}</Button>
        <Button variant="primary" onClick={remove}>{t('libraryMemberRemove')}</Button>
      </>}>
      <p>{t('libraryMemberRemoveConfirm').replace('{name}', member.name)}</p>
    </Modal>}
  </>
}

/**
 * @param props Current team, localized labels, version reconciliation, confirmed writes and close action.
 * @returns One native modal for team access; removed action focus returns to search or the visible subject tab.
 */
export function LibraryMembers({ library, t, onClose, onChanged, onConfirmed }: {
  readonly library: Library
  readonly t: LibraryText
  readonly onClose: () => void
  readonly onChanged: (library: Library) => void
  readonly onConfirmed?: (library: Library) => Library
}): ReactNode {
  const request = useLibraryRequests()
  const subjectsId = useId()
  const [current, setCurrent] = useState(library)
  const [moreOpen, setMoreOpen] = useState(false)
  const moreTrigger = useRef<HTMLButtonElement>(null)
  const [mode, setMode] = useState<'members' | 'transfer'>('members')
  const [query, setQuery] = useState(''), [page, setPage] = useState(1)
  const [members, setMembers] = useState<z.infer<typeof LibraryMemberPageSchema>>()
  const [revision, setRevision] = useState(0), [pending, setPending] = useState(true)
  const [readError, setReadError] = useState<unknown>(), [writeError, setWriteError] = useState<unknown>()
  const conflict = writeError !== undefined && productFailure(writeError).code === 'LIBRARY_CONFLICT'
  const [type, setType] = useState<LibraryMember['subjectType']>('EMPLOYEE')
  const [candidates, setCandidates] = useState<readonly z.infer<typeof LibraryCandidateSchema>[]>()
  const [candidatePages, setCandidatePages] = useState(0), [candidatePage, setCandidatePage] = useState(1)
  const [selected, setSelected] = useState<z.infer<typeof LibraryCandidateSchema>>()
  const subject = selected?.id ?? ''
  const [role, setRole] = useState<'EDITOR' | 'VIEWER'>('VIEWER')
  const [mutation, setMutation] = useState<MemberAction>()
  const busy = mutation !== undefined
  const writing = useRef<AbortController>(undefined)
  const reading = useRef<AbortController>(undefined)
  const root = useRef<HTMLDivElement>(null), search = useRef<HTMLInputElement>(null)
  const area = useRef<HTMLElement | null>(null)
  const captureResult = useResultFocus(area, () => {
    const input = search.current
    const target = input && !input.closest('[hidden]') ? input
      : root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
    if (target) focusWithoutRing(target, { preventScroll: true })
  })
  const capture = useCallback(() => { area.current = root.current?.closest<HTMLElement>('[role="dialog"]') ?? null; captureResult() }, [captureResult])
  const owner = current.role === 'OWNER'
  const { applied: appliedQuery, change: changeSearch, compositionProps } = useSearchText({
    query, scope: `${mode}/${type}`, onQuery: setQuery, onSettle: () => {
      setPending(true)
      if (!owner && mode === 'members') setPage(1)
      else setCandidatePage(1)
    } })
  useEffect(() => () => { writing.current?.abort() }, [])
  useEffect(() => {
    const controller = new AbortController()
    reading.current = controller; setPending(true)
    const read = async () => {
      const received = await readLibrary(request, library.id, controller.signal)
      controller.signal.throwIfAborted()
      const meta = onConfirmed ? onConfirmed(received) : received
      capture(); setCurrent(meta)
      if (meta.role !== 'OWNER' && mode !== 'members') { setMode('members'); return }
      const needMembers = mode === 'members'
      const needCandidates = meta.role === 'OWNER' && (type !== 'COMPANY' || mode === 'transfer')
      const [memberPage, candidateRes] = await Promise.all([
        needMembers
          ? request('library.members.list', {
            libraryId: library.id, query: meta.role === 'OWNER' ? '' : appliedQuery, page, size: 20,
          }, controller.signal).then(value => LibraryMemberPageSchema.parse(value))
          : Promise.resolve(undefined),
        needCandidates
          ? request(type === 'DEPARTMENT' && mode !== 'transfer'
            ? 'library.memberOptions.departments' : 'library.memberOptions.employees',
          type === 'DEPARTMENT' && mode !== 'transfer' ? {} : { query: appliedQuery, page: candidatePage, size: 20 }, controller.signal)
            .then(value => type === 'DEPARTMENT' && mode !== 'transfer'
              ? { data: z.array(LibraryCandidateSchema).parse(value), totalPages: 1 }
              : LibraryCandidatePageSchema.parse(value))
          : Promise.resolve(undefined),
      ])
      controller.signal.throwIfAborted()
      if (memberPage !== undefined) {
        if (page > Math.max(1, memberPage.totalPages)) { setPage(Math.max(1, memberPage.totalPages)); return }
        capture(); setMembers(memberPage)
      }
      if (candidateRes !== undefined) {
        if (candidatePage > Math.max(1, candidateRes.totalPages)) { setCandidatePage(Math.max(1, candidateRes.totalPages)); return }
        capture(); setCandidates(candidateRes.data); setCandidatePages(candidateRes.totalPages)
      }
      controller.signal.throwIfAborted()
      capture(); setReadError(undefined); setWriteError(undefined)
    }
    void read().catch((error: unknown) => { if (!controller.signal.aborted) setReadError(error) })
      .finally(() => { if (reading.current === controller) reading.current = undefined; if (!controller.signal.aborted) setPending(false) })
    return () => { controller.abort(); if (reading.current === controller) reading.current = undefined }
  }, [request, library.id, mode, appliedQuery, page, revision, type, candidatePage, capture, onConfirmed])
  const changeMode = useCallback((next: typeof mode) => {
    if (writing.current) return
    capture(); setPending(true); setMode(next); setSelected(undefined); setType('EMPLOYEE'); setCandidates(undefined); setCandidatePages(0)
    setQuery(''); setCandidatePage(1); setReadError(undefined); setWriteError(undefined)
  }, [capture, mode])
  const write = useCallback(async (method: string, payload: Readonly<Record<string, unknown>>, action: MemberAction) => {
    if (writing.current || reading.current || pending || readError !== undefined || conflict || !owner) return
    const controller = new AbortController(); writing.current = controller; setMutation(action)
    try {
      const next = LibrarySchema.parse(await request(method, {
        libraryId: current.id, version: current.version, ...payload,
      }, controller.signal))
      controller.signal.throwIfAborted()
      capture(); setCurrent(next); setWriteError(undefined); setPending(true); setMode('members'); setRevision(value => value + 1)
      if (payload.subjectId === selected?.id) setSelected(undefined)
      onChanged(next)
    } catch (error) { if (!controller.signal.aborted) setWriteError(error) }
    finally { if (writing.current === controller) { writing.current = undefined; if (!controller.signal.aborted) setMutation(undefined) } }
  }, [capture, conflict, current, onChanged, owner, pending, readError, request, selected])
  const roleLabel = (value: LibraryMember['role']) =>
    t(ROLE_LABELS[value])
  const candidateItems = candidates?.filter(item => type !== 'EMPLOYEE' || item.id !== current.ownerId)
  const closeDialog = useCallback(() => { if (!writing.current) onClose() }, [onClose])
  const cancel = useCallback(() => {
    if (!writing.current) { if (mode === 'transfer') changeMode('members'); else onClose() }
  }, [changeMode, mode, onClose])
  const transferOwnership = useCallback(() => {
    if (subject) void write('library.owner.transfer', { employeeId: subject }, { kind: 'transfer' })
  }, [subject, write])
  const closeMoreMenu = useCallback(() => { setMoreOpen(false) }, [])
  const startTransfer = useCallback(() => {
    if (moreTrigger.current) focusWithoutRing(moreTrigger.current)
    setMoreOpen(false); changeMode('transfer')
  }, [changeMode])
  const toggleMoreMenu = useCallback(() => { if (!writing.current) setMoreOpen(value => !value) }, [])
  const changeSubjectType = useCallback((value: typeof type) => {
    if (writing.current || value === type) return
    capture(); setPending(true); setType(value); setSelected(undefined); setCandidates(undefined); setCandidatePages(0)
    setQuery(''); setCandidatePage(1); setReadError(undefined)
  }, [capture, type])
  const searchMembers = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    if (!writing.current) changeSearch(event.target.value)
  }, [changeSearch])
  const selectCandidate = useCallback((item: z.infer<typeof LibraryCandidateSchema>) => {
    if (!writing.current && !reading.current && !pending && readError === undefined) setSelected(item)
  }, [pending, readError])
  const changeCandidatePage = useCallback((value: number) => {
    if (!reading.current && !writing.current) setCandidatePage(value)
  }, [])
  const inviteMember = useCallback(() => {
    const id = type === 'COMPANY' ? current.companyId : subject
    if (id) void write('library.members.save', { subjectType: type, subjectId: id, role }, { kind: 'invite' })
  }, [current, role, subject, type, write])
  const changeMemberPage = useCallback((value: number) => {
    if (!reading.current && !writing.current) setPage(value)
  }, [])
  const retryRead = useCallback(() => {
    if (!reading.current && !writing.current) setRevision(value => value + 1)
  }, [])
  return <Modal open title={t(mode === 'transfer' ? 'libraryTransfer' : 'libraryMembers')} closeLabel={t('close')}
    onClose={closeDialog} className={`${css.libraryModal} ${css.libraryMembersModal}`}
    contentClassName={css.detailModalContent as string}
    footer={<>
      <Button variant="outline" aria-disabled={busy} onClick={cancel}>{t(mode === 'members' ? 'close' : 'cancel')}</Button>
      {mode === 'transfer' && owner && <Button variant="primary"
        aria-disabled={busy || pending || readError !== undefined || conflict || !subject} aria-busy={mutation?.kind === 'transfer'}
        onClick={transferOwnership}>
        {t('libraryTransfer')}</Button>}
    </>}>
    <div ref={root} className={css.libraryMemberBody}>
      <div className={css.libraryMemberIntro}>
        <div className={css.libraryMemberContext}>
          <IconUsersOutlineRegular size={16} /><span>{current.name}</span>
          {mode === 'members' && owner && <Menu portal align="end" open={moreOpen} onClose={closeMoreMenu}
            items={[{ id: 'transfer', label: t('libraryTransfer') }]}
            onSelect={startTransfer} anchor={<Tooltip portal label={t('libraryTeamActions')}><Button ref={moreTrigger} variant="ghost" size="sm" aria-label={t('libraryTeamActions')}
              aria-haspopup="menu" aria-expanded={moreOpen} aria-disabled={busy}
              onClick={toggleMoreMenu}>
              <IconEllipsisOutlineRegular size={16} /></Button></Tooltip>} />}
        </div>
        <p className={css.libraryMemberHint}>{t(mode === 'transfer' ? 'libraryTransferHint' : 'libraryMemberAccessHint')}</p>
      </div>
      {mode === 'members' && owner && <div className={css.libraryMemberSubjects} aria-disabled={busy}>
        <SegmentedControl id={subjectsId} label={t('librarySubjectType')} value={type} options={[
          { value: 'EMPLOYEE', label: t('libraryEmployee') }, { value: 'DEPARTMENT', label: t('libraryDepartment') },
          { value: 'COMPANY', label: t('libraryCompany') },
        ]} onChange={changeSubjectType} />
      </div>}
      <div className={css.libraryMemberToolbar} hidden={type !== 'EMPLOYEE' && owner}>
        <Input ref={search} data-modal-autofocus type="search" maxLength={180} icon={<IconSearchOutlineRegular size={16} />}
          aria-label={t('libraryMemberSearch')} placeholder={t('libraryMemberSearch')}
          value={query} readOnly={busy}
          onChange={searchMembers} {...compositionProps} />
      </div>
      {owner && <div className={css.libraryMemberSelection}
        {...(mode === 'members' ? { id: `${subjectsId}-${type}-panel`, role: 'tabpanel', 'aria-labelledby': `${subjectsId}-${type}` } : {})}>
        {type !== 'COMPANY' && <>
          <div role="group" aria-label={t('libraryChooseMember')} aria-busy={pending} className={css.libraryMemberCandidates}>
            {candidates === undefined && pending && <div role="status" aria-label={t('loading')} className={css.libraryMemberSkeleton}>
              <span /><span /><span /><span />
            </div>}
            {candidateItems?.map(item => <LibraryItemButton key={item.id} variant="ghost" aria-pressed={subject === item.id}
              aria-disabled={busy || pending || readError !== undefined} item={item} onActivate={selectCandidate}>
              {type === 'EMPLOYEE' ? <IconUserOutlineRegular size={16} /> : <IconUsersOutlineRegular size={16} />}
              <span>{item.name}</span><IconCheckOutlineRegular size={16} aria-hidden="true" />
            </LibraryItemButton>)}
            {!pending && readError === undefined && candidateItems?.length === 0 && <p>{t('libraryCandidatesEmpty')}</p>}
          </div>
          <LibraryPagination t={t} page={candidatePage} pages={candidatePages} locked={pending || busy}
            className={css.libraryMemberPagination} onChange={changeCandidatePage} />
          <p className={css.libraryMemberSelected} aria-live="polite">{selected ? t('librarySelectedMember').replace('{name}', selected.name) : t('libraryChooseMember')}</p>
        </>}
        {mode !== 'transfer' && <div className={css.libraryMemberAccess}>
          <span>{t('libraryMemberRole')}</span><MemberAccess value={role} label={t('libraryMemberRole')} locked={busy} t={t} onChange={setRole} />
          <Button variant="primary" size="sm" aria-busy={mutation?.kind === 'invite'}
            aria-disabled={busy || pending || readError !== undefined || conflict || !(type === 'COMPANY' ? current.companyId : subject)}
            onClick={inviteMember}>{t('libraryInvite')}</Button>
        </div>}
      </div>}
      <div hidden={mode !== 'members'}>
        <p className={css.libraryMemberCount}>{t('libraryMemberList')}{members ? ` · ${members.totalCount}` : ''}</p>
        <div className={css.libraryMemberRoster}>
          {members === undefined && pending && <div className={css.libraryMemberPlaceholder} aria-label={t('loading')} role="status" />}
          <ul className={css.libraryMembers}>{members?.data.map(member => <li key={`${member.subjectType}:${member.subjectId}`}>
            <div><span>{member.name}</span><small>{t(SUBJECT_LABELS[member.subjectType])}</small></div>
            {owner && member.role !== 'OWNER' ? <MemberActions member={member} role={member.role} t={t} mutation={mutation}
              locked={busy || pending || readError !== undefined || conflict} write={write} /> : <span>{roleLabel(member.role)}</span>}
          </li>)}</ul>
          {members?.data.length === 0 && <p>{t('libraryMembersEmpty')}</p>}
        </div>
        <LibraryPagination t={t} page={page} pages={members?.totalPages ?? 0} locked={pending || busy}
          className={css.libraryMemberPagination} onChange={changeMemberPage} />
      </div>
      <div className={css.libraryMemberFeedback}>
        {(readError !== undefined || writeError !== undefined) && <p role="alert" tabIndex={0} className={css.catalogError}>
          {productErrorMessage(readError ?? writeError, t, readError !== undefined ? 'libraryLoadFailed' : 'saveFailed')}</p>}
        {(readError !== undefined || writeError !== undefined) && <Button variant="ghost" size="sm" aria-disabled={pending || busy} onClick={retryRead}>{t('retry')}</Button>}
      </div>
    </div>
  </Modal>
}
