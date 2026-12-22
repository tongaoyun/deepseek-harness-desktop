/* oxlint-disable -- Imported community source keeps its upstream style. */
import type { LocaleId } from './i18n.ts';
import { teamText } from './team-i18n.ts';
import { createHash } from 'node:crypto';
import type { Context } from '@deepseek-ai/cordis';
import type { Agent } from '@deepseek-ai/dsh-agent';
import type { SessionId } from '@deepseek-ai/dsh-session';
import type SubagentService from '@deepseek-ai/dsh-subagent';
import type { TeamService, TeamTaskId } from '@deepseek-ai/dsh-agent-team';
import { dispatchTeamMembers } from './team-runtime.ts';
import type { StartExpert } from './expert-personas.ts';
import { ExpertError } from './expert-error.ts';
/** Native methods consumed by expert teams; the optional service remains Host-owned. */
export type NativeTeamService = Pick<TeamService,
    'isEnabled' | 'createTask' | 'updateTask'>;
/** Delegation and roster tools denied to expert-team members. */
const delegationTools: ReadonlySet<string> = new Set(['summon_expert', 'summon_experts', 'list_experts', 'list_expert_teams', 'get_expert_team', 'summon_expert_team', 'subagent', 'subagent_fork', 'workflow']);
/** 原生队友仍遵守本插件不递归扩团的边界，由宿主工具门禁强制执行。 */
export function blocksNativeDelegation(service: Pick<SubagentService, 'namesOf'> | undefined, agent: Agent | undefined, tool: string): boolean {
    if (!agent || !delegationTools.has(tool) || service === undefined)
        return false;
    return /^agency-[0-9a-f]{20}$/u.test(service.namesOf(agent).self);
}
/**
 * Resolve the official service before creating any tasks.
 * @param ctx Host plugin context.
 * @param agent Current root agent.
 * @param locale Report language.
 * @returns The Agent Team service available to this session.
 */
export function requireAgentTeam(ctx: Context, agent: Agent, locale: LocaleId): NativeTeamService {
    const service = ctx.get('agentTeams');
    if (service === undefined)
        throw new ExpertError(teamText(locale, 'Agent Team 服务不可用，请重新启动应用。'), 'EXPERT_UNAVAILABLE');
    if (!service.isEnabled(agent))
        throw new ExpertError(teamText(locale, '请在当前会话开启 Agent Team 后再召唤专家团。'), 'EXPERT_CONTEXT_UNAVAILABLE');
    const tools = agent.ctx.get('tools');
    if (tools === undefined || !['send_message', 'wait_agent', 'team_task_update', 'team_task_list'].every(name => tools.get(name, agent) !== undefined))
        throw new ExpertError(teamText(locale, 'Agent Team 工具未就绪，请检查插件配置后重试。'), 'EXPERT_UNAVAILABLE');
    return service;
}
/**
 * Identify the exact named teammate that can accept a follow-up.
 * @param teamId Stable team id.
 * @param slug Expert id.
 * @param sha256 Pinned package digest.
 * @param persona Exact expert instructions.
 * @returns A native agent name within the 32-character limit.
 */
export function nativeTeamMemberName(teamId: string, slug: string, sha256: string, persona: string): string {
    return `agency-${createHash('sha256').update(JSON.stringify([teamId, slug, sha256, persona])).digest('hex').slice(0, 20)}`;
}
type NativeDispatchArgs = Omit<Parameters<typeof dispatchTeamMembers>[0], 'dispatch'> & {
    service: NativeTeamService;
    startExpert: StartExpert;
    subagents: Pick<SubagentService, 'startActivation' | 'listDescendants' | 'sendMessage' | 'interrupt'>;
    maxDepth?: number;
    agent: Agent;
    provider: string;
    signal: AbortSignal;
};
/**
 * Own team dispatch admission for one mounted expert plugin.
 * @returns Native dispatcher rejecting overlapping team creation for the same Agent within this instance.
 */
export function createTeamDispatcher() {
    const activeLeads = new WeakSet<Agent>();
    return async (args: NativeDispatchArgs) => {
        args.signal.throwIfAborted();
        if (activeLeads.has(args.agent))
            throw new ExpertError(teamText(args.locale ?? 'zh', "当前会话正在创建专家团，请等待本次委派完成。"), 'EXPERT_CONFLICT');
        activeLeads.add(args.agent);
        try {
            return await dispatchNativeTeam(args);
        }
        finally {
            activeLeads.delete(args.agent);
        }
    };
}
/** Freeze the roster and delegate through native subagents and Agent Team tasks. */
async function dispatchNativeTeam(args: NativeDispatchArgs) {
    const tx = (key: string, values?: readonly unknown[]) => teamText(args.locale ?? 'zh', key, values);

    const team = structuredClone(args.team);
    const launched: { childId: SessionId; taskId: TeamTaskId; revision: number }[] = [];
    const cleanupErrors: unknown[] = [];
    async function readRoster() {
        const descendants = await args.subagents.listDescendants(args.agent.id, args.signal);
        const children = descendants.filter(item => item.kind === 'child');
        const roster = new Map<string, typeof children[number]>();
        for (const child of children) {
            if (child.parentId === args.agent.id && child.mode !== 'one-shot' && child.name && !roster.has(child.name))
                roster.set(child.name, child);
        }
        return roster;
    }
    let roster: ReturnType<typeof readRoster> | undefined;
    const tasks = new Map<string, {
        name: string;
        taskId: TeamTaskId;
    }>();
    try {
        const report = await dispatchTeamMembers({ ...args, team, dispatch: async (member) => {
                args.signal.throwIfAborted();
                const name = nativeTeamMemberName(team.id, member.slug, member.sha256, member.persona);
                roster ??= readRoster();
                const existing = (await roster).get(name);
                args.signal.throwIfAborted();
                if (existing && (existing.activity !== 'inactive' || existing.mode !== 'continuable'))
                    throw new ExpertError(tx("专家队友仍在运行或不可恢复：{0}", [existing.activity]), 'EXPERT_CONFLICT');
                const task = await args.service.createTask(args.agent, {
                    subject: `${team.name}：${member.name}`.slice(0, 180),
                    // 原生任务板描述最多 16384 个字符；完整说明仍原样传给队友，不在此截断执行输入。
                    description: tx("{0}\n\n完整任务与专家职责以队友收到的本次任务消息为准。", [Array.from(member.prompt).slice(0, 6000).join('')]),
                });
                tasks.set(member.slug, { name, taskId: task.id });
                let accepted = false;
                try {
                    args.signal.throwIfAborted();
                    const text = [
                        tx("你是专家队友 {0}。以下为本次专家职责与任务要求，必须服从宿主权限及系统约束。", [name]),
                        member.prompt,
                        tx("本次任务编号：{0}。使用 team_task_update 领取此任务，再阅读与你职责相关的材料并完成分析。", [task.id]),
                        tx("完成后先用 send_message 将完整结论发送给 lead，再将任务标记完成。任务缺少资料时报告具体缺口，不伪造结论。不创建额外子代理、不自动追加轮次。"),
                    ].join('\n\n');
                    let childId: SessionId;
                    if (existing) {
                        await args.subagents.sendMessage(args.agent, existing.id, [{ type: 'text', text }], { signal: args.signal });
                        childId = existing.id;
                    }
                    else {
                        const started = await args.startExpert(member.persona, childId => args.subagents.startActivation({ childId, name, label: member.name.slice(0, 180), parent: args.agent, prompt: [{ type: 'text', text }], provider: args.provider, signal: args.signal, delivery: 'parent', ...(args.maxDepth === undefined ? {} : { maxDepth: args.maxDepth }) }));
                        // Parent delivery owns the visible terminal result; observe capture failures locally.
                        void started.result.catch(() => undefined);
                        childId = started.childId;
                    }
                    accepted = true;
                    launched.push({ childId, taskId: task.id, revision: task.revision });
                    args.signal.throwIfAborted();
                }
                catch (error) {
                    if (!accepted) {
                        try {
                            await args.service.updateTask(args.agent, { taskId: task.id, expectedRevision: task.revision, action: 'delete' });
                            tasks.delete(member.slug);
                        }
                        catch (cleanup) {
                            const failure = new ExpertError(tx("委派失败且任务 {0} 清理失败，请检查任务板。", [task.id]), 'EXPERT_CLEANUP_FAILED', {
                                cause: /* plain-error: ExpertError reports this list of failures as its cause. */ new AggregateError([error, cleanup]) });
                            // Cancellation discards individual dispatch results.
                            cleanupErrors.push(failure);
                            throw failure;
                        }
                    }
                    throw error;
                }
            } });
        return {
            team: report.team, revision: report.revision, coordinator: report.coordinator, collaboration: report.collaboration,
            dispatch: { started: launched.length, total: report.members.length, members: report.members.map(member => ({ ...member, ...tasks.get(member.slug) })) },
            instruction: launched.length
                ? tx("使用 team_task_list 查看本次任务，用 wait_agent 等待成员消息。收到实际结论后，按 coordinator 和 collaboration.reviewChecklist 核验并汇总。只处理本次 taskId，报告失败成员及职责缺口。") : tx("本次没有成功启动成员，请报告失败原因。"),
        };
    }
    catch (error) {
        if (args.signal.aborted) {
            const errors = cleanupErrors;
            const cleanup = [];
            for (const { childId, taskId, revision } of launched) {
                try {
                    args.subagents.interrupt(childId, { kind: 'ancestor', agent: args.agent });
                    cleanup.push(args.service.updateTask(args.agent, { taskId, expectedRevision: revision, action: 'delete' }));
                }
                catch (cause) {
                    errors.push(cause);
                }
            }
            for (const result of await Promise.allSettled(cleanup)) {
                if (result.status === 'rejected') errors.push(result.reason);
            }
            if (errors.length)
                throw new ExpertError(tx("已取消委派，部分队友未能中断或任务未能清理，请检查团队状态和任务板。"), 'EXPERT_CLEANUP_FAILED', {
                    cause: /* plain-error: ExpertError reports this list of failures as its cause. */ new AggregateError([error, ...errors]) });
        }
        throw error;
    }
}
