/* oxlint-disable -- Imported community source keeps its upstream style. */
import { teamText } from './team-i18n.ts';
import type { ExpertSummary } from './expert-contract.ts';
import type { LocaleId } from './i18n.ts';
import { localizedExpertName } from './names.ts';
import { teamCollaboration } from './team-collaboration.ts';
import { effectiveCoordinator, executableTeamSchema, findTeamMember, teamHasPinnedMembers, type ExpertTeam, } from './team-contract.ts';
import { ExpertError } from './expert-error.ts';
interface PreparedMember {
    slug: string;
    name: string;
    prompt: string;
    sha256: string;
    persona: string;
}
/** 团队任务的 Unicode 码点上限。团队简报要放下多名成员的目标和路径，所以大于单专家的 2000。长度同样挡不住未转义引号。 */
export const TEAM_TASK_MAX_CHARS = 20000;
/**
 * Freeze the roster and submit each prepared assignment to Agent Team.
 * @param args - immutable task inputs, instruction reader and native dispatch callback.
 * @returns Coordinator instructions and dispatch acknowledgements in roster order.
 */
export async function dispatchTeamMembers(args: {
    team: ExpertTeam;
    experts: readonly ExpertSummary[];
    enabled: readonly string[];
    task: string;
    revision: number;
    locale?: LocaleId;
    signal?: AbortSignal;
    readPersona(expert: ExpertSummary): Promise<string>;
    dispatch(member: PreparedMember): Promise<void>;
}) {
    const tx = (key: string, values?: readonly unknown[]) => teamText(args.locale ?? 'zh', key, values);

    const team = structuredClone(executableTeamSchema.parse(args.team));
    const experts = structuredClone(args.experts).map(expert => ({ ...expert, name: localizedExpertName(expert, args.locale ?? 'zh') }));
    const task = args.task.trim();
    if (!task || Array.from(task).length > TEAM_TASK_MAX_CHARS)
        throw new ExpertError(tx("团队任务必须为 1～{0} 字。请压缩为摘要（目标、约束和文件路径）后重试，不要粘贴源码。", [TEAM_TASK_MAX_CHARS]), 'EXPERT_LIMIT_REACHED');
    args.signal?.throwIfAborted();
    const roster: Pick<ExpertTeam, 'members'> = team;
    if (!teamHasPinnedMembers(roster))
        throw new ExpertError(tx("团队成员需要重新选择并保存。"), 'EXPERT_INVALID_INPUT');
    const selected = roster.members.map((member) => {
        const expert = findTeamMember(team, experts, member.expertSlug);
        if (!expert || !args.enabled.includes(expert.slug))
            throw new ExpertError(tx("团队成员不存在、冲突或已停用，请修复后重新召唤。"), 'EXPERT_NOT_FOUND');
        return { member, sha256: member.expertSha256, expert: { ...expert, packageVersion: member.expertVersion, packageSha256: member.expertSha256 } };
    });
    const collaboration = teamCollaboration(team, args.locale);
    const members: ({
        expert: string;
        slug: string;
    } & ({ status: 'started' } | { status: 'failed'; error: string }))[] = Array(selected.length);
    const prepared = await Promise.all(selected.map(async ({ member, expert, sha256 }, current) => {
        try {
            const persona = await args.readPersona(expert);
            args.signal?.throwIfAborted();
            return {
                slug: expert.slug,
                name: expert.name,
                sha256,
                persona,
                prompt: [
                    tx("专家团：{0}\n共同目标：{1}\n共同约束：{2}", [team.name, team.goal, team.constraints]),
                    tx("任务简报：\n{0}", [task]),
                    tx("共同交付要求：{0}", [team.deliveryRequirements]),
                    tx("职责边界：\n{0}", [selected.map((peer) => `${peer.expert.name}（${peer.expert.slug}）：${peer.member.duty}`).join('\n')]),
                    tx("你的分工：{0}\n{1}", [member.duty, member.instructions]),
                    tx("本次为独立并行分析，不得假设已经收到其他成员的结果。需要交叉核验的事项交给主理人，不自行召唤其他专家或启动新一轮。"),
                    tx("回传格式：\n{0}", [collaboration.memberOutput.join('\n')]),
                    tx("验收重点：\n{0}", [collaboration.reviewChecklist.join('\n')]),
                ].join('\n\n'),
            };
        }
        catch (cause) {
            args.signal?.throwIfAborted();
            members[current] = {
                expert: expert.name,
                slug: expert.slug,
                status: 'failed',
                error: cause instanceof Error ? cause.message : tx("身份读取失败"),
            };
            return undefined;
        }
    }));
    args.signal?.throwIfAborted();
    let index = 0;
    await Promise.all(Array.from({ length: Math.min(4, prepared.length) }, async () => {
        while (index < prepared.length) {
            if (args.signal?.aborted) return;
            const current = index++;
            const member = prepared[current];
            if (!member)
                continue;
            try {
                await args.dispatch(member);
                members[current] = {
                    expert: member.name,
                    slug: member.slug,
                    status: 'started',
                };
            }
            catch (cause) {
                if (args.signal?.aborted) return;
                members[current] = {
                    expert: member.name,
                    slug: member.slug,
                    status: 'failed',
                    error: cause instanceof Error ? cause.message : tx("成员启动失败"),
                };
            }
        }
    }));
    args.signal?.throwIfAborted();
    return {
        team,
        revision: args.revision,
        coordinator: effectiveCoordinator(team, args.locale),
        members,
        collaboration,
    };
}
