import { useTeamLocale } from './team-locale.ts';
import { teamText, type TeamLocale } from '../team-i18n.ts';
import { LibraryConfirm } from './library-ui.tsx';
import { Modal } from './plugin-ui.ts';
import React from 'react';
import { IconUsers, IconUser, IconFileText, IconChevronDown, IconPlus, IconArrowRight, IconBulb, IconCopy, IconSend, IconSearch, IconEye, IconCheck, IconTrash, IconRefresh, IconGripVertical, } from '@tabler/icons-react/dist/esm/tabler-icons-react.mjs';
export { IconUsers, IconUser, IconFileText, IconChevronDown, IconPlus, IconArrowRight, IconBulb, IconCopy, IconSend, IconSearch, IconEye, IconCheck, IconTrash, IconRefresh, IconGripVertical, };
import type { ExpertSummary } from '../expert-contract.ts';
import { teamHasPinnedMembers, type ExpertTeam, type TeamInput, type TeamSnapshot } from '../team-contract.ts';
import type { ExpertClientState } from './client-state.ts';
import { deepEqualJson } from '@deepseek-ai/dsh-util-values';
import { EXPERT_AVATAR_URLS } from './avatars.ts';
import { expertAvatarIndexForDivision } from './index.ts';
export function Avatar({ expert, size = 40, }: {
    expert?: ExpertSummary;
    size?: number;
}) {
    return (<img className="agt-avatar" src={EXPERT_AVATAR_URLS[expert?.custom
            ? (expert.avatar ?? 0)
            : expert
                ? expertAvatarIndexForDivision(expert.slug, expert.division)
                : 0]} width={size} height={size} alt=""/>);
}
export function TeamAvatars({ team, experts, large = false, }: {
    team: TeamInput;
    experts: readonly ExpertSummary[];
    large?: boolean;
}) {
    return (<div className={`agt-stack ${large ? 'agt-stack-large' : ''}`} aria-hidden="true">
      {team.members.slice(0, 3).map((member) => (<Avatar key={member.expertSlug} expert={experts.find((e) => e.slug === member.expertSlug)} size={large ? 80 : 54}/>))}
    </div>);
}
/** 专家团弹窗的键盘层级和焦点恢复由原生 Modal 管理。 */
export function TeamDialog({ title, children, close, footer, className = '', }: {
    title: string;
    children: React.ReactNode;
    close(): void;
    footer?: React.ReactNode;
    className?: string;
}) {
    const { tx } = useTeamLocale();
    const editor = className === 'agt-editor';
    const modalClass = [
        editor ? 'agt-editor-modal' : '',
        className === 'agt-picker' ? 'agt-picker' : '',
        className === 'agt-detail' ? 'agt-detail' : '',
    ].filter(Boolean).join(' ');
    return (
        <Modal
            className={modalClass}
            contentClassName={className === 'agt-detail' ? 'agt-detail-content' : className === 'agt-editor' ? 'agt-editor-content' : undefined}
            title={title}
            open
            closeLabel={tx("关闭")}
            onClose={close}
            footer={footer}
        >
            <div className={`agt-dialog ${className}`}>{children}</div>
        </Modal>
    );
}
export function TeamConfirm({ title, description, children, label, onCancel, onConfirm, busy = false, cancelLabel, error, danger = false, }: {
    cancelLabel?: string;
    title: string;
    description?: string;
    children?: React.ReactNode;
    label: string;
    onCancel(): void;
    onConfirm(): void;
    busy?: boolean;
    error?: string;
    danger?: boolean;
}) {
    const { tx } = useTeamLocale();
    return (<LibraryConfirm title={title} description={description} busy={busy} error={error} danger={danger} cancelLabel={cancelLabel ?? tx("取消")} confirmLabel={label} pendingLabel={tx("正在处理…")} close={onCancel} confirm={onConfirm}>
      {children}
    </LibraryConfirm>);
}
export function MemberList({ team, experts, }: {
    team: TeamInput;
    experts: readonly ExpertSummary[];
}) {
    const { locale, tx } = useTeamLocale();

    return (<ul className="agt-member-list">
      {team.members.map((member) => {
        const expert = experts.find((e) => e.slug === member.expertSlug);
        return (<li key={member.expertSlug}>
          <Avatar expert={expert} size={40}/>
          <span>
            <strong>{(locale === 'en' ? expert?.nameEn : expert?.name) ?? tx("成员已失效")}</strong>
            <small>{member.duty}</small>
          </span>
        </li>);
      })}
    </ul>);
}
export const teamIssue = (team: ExpertTeam, experts: readonly ExpertSummary[], enabled: readonly string[]): string | undefined => {
    if (team.members.some((m) => !experts.some((e) => e.slug === m.expertSlug && !e.conflict)))
        return "成员失效，需替换";
    if (!teamHasPinnedMembers(team))
        return "团队成员需要重新选择并保存。";
    if (team.members.some((m) => !enabled.includes(m.expertSlug)))
        return "有成员未启用";
    return undefined;
};

/** Verify that the confirmation still describes this team and its enabled members. */
export function teamReviewIsCurrent(team: ExpertTeam, reviewed: TeamSnapshot, current: TeamSnapshot): boolean {
    return reviewed.revision === current.revision
        && deepEqualJson(team, current.teams.find(value => value.id === team.id) ?? null)
        && reviewed.enabledTeams.includes(team.id) === current.enabledTeams.includes(team.id)
        && team.members.every(member => reviewed.enabledExperts.includes(member.expertSlug) === current.enabledExperts.includes(member.expertSlug));
}

/** Resolve the enabled team against the live catalogs immediately before editing the draft. */
export function teamForDraft(cache: ExpertClientState, id: string, locale: TeamLocale): ExpertTeam {
    const current = cache.teams.getSnapshot();
    const selected = current?.teams.find(team => team.id === id);
    if (current && selected && current.enabledTeams.includes(id)
        && !teamIssue(selected, cache.catalog.getSnapshot().experts, current.enabledExperts)) return selected;
    throw new Error(teamText(locale, "团队已停用或成员失效，请修复后再发送。"));
}
