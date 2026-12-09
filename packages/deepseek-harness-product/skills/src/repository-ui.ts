import { Input, Button as PrimitiveButton, StateDot, IconChevronDownOutlineRegular, focusWithoutRing } from '@deepseek-ai/dsh-client-ui-primitives/client';
import type * as React from 'react';
import { TextArea } from './plugin-ui.ts';
import { useRetryFocus } from './retry-focus.ts';
import type { SkillApi, SkillMethod, SkillInput, SkillOutput, Translate, ModalProps, SourceSelectProps } from './client-types.ts';
import type { DestinationKit, DestinationValue } from './destination-types.ts';
import type { WorkspaceRow } from './core.ts';
import type { InstallSource, Diagnostic, RepositoryRoot, RepositoryDestination } from './types.ts';
type RepoView = SkillOutput<'listRepositories'>['repositories'][number];
type RepoCopy = { installedRoot: RepositoryRoot | null; installedWorkspace?: string; tracked?: boolean; status: string; updateAvailable?: boolean; canRollback?: boolean; canUninstall?: boolean };
type RepoSkill = RepoView['skills'][number];
type CopyTarget = { root?: RepositoryRoot; workspace?: string };
type Feedback = {error?: boolean; payload?: unknown; key?: string; name?: string; text?: string};
type Installation = Feedback & CopyTarget & {id: string; path: string; pending?: boolean; action?: 'install' | 'uninstall'};
type CatalogCopy = { id: string; name: string; installedRoot: RepositoryRoot; installedWorkspace?: string; canUninstall?: boolean };
type RepoReadState = { loading?: boolean; failure?: Feedback };
type RepoModal = {type: 'add' | 'manage'} | {type: 'remove'; repo: RepoView}
  | {type: 'install' | 'uninstall'; repo: RepoView; skill: RepoSkill; copy?: RepoCopy}
  | {type: 'catalog-install'; target: CatalogTarget} | {type: 'catalog-uninstall'; copy: CatalogCopy}
  | (({type: 'detail'; repo: RepoView; skill: RepoSkill; detail?: SkillOutput<'readRepository'>}
    | {type: 'catalog-detail'; target: CatalogTarget; detail?: SkillOutput<'readCatalog'>}
    | {type: 'review' | 'rollback'; repo: RepoView; skill: RepoSkill; copy: RepoCopy; detail?: SkillOutput<'previewUpdate'>}) & RepoReadState);
interface Dependencies {react: typeof React; Modal: React.ComponentType<ModalProps>; SourceSelect: React.ComponentType<SourceSelectProps>; destination: DestinationKit; api: SkillApi; translateError: (t: Translate, error: unknown) => string; getLocale?: () => string | undefined}
import type { CodedError } from "./types.ts";
// 仓库页复用宿主技能面板组件；只在进入页签时读取本地目录缓存。
export const repositoryLocales = {
  zh: {
    "repo.retry": "重试",
    "error.repo.restoreRollbackFailed": "技能替换未恢复，部分文件可能位于原位置。请检查原位置及保留目录，勿重复操作：{path}",
    "repo.catalog.loadMore": "再加载 10 条",
    "repo.catalog.installRefreshWarning": "技能已安装并启用，但列表刷新失败。请重新打开发现页；不要重复安装。",
    "repo.catalog.uninstallRefreshWarning": "技能已移入回收站，但列表刷新失败。请刷新技能列表或重新打开设置页；不要重复卸载。",
    "repo.refreshAfterWriteWarning": "技能文件已变更，但列表刷新失败。请重新打开发现页或设置页；不要重复操作。",
    "repo.addSuccess": "仓库已添加。",
    "repo.addScanWarning": "仓库已添加，但扫描未完成。请在管理仓库中重新检查更新；不要重复添加。",
    "repo.addRefreshWarning": "仓库已添加，但列表刷新失败。请重新打开发现页检查状态；不要重复添加。",
    "repo.removeSuccess": "仓库已移除，已安装的技能保留。",
    "repo.removeRefreshWarning": "仓库已移除，已安装的技能保留，但列表刷新失败。请重新打开发现页；不要重复移除。",
    "repo.installElsewhere": "安装到其他位置", "repo.destinationUnavailable": "原项目未登记或目录不可用，无法管理此副本。请在侧栏重新登记原项目后刷新。", "repo.scope.user": "全局", "repo.scope.project": "项目", "repo.source.dsh": "DSH", "repo.source.agents": "Shared Agent",
    "repo.refreshing": "正在检查更新…", "repo.refreshed": "刷新与更新检查完成", "repo.detailLoading": "正在读取技能说明…", "repo.previewLoading": "正在计算文件变更…",
    "repo.local": "本机", "repo.source": "安装来源", "repo.update": "可更新", "repo.review": "查看更新", "repo.rollback": "恢复上一版", "repo.confirmUpdate": "备份并更新", "repo.confirmRollback": "备份并恢复", "repo.overwrite": "备份本地修改并替换", "repo.modified": "检测到本地修改。替换会覆盖当前文件，原文件将完整备份，可恢复。", "repo.noChanges": "文件内容没有变化。", "repo.added": "新增", "repo.removed": "删除", "repo.modifiedFile": "修改", "repo.updating": "更新中…", "repo.updateProgress": "正在校验、备份并替换，请稍候…", "repo.updateSuccess": "更新完成，已保留上一版备份。", "repo.rollbackSuccess": "已恢复上一版。", "repo.manageUpdate": "管理更新", "error.repo.modified": "存在本地修改，请预览并确认备份后替换。",
    "scope.repositories": "发现技能", "repo.add": "添加仓库", "repo.manage": "管理仓库", "repo.refresh": "刷新并检查更新", "repo.save": "添加并扫描",
    "repo.subsource.github": "GitHub 仓库", "repo.subsource.skillsh": "skills.sh", "repo.subsource.clawhub": "ClawHub", "repo.subsource.popular": "热门下载 Top 100", "repo.catalog.states": "全部状态", "repo.catalog.uninstalled": "未安装", "repo.catalog.searchClawhub": "搜索 ClawHub 技能", "repo.catalog.searchLoading": "正在搜索 ClawHub…", "repo.catalog.searchEmpty": "没有找到匹配的 ClawHub 技能。", "repo.catalog.searchError": "ClawHub 搜索失败，请重试。", "repo.catalog.searchSkillsh": "搜索 skills.sh 技能", "repo.catalog.skillshLoading": "正在搜索 skills.sh…", "repo.catalog.skillshEmpty": "没有找到匹配的 skills.sh 技能。", "repo.catalog.skillshError": "skills.sh 搜索失败，请重试。", "repo.sort.installs": "安装量从高到低", "repo.sort.name": "名称 A-Z", "repo.subsource.catalogNote": "ClawHub 下载量榜 · 最多 100 条，仅对当前显示条目排序", "repo.catalog.empty": "ClawHub 当前没有匹配的技能。", "repo.catalog.loading": "正在加载 ClawHub 榜单…", "repo.catalog.loadError": "ClawHub 榜单加载失败。请检查网络后重试。", "repo.catalog.retry": "重试", "repo.catalog.loadingMore": "正在加载更多…", "repo.catalog.downloads": "下载", "repo.catalog.installs": "安装", "repo.catalog.stars": "星标",
    "repo.hint": "从已订阅的 GitHub 仓库或第三方目录发现技能，安装到用户目录的 DSH skills 或 Shared Agent，或已登记项目的 .dsh/skills。",
    "repo.search": "搜索仓库技能", "repo.all": "全部仓库", "repo.states": "全部状态", "repo.available": "可安装", "repo.installed": "已安装", "repo.conflict": "同名冲突", "repo.invalid": "格式无效", "repo.install": "安装", "repo.detail": "详情",
    "repo.installing": "安装中…", "repo.installProgress": "正在读取并校验技能文件，请稍候…", "repo.installSuccess": "安装成功并已启用，可在对话中用斜杠调用。",
    "repo.installDestination": "安装位置", "repo.rootDsh": "DSH skills", "repo.rootAgents": "Shared Agent", "repo.rootDshHint": "仅供 DSH 使用，路径以当前 DSH_HOME 为准。", "repo.rootExternalHint": "使用该目录的其他 Agent 也能读取此技能。", "repo.installLocationsHint": "用户目录可选 DSH skills 或 Shared Agent；已登记项目仅写入 .dsh/skills。选择器显示实际路径。缺少的目录会在确认安装后创建。不安全的路径不可选。",
    "repo.uninstall": "卸载", "repo.confirmUninstall": "移至回收站", "repo.uninstallHint": "仅将此仓库已跟踪的安装副本移至回收站，包括本地修改。之后可在回收站恢复。", "repo.uninstallExternalWarning": "卸载该技能也会影响使用所选目录的其他 Agent。", "repo.uninstalling": "卸载中…", "repo.uninstallProgress": "正在将已安装的技能移至回收站，请稍候…", "repo.uninstallSuccess": "技能已移至回收站，可在回收站恢复。",
    "repo.empty": "还没有技能仓库，添加一个公开 GitHub 仓库开始。", "repo.noSkills": "没有匹配的技能。可刷新仓库或调整筛选。",
    "repo.url": "仓库地址", "repo.ref": "分支或标签（可选）", "repo.directory": "技能子目录（可选）", "repo.defaultBranch": "留空使用默认分支", "repo.defaultBranchLabel": "默认分支", "repo.directoryHint": "例如 skills，留空扫描整个仓库",
    "repo.remove": "移除仓库", "repo.removeHint": "仅移除仓库订阅，已安装的技能会保留。", "repo.removeConfirm": "确认移除", "repo.cancel": "取消", "repo.close": "关闭", "repo.loading": "处理中…", "repo.success": "操作完成", "repo.installHint": "技能可能包含脚本，请先查看说明并确认信任来源。安装会保留资源文件，不会执行脚本。", "repo.commit": "扫描版本", "repo.notScanned": "尚未扫描", "repo.updated": "上次刷新",
    "error.repo.tooLarge": "仓库归档超过 32 MiB，请选择较小的技能仓库；子目录筛选不会缩小下载量。", "error.repo.installState": "技能文件已保留，但来源状态未确认。请恢复磁盘写入后重新打开仓库页，系统会校验文件并恢复记录。", "error.repo.capacity": "安装来源状态超过 16 MiB。请先清理不需要的回收记录，仍有效的安装副本会保留。",
    "error.repo.invalid": "仓库地址、路径或内容无效，请检查输入及仓库大小。", "error.repo.network": "仓库访问失败，请检查网络或稍后重试。上次列表已保留。", "error.repo.state": "仓库状态文件损坏或无法读取，请保留文件并修复后重试。", "error.repo.conflict": "同名技能已存在或安装失败，本地文件未被覆盖。", "error.repo.enableState": "技能文件已撤销，但启用状态无法写入。请恢复磁盘写入后重试安装。",
  },
  en: {
    "repo.retry": "Retry",
    "error.repo.restoreRollbackFailed": "The skill replacement could not be restored. Some files may be in their original location. Inspect that location and the retained directory before retrying: {path}",
    "repo.catalog.loadMore": "Load 10 more",
    "repo.catalog.installRefreshWarning": "Installed and enabled, but the list could not refresh. Reopen Discover Skills; do not install again.",
    "repo.catalog.uninstallRefreshWarning": "Moved to trash, but the list could not refresh. Refresh the skill list or reopen Settings; do not uninstall again.",
    "repo.refreshAfterWriteWarning": "Skill files changed, but the list could not refresh. Reopen Discover Skills or Settings; do not repeat the operation.",
    "repo.addSuccess": "Repository added.",
    "repo.addScanWarning": "Repository added, but its scan did not finish. Check for updates in Manage repositories; do not add it again.",
    "repo.addRefreshWarning": "Repository added, but the list could not refresh. Reopen Discover Skills to check its status; do not add it again.",
    "repo.removeSuccess": "Repository removed. Installed skills were kept.",
    "repo.removeRefreshWarning": "Repository removed and installed skills kept, but the list could not refresh. Reopen Discover Skills; do not remove it again.",
    "repo.installElsewhere": "Install elsewhere", "repo.destinationUnavailable": "The original project is unregistered or unavailable. Re-register it in the sidebar and refresh to manage this copy.", "repo.scope.user": "Global", "repo.scope.project": "Project", "repo.source.dsh": "DSH", "repo.source.agents": "Shared Agent",
    "repo.refreshing": "Checking updates…", "repo.refreshed": "Refresh and update check completed", "repo.detailLoading": "Loading skill instructions…", "repo.previewLoading": "Calculating file changes…",
    "repo.local": "Local", "repo.source": "Installed from", "repo.update": "Update available", "repo.review": "Review update", "repo.rollback": "Restore previous version", "repo.confirmUpdate": "Back up and update", "repo.confirmRollback": "Back up and restore", "repo.overwrite": "Back up local edits and replace", "repo.modified": "Local edits detected. Replacement overwrites current files and keeps a complete backup for restoration.", "repo.noChanges": "No file changes.", "repo.added": "Added", "repo.removed": "Removed", "repo.modifiedFile": "Modified", "repo.updating": "Updating…", "repo.updateProgress": "Verifying, backing up and replacing files. Please wait…", "repo.updateSuccess": "Updated. Previous version backed up.", "repo.rollbackSuccess": "Previous version restored.", "repo.manageUpdate": "Manage updates", "error.repo.modified": "Local edits detected. Review and confirm replacement with a backup.",
    "scope.repositories": "Discover Skills", "repo.add": "Add repository", "repo.manage": "Manage repositories", "repo.refresh": "Refresh & check updates", "repo.save": "Add and scan",
    "repo.subsource.github": "GitHub Repos", "repo.subsource.skillsh": "skills.sh", "repo.subsource.clawhub": "ClawHub", "repo.subsource.popular": "Top 100 by downloads", "repo.catalog.states": "All statuses", "repo.catalog.uninstalled": "Not installed", "repo.catalog.searchClawhub": "Search ClawHub skills", "repo.catalog.searchLoading": "Searching ClawHub…", "repo.catalog.searchEmpty": "No matching ClawHub skills were found.", "repo.catalog.searchError": "ClawHub search failed. Please retry.", "repo.catalog.searchSkillsh": "Search skills.sh", "repo.catalog.skillshLoading": "Searching skills.sh…", "repo.catalog.skillshEmpty": "No matching skills.sh skills were found.", "repo.catalog.skillshError": "skills.sh search failed. Please retry.", "repo.sort.installs": "Installs: high to low", "repo.sort.name": "Name A–Z", "repo.subsource.catalogNote": "ClawHub download ranking · Up to 100; sort only displayed items", "repo.catalog.empty": "No matching skills were returned by ClawHub.", "repo.catalog.loading": "Loading ClawHub ranking…", "repo.catalog.loadError": "Failed to load the ClawHub ranking. Check your connection and retry.", "repo.catalog.retry": "Retry", "repo.catalog.loadingMore": "Loading more…", "repo.catalog.downloads": "downloads", "repo.catalog.installs": "installs", "repo.catalog.stars": "stars",
    "repo.hint": "Discover skills from subscribed GitHub repositories or community registries, and install them to user DSH skills or Shared Agent, or a registered project's .dsh/skills.",
    "repo.search": "Search repository skills", "repo.all": "All repositories", "repo.states": "All statuses", "repo.available": "Available", "repo.installed": "Installed", "repo.conflict": "Name conflict", "repo.invalid": "Invalid format", "repo.install": "Install", "repo.detail": "Details",
    "repo.installing": "Installing…", "repo.installProgress": "Reading and verifying skill files. Please wait…", "repo.installSuccess": "Installed and enabled. Invoke it from the slash menu.",
    "repo.installDestination": "Installation destination", "repo.rootDsh": "DSH skills", "repo.rootAgents": "Shared Agent", "repo.rootDshHint": "For DSH only. The path uses your current DSH_HOME.", "repo.rootExternalHint": "Other agents using this directory can read this skill too.", "repo.installLocationsHint": "User directories offer DSH skills or Shared Agent; registered projects write only to .dsh/skills. The chooser shows actual paths. Missing directories are created after confirmation. Unsafe paths cannot be selected.",
    "repo.uninstall": "Uninstall", "repo.confirmUninstall": "Move to Trash", "repo.uninstallHint": "Move only this repository’s tracked installed copy, including local edits, to Trash. You can restore it from Trash later.", "repo.uninstallExternalWarning": "Uninstalling this skill also affects other agents that use the selected directory.", "repo.uninstalling": "Uninstalling…", "repo.uninstallProgress": "Moving the installed skill to Trash. Please wait…", "repo.uninstallSuccess": "Skill moved to Trash. You can restore it from Trash.",
    "repo.empty": "No repositories yet. Add a public GitHub repository to get started.", "repo.noSkills": "No matching skills. Refresh the repository or adjust your filters.",
    "repo.url": "Repository URL", "repo.ref": "Branch or tag (optional)", "repo.directory": "Skill subdirectory (optional)", "repo.defaultBranch": "Leave empty for the default branch", "repo.defaultBranchLabel": "default branch", "repo.directoryHint": "For example: skills. Leave empty to scan the repository.",
    "repo.remove": "Remove repository", "repo.removeHint": "This removes the subscription only. Installed skills are kept.", "repo.removeConfirm": "Confirm removal", "repo.cancel": "Cancel", "repo.close": "Close", "repo.loading": "Working…", "repo.success": "Completed", "repo.installHint": "Skills may include scripts. Read the instructions and trust the source before installing. Resources are copied; scripts are not executed.", "repo.commit": "Snapshot version", "repo.notScanned": "Not scanned yet", "repo.updated": "Last refreshed",
    "error.repo.tooLarge": "Repository archive exceeds 32 MiB. Choose a smaller repository; a subdirectory filter does not reduce the download size.", "error.repo.installState": "Skill files were preserved but source tracking could not be saved. Restore disk write access and reopen Repositories to verify files and recover the record.", "error.repo.capacity": "Source tracking exceeds 16 MiB. Remove unneeded Trash records first. Active installation copies are kept.",
    "error.repo.invalid": "Invalid repository URL, path or contents. Check the input and repository size.", "error.repo.network": "Repository request failed. Check your connection or retry later. The previous catalog was kept.", "error.repo.state": "Repository state is corrupt or unreadable. Preserve the file and repair it before retrying.", "error.repo.conflict": "A skill with this name exists or installation failed. Local files were not overwritten.", "error.repo.enableState": "The copied skill was removed because its enabled state could not be saved. Restore disk write access and install again.",
  },
};

const CSS = `
.dssm-subsources{display:flex;align-items:center;gap:6px;margin:0;border-bottom:0.5px solid var(--dsw-alias-border-l1,#3a3a3a);padding-bottom:6px}
.dssm-subsource-btn{padding:5px 12px;border:0.5px solid var(--dsw-alias-border-l2,#494949);background:var(--dsw-alias-bg-layer-1,var(--dsw-alias-interactive-bg-hover,transparent));color:var(--dsw-alias-label-secondary,#b9b9b9);border-radius:var(--dsw-radius-sm,8px);font-size:12px;cursor:pointer;transition:background .15s,color .15s,border-color .15s}
.dssm-subsource-btn:hover{background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-interactive-bg-hover,transparent));color:var(--dsw-alias-label-primary,#eee)}
.dssm-subsource-btn.on{background:var(--dsw-alias-bg-layer-2,var(--dsw-alias-interactive-bg-hover,transparent));color:var(--dsw-alias-label-primary,#eee);border-color:var(--dsw-alias-border-l3,#555);font-weight:600}
.dssm-subsource-btn:focus-visible{outline:2px solid var(--dsw-alias-border-l3,#555);outline-offset:2px}
.dssm-catalog-list{border:0.5px solid var(--dsw-alias-border-l2,#494949);border-radius:var(--dsw-radius-xl,20px);overflow:hidden;background:transparent;margin-bottom:12px}.dssm-filters.dssm-catalog-filters .dssm-search{flex:1 1 160px;min-width:0;max-width:none}.dssm-catalog-installed{color:var(--dsw-alias-state-success-primary,#51b976);font-size:12px;white-space:nowrap}
.dssm-catalog-list .dssm-repo-row{border-top:0.5px solid var(--dsw-alias-border-l1,#3a3a3a)}
.dssm-catalog-list > div:first-child{border-top:0}
.dssm-catalog-sentinel{height:1px}.dssm-catalog-loading{display:flex;align-items:center;justify-content:center;gap:8px;padding:12px 13px;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:12px;border-top:0.5px solid var(--dsw-alias-border-l1,#3a3a3a)}.dssm-catalog-loading .dssm-repo-spinner{margin-right:0}
.dssm-meta-origin{color:var(--dsw-alias-label-secondary,#8e8e8e);font-size:11px;margin-top:2px}
.dssm-btn-danger:not(:disabled){color:var(--dsw-alias-state-error-primary,#ef7272)}
.dssm-action-label{display:inline-grid}
.dssm-action-label>span{grid-area:1/1}
.dssm-action-label>[aria-hidden=true]{visibility:hidden}
.dssm-status-badge{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:var(--dsw-radius-sm,8px)}
.dssm-repo-row .dssm-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:650;color:var(--dsw-alias-label-primary,#eeeeee)}.dssm-repo-row{display:flex;flex-direction:column;gap:6px;padding:11px 13px;border-top:0.5px solid var(--dsw-alias-border-l1,#3a3a3a);background:transparent}.dssm-repo-head{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:nowrap}.dssm-repo-actions{display:flex;align-items:center;gap:8px;flex:none;flex-wrap:nowrap}.dssm-repo-actions button{flex:none}.dssm-repo-actions .dssm-repo-copy-actions{gap:8px;margin-left:0}.dssm-repo-main{flex:1;min-width:0}.dssm-repo-main>.dssm-repo-metadata{margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dssm-repo-description{margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:12px;line-height:18px}.dssm-repo-copies{display:flex;flex-direction:column;gap:2px;min-width:0}.dssm-repo-copy{display:flex;align-items:center;gap:8px;min-width:0;padding:0;border:0;background:transparent}.dssm-repo-copy .dssm-repo-metadata{font-size:12px;line-height:18px}.dssm-repo-copy-actions{display:flex;align-items:center;gap:8px;margin-left:auto;flex:none}.dssm-repo-spinner{margin-right:6px}.dssm-repo-commit-badge{font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,\"Liberation Mono\",\"Courier New\",monospace;font-size:11px;line-height:16px;padding:1px 6px;border-radius:var(--dsw-radius-xs,4px);background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-secondary,#b9b9b9);border:0.5px solid var(--dsw-alias-border-l1,#3a3a3a);margin-left:12px;white-space:nowrap;user-select:all}.dssm-repo-panel{display:flex;flex-direction:column;gap:12px;min-width:0}.dssm-repo-panel .dssm-desc{margin:0}.dssm-repo-metadata{font-size:11px;color:var(--dsw-alias-label-tertiary,#a0a0a0);overflow-wrap:anywhere}.dssm-repo-panel .dssm-source{flex-shrink:0;overflow:hidden;border:0.5px solid var(--dsw-alias-border-l2,#494949);border-radius:var(--dsw-radius-xl,20px);background:transparent}.dssm-repo-panel .dssm-source-title{font-size:14px;font-weight:650;overflow-wrap:anywhere;display:inline-flex;align-items:center;gap:7px}.dssm-repo-panel .dssm-source-brand{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;flex-shrink:0;color:var(--dsw-alias-label-secondary,#b9b9b9)}.dssm-repo-panel .dssm-source-brand svg{width:16px;height:16px;display:block}.dssm-repo-panel .dssm-source-path{min-width:0;margin-left:auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary,#a0a0a0);font-size:11px}.dssm-repo-panel .dssm-count{padding:1px 6px;border-radius:999px;corner-shape:round;background:var(--dsw-alias-bg-layer-2,rgba(255,255,255,0.08));font-size:11px;color:var(--dsw-alias-label-secondary,#b9b9b9)}.dssm-repo-manage-row{flex-direction:row;align-items:center;justify-content:space-between;gap:12px}.dssm-repo-manage-row .dssm-repo-main{flex:1}.dssm-repo-manage-row .dssm-repo-actions{margin-left:auto}.dssm-repo-manage-row .dssm-repo-actions button{width:auto;flex:none}.dssm-repo-head .dssm-repo-actions{gap:8px}.dssm-repo-actions>.dssm-repo-copy-actions{display:contents}.dssm-icon-action{width:22px;min-width:22px;height:22px;padding:0;border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary,#b9b9b9);border-color:var(--dsw-alias-border-l2,#494949)}.dssm-icon-action:not(:disabled):not(.dssm-icon-danger):hover{color:var(--dsw-alias-link,#4176e6)!important;border-color:var(--dsw-alias-link,#4176e6)!important}.dssm-icon-action.dssm-icon-danger{color:var(--dsw-alias-state-error-primary,#ef7272);border-color:var(--dsw-alias-state-error-primary,#ef7272)}.dssm-repo-copies{display:flex;flex-direction:column;gap:4px;width:100%;margin-top:2px}.dssm-repo-copy{display:flex;align-items:center;gap:8px;width:100%;min-width:0;box-sizing:border-box;padding:4px 4px 4px 8px;border-radius:var(--dsw-radius-md,12px);background:var(--dsw-alias-bg-layer-1,rgba(255,255,255,0.04))}.dssm-repo-copy .dssm-repo-metadata{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dssm-repo-copy .dssm-repo-copy-actions{margin-left:0}.dssm-repo-copy .dssm-icon-action.dssm-icon-danger{border-color:var(--dsw-alias-border-l2,#494949)}.dssm-repo-copy .dssm-icon-action.dssm-icon-danger:not(:disabled):hover{color:var(--dsw-alias-state-error-primary,#ef7272)!important;border-color:var(--dsw-alias-state-error-primary,#ef7272)!important}.dssm-repo-copy .dssm-repo-metadata{display:flex;align-items:center;min-width:0;flex:1;overflow:hidden;white-space:nowrap}.dssm-location-lead{flex:0 1 auto;max-width:50%;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dssm-location-path{margin-left:auto;min-width:0;max-width:50%;flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right}`;

/** 返回动作区与内容区，使现有标题、页签顺序保持不变。 */

interface CatalogSkillItem {
  id: string;
  owner: string;
  slug: string;
  name: string;
  source: string;
  description: string;
  downloads?: number;
  installs?: number;
  stars?: number;
}
type CatalogTarget = { catalog: "clawhub"; owner: string; slug: string; name: string } | { catalog: "skillsh"; source: string; skillId: string; name: string };


type SkillsShCatalogItem = SkillOutput<'searchSkillsSh'>['skills'][number];

/** Compare local workspace paths across Windows drive and UNC casing rules. */
function pathIdentity(path: string) {
  const value = path.replace(/\\/g, "/").replace(/\/+$/, "");
  return /^(?:[a-z]:\/|\/\/)/i.test(value) ? value.toLowerCase() : value;
}

export function createRepositoryUI({ react, Modal, SourceSelect, destination, api, translateError, getLocale }: Dependencies) {
  const h = react.createElement;
  const readLoading = (label: string, directory = false) => h("div", { role: "status", "aria-label": label, className: directory ? "product-capability-pending" : "dssm-read-loading" }, h(StateDot, { state: "ongoing", size: 14, className: "product-read-indicator" }));
  const { DestinationPicker, defaultDestination, destinationPayload, destinationReady } = destination;
  return function useRepositoryUI({ active, t, onInstalled, getSignal }: {active: boolean; t: Translate; onInstalled?: () => unknown; getSignal: () => AbortSignal}) {
    const [repos, setRepos] = react.useState<RepoView[]>([]);
    const [installRoots, setInstallRoots] = react.useState<RepositoryDestination[]>([]);
    const [busy, setBusy] = react.useState(false);
    const [refreshing, setRefreshing] = react.useState<{id: string; name: string; index: number; total: number} | null>(null);
    const [feedback, setFeedback] = react.useState<Feedback | null>(null);
    const [installation, setInstallation] = react.useState<Installation | null>(null);
    const [query, setQuery] = react.useState("");
    const [source, setSource] = react.useState("");
    const [status, setStatus] = react.useState("");
    const [expanded, setExpanded] = react.useState<Record<string, boolean>>({});
    const [modal, changeModal] = react.useState<RepoModal | null>(null);
    function setModal(value: RepoModal | null) {
      if (modal && value?.type !== modal.type) captureRepositoryFocus();
      changeModal(value);
    }
    const [destination, setDestination] = react.useState<DestinationValue>(defaultDestination());
    const [workspaces, setWorkspaces] = react.useState<WorkspaceRow[]>([]);
    const [workspacesLoading, setWorkspacesLoading] = react.useState(true);
    const [workspacesError, setWorkspacesError] = react.useState<string | null>(null);
    const workspaceRead = react.useRef<{ controller: AbortController; signal: AbortSignal }>();
    const [repoLoaded, setRepoLoaded] = react.useState(false);
    const [subsource, setSubsource] = react.useState<'github' | 'skillsh' | 'clawhub'>('github');
    const [catalogQuery, setCatalogQuery] = react.useState("");
    const [catalogSort, setCatalogSort] = react.useState("");
    const [catalogStatus, setCatalogStatus] = react.useState("");
    const [catalogItems, setCatalogItems] = react.useState<CatalogSkillItem[]>([]);
    const [catalogInstallIds, setCatalogInstallIds] = react.useState<string[]>([]);
    const [catalogCopies, setCatalogCopies] = react.useState<CatalogCopy[]>([]);
    const [catalogWarnings, setCatalogWarnings] = react.useState<Array<{id: string; code: string; error: string}>>([]);
    const [catalogHasMore, setCatalogHasMore] = react.useState(true);
    const [catalogLoading, setCatalogLoading] = react.useState(false);
    const [catalogError, setCatalogError] = react.useState(false);
    const [clawhubSearchItems, setClawhubSearchItems] = react.useState<CatalogSkillItem[]>([]);
    const [clawhubSearchLoading, setClawhubSearchLoading] = react.useState(false);
    const [clawhubSearchError, setClawhubSearchError] = react.useState(false);
    const clawhubSearchAbort = react.useRef<AbortController | null>(null);
    const clawhubSearchTimer = react.useRef<ReturnType<typeof setTimeout> | null>(null);
    const [skillshQuery, setSkillshQuery] = react.useState("");
    const [skillshStatus, setSkillshStatus] = react.useState("");
    const [skillshItems, setSkillshItems] = react.useState<SkillsShCatalogItem[]>([]);
    const [skillshLoading, setSkillshLoading] = react.useState(false);
    const [skillshError, setSkillshError] = react.useState(false);
    const skillshAbort = react.useRef<AbortController | null>(null);
    const skillshTimer = react.useRef<ReturnType<typeof setTimeout> | null>(null);
    const catalogPager = react.useRef<{cursor: string | null; count: number; hasMore: boolean}>({ cursor: null, count: 0, hasMore: true });
    const catalogRequest = react.useRef<AbortController | null>(null);
    // Read-only dialogs own their request lifecycle. Writes stay locked until
    // commit, while detail and preview reads can be cancelled by navigation.
    const repositoryReadAbort = react.useRef<AbortController | null>(null);
    const catalogSentinel = react.useRef<HTMLDivElement | null>(null);
    const catalogListNode = react.useRef<HTMLDivElement | null>(null);
    const catalogSearch = react.useRef<HTMLInputElement | null>(null);
    const skillshSearch = react.useRef<HTMLInputElement | null>(null);
    const repositorySearch = react.useRef<HTMLInputElement | null>(null);
    const repositoryArea = react.useRef<HTMLDivElement | null>(null);
    const readResult = react.useRef<HTMLDivElement | null>(null);
    const focusSubsource = react.useRef(subsource);
    focusSubsource.current = subsource;
    const repositoryFocus = react.useRef<{ element: HTMLElement; dialog?: HTMLElement; subsource: typeof subsource }>();
    react.useLayoutEffect(() => {
      const previous = repositoryFocus.current;
      repositoryFocus.current = undefined;
      if (!previous || !active || previous.subsource !== subsource) return;
      const { element, dialog } = previous;
      const focused = element.ownerDocument.activeElement;
      if (focused !== element.ownerDocument.body && !(focused === element && element.matches(':disabled'))) return;
      const search = subsource === 'clawhub' ? catalogSearch.current : subsource === 'skillsh' ? skillshSearch.current : repositorySearch.current;
      const target = element.isConnected && !element.matches(':disabled') && !element.closest('[hidden]') ? element
        : dialog?.isConnected ? dialog.querySelector<HTMLButtonElement>('button:not(:disabled)') : search;
      if (target) focusWithoutRing(target, { preventScroll: true });
    });
    function captureRepositoryFocus() {
      const dialog = readResult.current?.closest<HTMLElement>('[role="dialog"]');
      const area = dialog ?? repositoryArea.current;
      const element = area?.ownerDocument.activeElement;
      if (element instanceof HTMLElement && area?.contains(element)) repositoryFocus.current = { element, dialog: dialog ?? undefined, subsource: focusSubsource.current };
    }
    const readRetry = useRetryFocus(() => readResult.current?.querySelector<HTMLTextAreaElement>('textarea') ?? readResult.current);
    const clawhubRetry = useRetryFocus(() => catalogSearch.current);
    const skillshRetry = useRetryFocus(() => skillshSearch.current);
    const catalogRevealFocus = react.useRef<ReadonlySet<string>>();
    const [form, setForm] = react.useState<Record<string, string>>({ url: "", ref: "", subdirectory: "" });
    const locked = react.useRef<{ signal: AbortSignal; kind: 'read' | 'write' } | null>(null);
    const mounted = react.useRef(true);
    const updateDestination = (next: Partial<DestinationValue>) => {
      if (!locked.current) setDestination(previous => ({ ...previous, ...next }));
    };
    react.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
    react.useEffect(() => () => {
      repositoryReadAbort.current?.abort(); repositoryReadAbort.current = null;
      workspaceRead.current?.controller.abort(); workspaceRead.current = undefined;
    }, []);
    async function loadWorkspaces(signal = getSignal(), replace = false) {
      if (signal.aborted || !mounted.current) return;
      if (!replace && workspaceRead.current && !workspaceRead.current.signal.aborted) return;
      workspaceRead.current?.controller.abort();
      const controller = new AbortController();
      const request = { controller, signal: AbortSignal.any([signal, controller.signal]) };
      workspaceRead.current = request;
      setWorkspacesLoading(true);
      try {
        const listed = await api("listWorkspaces", {}, request.signal);
        if (workspaceRead.current === request && mounted.current && !request.signal.aborted) {
          captureRepositoryFocus();
          setWorkspaces(listed.items); setWorkspacesError(null);
        }
      } catch (error) {
        if (workspaceRead.current === request && mounted.current && !request.signal.aborted) {
          captureRepositoryFocus();
          setWorkspaces([]); setWorkspacesError(message(error));
        }
      } finally {
        if (workspaceRead.current === request) {
          workspaceRead.current = undefined;
          if (mounted.current && !request.signal.aborted) setWorkspacesLoading(false);
        }
      }
    }
    async function load(signal = getSignal()) {
      signal.throwIfAborted();
      const data = await api("listRepositories", {}, signal);
      signal.throwIfAborted();
      if (mounted.current) {
        const roots = (data.installRoots || []).filter(root => root.key === "dsh" || root.key === "agents");
        captureRepositoryFocus();
        setRepoLoaded(true); setRepos(data.repositories); setInstallRoots(roots); setCatalogInstallIds(data.catalogInstalls); setCatalogCopies(data.catalogCopies);
        setCatalogWarnings(data.catalogWarnings);
        if (destination.scope === 'user' && !roots.some(root => root.key === destination.location && root.available))
          setDestination(previous => ({ ...previous, location: roots.find(root => root.available)?.key || 'dsh' }));
        // 工作区列表只读登记信息，失败不影响仓库列表本身。
        void loadWorkspaces(signal, true);
      }
    }
    function copyTarget(copy: RepoCopy): CopyTarget | null {
      if (copy.installedWorkspace) {
        const row = workspaces.find(row => row.projectRoot && pathIdentity(row.projectRoot) === pathIdentity(copy.installedWorkspace!));
        return row?.available && row.registeredPaths[0] ? { workspace: row.registeredPaths[0] } : null;
      }
      return copy.installedRoot === 'dsh' || copy.installedRoot === 'agents' ? { root: copy.installedRoot } : null;
    }
    function copyName(copy: RepoCopy) { return copy.installedWorkspace || copy.installedRoot ? locationLabel(copy) : ''; }
        function workspaceName(installedWorkspace: string) {
          const row = workspaces.find(item => item.projectRoot && pathIdentity(item.projectRoot) === pathIdentity(installedWorkspace));
          if (row?.name) return row.name;
          const trimmed = installedWorkspace.replace(/[\\/]+$/, "");
          const slash = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
          return slash >= 0 ? trimmed.slice(slash + 1) : trimmed;
        }
        function locationParts(copy: { installedRoot: RepositoryRoot | null; installedWorkspace?: string }) {
          const project = !!copy.installedWorkspace;
          const root = project ? "dsh" : copy.installedRoot;
          const source = root === "agents" ? t("repo.source.agents") : t("repo.source.dsh");
          const scope = project ? t("repo.scope.project") : t("repo.scope.user");
          const path = project ? copy.installedWorkspace || "" : installRoots.find(item => item.key === root)?.path || "";
          const lead = project ? [scope, workspaceName(copy.installedWorkspace || ""), source].filter(Boolean).join(" · ") : [scope, source].filter(Boolean).join(" · ");
          return { lead, path };
        }
        function locationLabel(copy: { installedRoot: RepositoryRoot | null; installedWorkspace?: string }) {
          const parts = locationParts(copy);
          return parts.path ? parts.lead + " " + parts.path : parts.lead;
        }
        function renderLocation(copy: { installedRoot: RepositoryRoot | null; installedWorkspace?: string }) {
          const parts = locationParts(copy);
          return h("div", { className: "dssm-repo-metadata", title: locationLabel(copy) },
            h("span", { className: "dssm-location-lead" }, parts.lead),
            parts.path ? h("span", { className: "dssm-location-path", title: parts.path }, parts.path) : null);
        }
    function sortCopies<T extends { installedWorkspace?: string }>(copies: T[]): T[] {
      return copies.slice().sort((left, right) => Number(!!left.installedWorkspace) - Number(!!right.installedWorkspace));
    }
    function copiesOf(skill: RepoSkill): RepoCopy[] { return sortCopies(skill.installations.filter(copy => copy.tracked === true)); }
    function message(error: unknown) {
      const item = error as Diagnostic & {message?: string};
      const translated = translateError(t, error) || item.message || String(error);
      const path = item?.params?.path;
      return typeof path === 'string' && path && !translated.includes(path) ? translated + ' · ' + path : translated;
    }
    function feedbackText(value: Feedback) {
      const summary = (value.key ? t(value.key) : value.text || "") + (value.name ? " · " + value.name : "");
      return [summary, value.payload ? message(value.payload) : ""].filter(Boolean).join(" · ");
    }
    async function perform(task: () => Promise<unknown>, signal = getSignal(), kind: 'read' | 'write' = 'write') {
      if (signal.aborted || locked.current && !locked.current.signal.aborted) return;
      const operation = { signal, kind };
      locked.current = operation;
      setBusy(true);
      setFeedback(previous => previous?.error ? previous : null);
      try {
        await task();
        signal.throwIfAborted();
      } catch (error) {
        if (mounted.current && !signal.aborted) setFeedback({ error: true, payload: error });
      } finally {
        // 被取消的读取不能解除后来操作的锁定。
        if (locked.current === operation) {
          locked.current = null;
          if (mounted.current) setBusy(false);
        }
      }
    }
    async function refreshAfterWrite(key: string, name: string, skillsChanged = true) {
      const refreshed = await Promise.allSettled([load(), ...(skillsChanged ? [Promise.resolve().then(() => onInstalled?.())] : [])]);
      if (mounted.current && refreshed.some(result => result.status === "rejected")) setFeedback({ key, name });
    }
    function post<K extends SkillMethod>(action: K, input: SkillInput<K>, signal?: AbortSignal) { return api(action, input, signal); }
    function cancelRepositoryRead() {
      repositoryReadAbort.current?.abort();
      repositoryReadAbort.current = null;
    }
    function readCancelled(error: unknown, signal: AbortSignal) {
      return signal.aborted || (error as {name?: string})?.name === "AbortError";
    }
    const catalogScrollGate = react.useRef(false);
    async function loadClawHubPage(reset = false, fromScroll = false, query = catalogQuery) {
      if (!active || query.trim() || catalogRequest.current) return;
      if (fromScroll && catalogScrollGate.current) return;
      const current = catalogPager.current;
      if (!reset && (!current.hasMore || current.count >= 100)) return;
      if (fromScroll) catalogScrollGate.current = true;
      const offset = reset ? 0 : current.count;
      const controller = new AbortController();
      catalogRequest.current = controller;
      setCatalogLoading(true);
      if (reset) {
        catalogPager.current = { cursor: null, count: 0, hasMore: true };
        setCatalogItems([]);
      }
      try {
        const options = { sort: "downloads", limit: Math.min(10, 100 - offset), cursor: reset ? undefined : current.cursor ?? undefined };
        const page = await api("listClawHub", { options }, controller.signal);
        if (catalogRequest.current !== controller || controller.signal.aborted || !mounted.current) return;
        const items = page.items.map((item): CatalogSkillItem => {
          return {
            id: item.ownerHandle + "/" + item.slug,
            owner: item.ownerHandle,
            slug: item.slug,
            name: item.displayName,
            source: item.ownerHandle + "/" + item.slug,
            description: item.summary,
            downloads: item.stats?.downloads,
            installs: item.stats?.installs,
            stars: item.stats?.stars,
          };
        }).slice(0, Math.max(0, 100 - offset));
        const nextCursor = page.nextCursor;
        const count = offset + items.length;
        catalogPager.current = { cursor: nextCursor, count, hasMore: !!nextCursor && count < 100 };
        if (!mounted.current) return;
        setCatalogItems(previous => [...new Map([...(reset ? [] : previous), ...items].map(item => [item.id, item])).values()].slice(0, 100));
        setCatalogHasMore(catalogPager.current.hasMore);
        setCatalogError(false);
      } catch {
        if (catalogRequest.current === controller && !controller.signal.aborted && mounted.current) setCatalogError(true);
      } finally {
        if (catalogRequest.current === controller) {
          catalogRequest.current = null;
          catalogScrollGate.current = false;
          if (mounted.current) setCatalogLoading(false);
        }
      }
    }
    function cancelClawHubSearch() {
      if (clawhubSearchTimer.current) clearTimeout(clawhubSearchTimer.current);
      clawhubSearchTimer.current = null;
      clawhubSearchAbort.current?.abort();
      clawhubSearchAbort.current = null;
      if (mounted.current) setClawhubSearchLoading(false);
    }
    async function fetchClawHubSearch(query: string) {
      const controller = new AbortController();
      clawhubSearchAbort.current?.abort();
      clawhubSearchAbort.current = controller;
      setClawhubSearchLoading(true);
      try {

        const result = await api("searchClawHub", { query, options: { limit: 100 } }, controller.signal);
        const items = result.results.map((item): CatalogSkillItem => {
          return {
            id: item.id ?? item.ownerHandle + "/" + item.slug,
            owner: item.ownerHandle,
            slug: item.slug,
            name: item.displayName,
            source: item.ownerHandle + "/" + item.slug,
            description: item.summary,
            downloads: item.downloads ?? item.stats?.downloads,
            installs: item.stats?.installs,
            stars: item.stats?.stars,
          };
        });
        if (clawhubSearchAbort.current === controller && mounted.current) {
          captureRepositoryFocus();
          setClawhubSearchItems(items);
          setClawhubSearchError(false);
        }
      } catch (error) {
        const aborted = (error as { name?: string })?.name === "AbortError";
        if (clawhubSearchAbort.current === controller && mounted.current && !aborted) setClawhubSearchError(true);
      } finally {
        if (clawhubSearchAbort.current === controller) {
          clawhubSearchAbort.current = null;
          if (mounted.current) setClawhubSearchLoading(false);
        }
      }
    }
    function updateClawHubQuery(value: string) {
      setCatalogQuery(value);
      const normalized = value.trim().slice(0, 100);
      if (normalized === catalogQuery.trim().slice(0, 100)) return;
      catalogRevealFocus.current = undefined;
      cancelClawHubSearch();
      setClawhubSearchItems([]);
      setClawhubSearchError(false);
      if (!normalized) {
        // setState 尚未提交时仍在旧闭包内，显式传入已清空的查询值。
        if (subsource === "clawhub" && !catalogItems.length && !catalogLoading) void loadClawHubPage(true, false, normalized);
        return;
      }
      setClawhubSearchLoading(true);
      clawhubSearchTimer.current = setTimeout(() => {
        clawhubSearchTimer.current = null;
        void fetchClawHubSearch(normalized);
      }, 300);
    }
    function cancelSkillshSearch() {
      if (skillshTimer.current) clearTimeout(skillshTimer.current);
      skillshTimer.current = null;
      skillshAbort.current?.abort();
      skillshAbort.current = null;
      if (mounted.current) setSkillshLoading(false);
    }
    async function fetchSkillshResults(query: string) {
      const controller = new AbortController();
      skillshAbort.current?.abort();
      skillshAbort.current = controller;
      setSkillshLoading(true);
      try {
        const result = await api("searchSkillsSh", { query }, controller.signal);
        if (skillshAbort.current === controller && mounted.current) {
          captureRepositoryFocus();
          setSkillshItems(result.skills);
          setSkillshError(false);
        }
      } catch (error) {
        const aborted = (error as { name?: string })?.name === "AbortError";
        if (skillshAbort.current === controller && mounted.current && !aborted) setSkillshError(true);
      } finally {
        if (skillshAbort.current === controller) {
          skillshAbort.current = null;
          if (mounted.current) setSkillshLoading(false);
        }
      }
    }
    function updateSkillshQuery(value: string) {
      setSkillshQuery(value);
      const normalized = value.trim();
      if (normalized === skillshQuery.trim()) return;
      cancelSkillshSearch();
      setSkillshItems([]);
      setSkillshError(false);
      if (!normalized) return;
      setSkillshLoading(true);
      skillshTimer.current = setTimeout(() => {
        skillshTimer.current = null;
        void fetchSkillshResults(normalized);
      }, 300);
    }
    function selectSubsource(next: 'github' | 'skillsh' | 'clawhub') {
      if (locked.current?.kind === 'write') return;
      cancelRepositoryRead();
      setModal(null);
      setSubsource(next);

    }
    function catalogNearBottom(node: HTMLElement) {
      const rect = node.getBoundingClientRect();
      let parent = node.parentElement;
      while (parent) {
        const style = getComputedStyle(parent);
        if (/(auto|scroll)/.test(`${style.overflowY} ${style.overflow}`) && parent.scrollHeight > parent.clientHeight + 1) {
          const bounds = parent.getBoundingClientRect();
          return rect.top <= bounds.bottom + 80 && rect.bottom >= bounds.top;
        }
        parent = parent.parentElement;
      }
      return rect.top <= window.innerHeight + 80;
    }
    function onCatalogWheel(event: React.WheelEvent<HTMLDivElement>) {
      if (modal || event.defaultPrevented || event.deltaY <= 0 || subsource !== "clawhub" || catalogQuery.trim() || !catalogHasMore || catalogError) return;
      // React portal 的事件也会沿组件树冒泡，必须排除列表外的真实 DOM 目标。
      if (!event.target || !event.currentTarget.contains(event.target as Node)) return;
      const node = catalogSentinel.current;
      if (!node || typeof node.getBoundingClientRect !== "function" || !catalogNearBottom(node)) return;
      void loadClawHubPage(false, true);
    }
    function addRepository() {
      if (!form.url.trim()) return;
      return perform(async () => {
        const signal = getSignal();
        const repo = await post("addRepository", { request: form });
        signal.throwIfAborted();
        if (!mounted.current) return;
        const name = repo.owner + "/" + repo.name;
        setRepos(previous => [...previous, { ...repo, skills: [] }]);
        setModal(null);
        setFeedback({ key: "repo.addSuccess", name });
        try {
          const result = await post("refreshRepository", { request: { id: repo.id } }, signal);
          signal.throwIfAborted();
          if (result.error) throw result.error;
        } catch (error) {
          signal.throwIfAborted();
          if (!mounted.current) return;
          setFeedback({ key: "repo.addScanWarning", name, payload: error });
        }
        signal.throwIfAborted();
        if (mounted.current) await refreshAfterWrite("repo.addRefreshWarning", name, false);
      });
    }
    function removeRepository() {
      if (modal?.type !== "remove") return;
      const repo = modal.repo;
      return perform(async () => {
        const signal = getSignal();
        await post("removeRepository", { id: repo.id });
        signal.throwIfAborted();
        if (!mounted.current) return;
        const name = repo.owner + "/" + repo.name;
        setRepos(previous => previous.filter(item => item.id !== repo.id));
        if (source === repo.id) setSource("");
        setModal({ type: "manage" });
        setFeedback({ key: "repo.removeSuccess", name });
        await refreshAfterWrite("repo.removeRefreshWarning", name, false);
      });
    }
    function refresh(selected: RepoView[]) {
      return perform(async () => {
        const signal = getSignal();
        let failed = false;
        try {
          for (let i = 0; i < selected.length; i++) {
            signal.throwIfAborted();
            const repo = selected[i];
            setRefreshing({ id: repo.id, name: repo.owner + "/" + repo.name, index: i + 1, total: selected.length });
            const result = await post("refreshRepository", { request: { id: repo.id } }, signal);
            signal.throwIfAborted();
            if (result.error) { failed = true; setFeedback({ error: true, payload: result.error }); }
          }
          await load(signal);
          if (!failed && mounted.current) setFeedback({ key: "repo.refreshed" });
        } catch (error) {
          if (!signal.aborted) throw error;
        } finally { if (mounted.current) setRefreshing(null); }
      });
    }
    function openDetail(repo: RepoView, skill: RepoSkill, failure?: Feedback) {
      cancelRepositoryRead();
      const controller = new AbortController();
      repositoryReadAbort.current = controller;
      setModal({ type: "detail", repo, skill, loading: true, failure });
      void post("readRepository", { request: { id: repo.id, path: skill.path } }, controller.signal).then(detail => {
        if (repositoryReadAbort.current !== controller || controller.signal.aborted || !mounted.current) return;
        setModal({ type: "detail", detail, repo, skill });
      }).catch(error => {
        if (repositoryReadAbort.current !== controller || !mounted.current || readCancelled(error, controller.signal)) return;
        setModal({ type: "detail", repo, skill, failure: { error: true, payload: error } });
      }).finally(() => {
        if (repositoryReadAbort.current === controller) repositoryReadAbort.current = null;
      });
    }
    function openCatalogDetail(target: CatalogTarget, failure?: Feedback) {
      cancelRepositoryRead();
      const controller = new AbortController();
      repositoryReadAbort.current = controller;
      setModal({ type: "catalog-detail", target, loading: true, failure });
      void api("readCatalog", { target }, controller.signal).then(detail => {
        if (repositoryReadAbort.current !== controller || controller.signal.aborted || !mounted.current) return;
        setModal({ type: "catalog-detail", target, detail });
      }).catch(error => {
        if (repositoryReadAbort.current !== controller || !mounted.current || readCancelled(error, controller.signal)) return;
        setModal({ type: "catalog-detail", target, failure: { error: true, payload: error } });
      }).finally(() => {
        if (repositoryReadAbort.current === controller) repositoryReadAbort.current = null;
      });
    }
    function openCatalogInstall(target: CatalogTarget) {
      if (locked.current) return;
      setFeedback(null);
      setModal({ type: "catalog-install", target });
    }
    function confirmCatalogInstall() {
      if (!modal || modal.type !== "catalog-install" || !destinationReady(destination, workspaces, installRoots)) return;
      const target = modal.target;
      const scope = destinationPayload(destination);
      return perform(async () => {
        const installed = await api("installCatalog", { target, destination: scope });
        if (!mounted.current) return;
        const catalogId = target.catalog === "skillsh" ? `skillsh:${target.source}/${target.skillId}` : `clawhub:${target.owner}/${target.slug}`;
        setCatalogInstallIds(prev => prev.includes(catalogId) ? prev : [...prev, catalogId]);
        const installedRoot = scope.root || "dsh";
        setCatalogCopies(prev => prev.some(copy => copy.id === catalogId && copy.installedRoot === installedRoot && copy.installedWorkspace === scope.workspace) ? prev : [...prev, { id: catalogId, name: installed.name, installedRoot, ...(scope.workspace ? { installedWorkspace: scope.workspace } : {}), canUninstall: true }]);
        setFeedback({ key: "repo.installSuccess", name: target.name });
        setModal(null);
        await refreshAfterWrite("repo.catalog.installRefreshWarning", target.name);
      });
    }
    react.useEffect(() => {
      if (!active) return;
      const controller = new AbortController();
      const signal = AbortSignal.any([getSignal(), controller.signal]);
      void perform(async () => { await load(signal); signal.throwIfAborted(); if (mounted.current) setFeedback(null); }, signal, 'read');
      return () => { controller.abort(); };
    }, [active]);
    react.useEffect(() => {
      if (!active) {
        cancelRepositoryRead();
        if (!locked.current && modal && (modal.type === "detail" || modal.type === "catalog-detail" || modal.type === "review" || modal.type === "rollback")) setModal(null);
      }
    }, [active, modal]);
    react.useEffect(() => {
      if (active) {
        if (subsource === "clawhub") {
          if (catalogQuery.trim()) void fetchClawHubSearch(catalogQuery.trim());
          else if (!catalogItems.length) void loadClawHubPage(true);
        } else if (subsource === "skillsh" && skillshQuery.trim()) void fetchSkillshResults(skillshQuery.trim());
      }
      return () => {
        cancelClawHubSearch();
        cancelSkillshSearch();
        catalogRequest.current?.abort();
        catalogRequest.current = null;
        catalogScrollGate.current = false;
        catalogRevealFocus.current = undefined;
        if (mounted.current) setCatalogLoading(false);
      };
    }, [active, subsource]);
    function button(key: string, action: () => unknown, secondary = true, disabled = false, danger = false, pendingKey?: string) {
          const className = [danger ? "dssm-btn-danger" : "", busy && !disabled ? "product-control-pending" : ""].filter(Boolean).join(" ");
          // Both localized labels size the button; only the current label is visible and announced.
          const label = pendingKey ? h('span', { className: 'dssm-action-label' },
            h('span', { 'aria-hidden': busy }, t(key)), h('span', { 'aria-hidden': !busy }, t(pendingKey))) : t(key);
          return h(PrimitiveButton, { variant: secondary ? "outline" : "primary", className: className, disabled, "aria-disabled": busy || disabled,
            "aria-busy": busy && !disabled && key !== "repo.cancel", onClick: () => { if (!locked.current && !disabled) action(); } }, label);
        }
    function rowGlyph(d: string) {
      return h("svg", { viewBox: "0 0 16 16", width: 16, height: 16, "aria-hidden": true, focusable: "false" }, h("path", { d: d, fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round", strokeLinejoin: "round" }));
    }
    function rowIcon(key: string, action: () => unknown, disabled = false, hint?: string, pending?: boolean) {
      var isRefresh = key === "repo.refresh" || key === "repo.refreshing";
      var danger = key === "repo.uninstall" || key === "repo.uninstalling" || key === "repo.remove";
      var isSuccess = key === "repo.installed" || key === "repo.installedSuccess";
      var isWarn = key === "repo.conflict";
      var icon = isRefresh ? "M13.5 8A5.5 5.5 0 118 2.5c2.3 0 4.3 1.4 5.1 3.5m.4-3.5v3.5H10" : key === "repo.detail" ? "M4 2.5h5.2L12.5 5.8V13.5H4zM9.2 2.8V6h3.2" : key === "repo.installElsewhere" ? "M8 3v10M3 8h10" : key === "repo.installed" ? "M3.5 8.2 6.5 11.2 12.5 4.8" : key === "repo.review" ? "M2.5 8s2.2-3.5 5.5-3.5S13.5 8 13.5 8s-2.2 3.5-5.5 3.5S2.5 8 2.5 8M8 6.3a1.7 1.7 0 1 1 0 3.4 1.7 1.7 0 0 1 0-3.4" : key === "repo.rollback" ? "M3.5 6.5A4.5 4.5 0 1 1 5 11.5M3.5 3.5v3h3" : danger ? "M3.5 4.5h9M6.2 4.5V3.2h3.6v1.3M4.4 4.5l.6 8h6l.6-8" : isWarn ? "M8 2.5l5.5 10.5H2.5L8 2.5zm0 3.5v3.5m0 2v.5" : "M8 2.5v7M5.2 7.2 8 10l2.8-2.8M3.5 13.5h9";
      return h(PrimitiveButton, {
        variant: "outline", size: "sm",
        className: "dssm-icon-action" + (danger ? " dssm-icon-danger" : isSuccess ? " dssm-icon-success" : isWarn ? " dssm-icon-warn" : "") + (busy && !disabled ? " product-control-pending" : ""),
        "aria-label": t(key), title: hint || t(key), icon: rowGlyph(icon),
        "aria-busy": pending,
        disabled, "aria-disabled": busy || disabled,
        onClick: () => { if (!locked.current && !disabled) action(); },
      });
    }
    function openRemove(repo: RepoView) {
      setModal({ type: "remove", repo });
    }
    function manageRefreshIcon(repo: RepoView) {
      return rowIcon("repo.refresh", () => refresh([repo]), false, undefined, refreshing?.id === repo.id);
    }
    function manageRows() {
      if (!repos.length) return h("div", { className: "product-capability-empty" }, t("repo.empty"));
      return repos.map((repo) => h("div", { key: repo.id, className: "dssm-repo-row dssm-repo-manage-row" },
        h("div", { className: "dssm-repo-main" }, h("div", { className: "dssm-name" }, repo.owner + "/" + repo.name), h("div", { className: "dssm-note" }, [repo.ref || t("repo.defaultBranch"), repo.subdirectory].filter(Boolean).join(" · ")), h("div", { className: "dssm-repo-metadata" }, repo.refreshedAt ? t("repo.updated") + " · " + new Date(repo.refreshedAt).toLocaleString(getLocale?.() || t("format.locale")) : t("repo.notScanned"))),
        h("div", { className: "dssm-repo-actions" }, manageRefreshIcon(repo), rowIcon("repo.remove", () => openRemove(repo)))
      ));
    }
    function close() { if (!locked.current) { cancelRepositoryRead(); setModal(null); } }
    function openInstallation(type: 'install' | 'uninstall', repo: RepoView, skill: RepoSkill, copy?: RepoCopy) {
      if (locked.current || type === 'uninstall' && (!copy || !copy.canUninstall || !copyTarget(copy))) return;
      setFeedback(null); setModal({ type, repo, skill, copy });
    }
    function changeInstallation() {
      if (!modal || (modal.type !== 'install' && modal.type !== 'uninstall')) return;
      const selected = modal, action = selected.type, chosen = destination;
      if (action === 'install' && !destinationReady(chosen, workspaces, installRoots)) return;
      const scope = action === 'install' ? destinationPayload(chosen) : selected.copy && copyTarget(selected.copy);
      if (!scope) return;
      return perform(async () => {
        const target = { id: selected.repo.id, path: selected.skill.path, ...scope };
        setInstallation({ ...target, action, pending: true, key: 'repo.' + action + 'Progress' });
        try {
          await post(action === "install" ? "installRepository" : "uninstallRepository", { request: target });
        } catch (caught) { const error = caught as CodedError;
          if (mounted.current) setInstallation({ ...target, action, error: true, payload: error });
          throw error;
        }
        if (!mounted.current) return;
        const key = 'repo.' + action + 'Success';
        setInstallation({ ...target, action, key });
        setFeedback({ key, name: selected.skill.name }); setModal(null);
        await refreshAfterWrite('repo.catalog.' + action + 'RefreshWarning', selected.skill.name);
      });
    }
    function preview(repo: RepoView, skill: RepoSkill, copy: RepoCopy, rollback = false, failure?: Feedback) {
      const scope = copyTarget(copy);
      if (!scope || (rollback ? !copy.canRollback : !copy.tracked)) return;
      cancelRepositoryRead();
      const controller = new AbortController();
      repositoryReadAbort.current = controller;
      setModal({ type: rollback ? "rollback" : "review", repo, skill, copy, loading: true, failure });
      void post("previewUpdate", { request: { id: repo.id, path: skill.path, ...scope, rollback } }, controller.signal).then(detail => {
        if (repositoryReadAbort.current !== controller || controller.signal.aborted || !mounted.current) return;
        setModal({ type: rollback ? "rollback" : "review", repo, skill, copy, detail });
      }).catch(error => {
        if (repositoryReadAbort.current !== controller || !mounted.current || readCancelled(error, controller.signal)) return;
        setModal({ type: rollback ? "rollback" : "review", repo, skill, copy, failure: { error: true, payload: error } });
      }).finally(() => {
        if (repositoryReadAbort.current === controller) repositoryReadAbort.current = null;
      });
    }
    function retryRead() {
      if (!modal || locked.current || repositoryReadAbort.current) return;
      if (modal.type === 'detail' && modal.failure) openDetail(modal.repo, modal.skill, modal.failure);
      else if (modal.type === 'catalog-detail' && modal.failure) openCatalogDetail(modal.target, modal.failure);
      else if ((modal.type === 'review' || modal.type === 'rollback') && modal.failure) {
        preview(modal.repo, modal.skill, modal.copy, modal.type === 'rollback', modal.failure);
      }
    }
    function readFeedback(state: RepoReadState, label: string) {
      return h('div', { className: 'dssm-repo-panel' },
        state.loading && !state.failure ? readLoading(label) : null,
        state.failure ? h('div', { className: 'dssm-feedback dssm-error', role: 'alert' }, feedbackText(state.failure)) : null,
        state.failure ? h(PrimitiveButton, { ref: readRetry, 'aria-disabled': state.loading === true, 'aria-busy': state.loading === true,
          className: state.loading ? 'product-control-pending' : undefined, onClick: retryRead }, t('repo.retry')) : null);
    }
    function update() {
      if (!modal || (modal.type !== "review" && modal.type !== "rollback")) return;
      const selected = modal, rollback = selected.type === "rollback";
      if (!selected.detail) return;
      const detail = selected.detail;
      const scope = copyTarget(selected.copy);
      if (!scope) return;
      return perform(async () => {
        const target = { id: selected.repo.id, path: selected.skill.path, ...scope };
        setInstallation({ ...target, pending: true, key: "repo.updateProgress" });
        try {
          await post(rollback ? "rollbackRepository" : "updateRepository", { request: { ...target, token: detail.token, overwrite: detail.localModified } });
        } catch (caught) { const error = caught as CodedError;
          if (mounted.current) setInstallation({ ...target, error: true, payload: error });
          throw error;
        }
        if (!mounted.current) return;
        const key = rollback ? "repo.rollbackSuccess" : "repo.updateSuccess";
        setInstallation({ ...target, key }); setFeedback({ key }); setModal(null);
        await refreshAfterWrite("repo.refreshAfterWriteWarning", selected.skill.name);
      });
    }
    function toolbarIconButton(key: string, iconD: string, action: () => unknown) {
      return h(PrimitiveButton, {
        className: "dssm-icon-action" + (busy ? " product-control-pending" : ""),
        variant: "outline",
        size: "sm",
        disabled: busy,
        "aria-label": t(key),
        title: t(key),
        icon: rowGlyph(iconD),
        style: {
          width: 22,
          minWidth: 22,
          height: 22,
          padding: 0,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: "var(--dsw-radius-sm, 8px)"
        },
        onClick: () => { if (!locked.current) action(); }
      });
    }
    function refreshIconButton(selected: RepoView[]) {
      const pending = refreshing !== null && selected.some(repo => repo.id === refreshing.id);
      return h(PrimitiveButton, {
        className: "dssm-icon-action" + (busy && selected.length ? " product-control-pending" : ""),
        variant: "outline",
        size: "sm",
        disabled: !selected.length,
        "aria-disabled": busy || !selected.length,
        "aria-busy": !!pending,
        "aria-label": t("repo.refresh"),
        title: t("repo.refresh"),
        icon: rowGlyph("M13.5 8A5.5 5.5 0 118 2.5c2.3 0 4.3 1.4 5.1 3.5m.4-3.5v3.5H10"),
        style: {
          width: 22,
          minWidth: 22,
          height: 22,
          padding: 0,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          borderRadius: "var(--dsw-radius-sm, 8px)"
        },
        onClick: () => refresh(selected)
      });
    }
    function repositoryFilterActions() {
      return h("div", { className: "dssm-filter-actions" },
        refreshIconButton(repos),
        toolbarIconButton("repo.add", "M8 2.5v11M2.5 8h11", () => { setFeedback(null); setForm({ url: "", ref: "", subdirectory: "" }); setModal({ type: "add" }); }),
        toolbarIconButton("repo.manage", "M2.5 4.5h11M2.5 8h11M2.5 11.5h11", () => { setFeedback(null); setModal({ type: "manage" }); })
      );
    }
    const visibleRepos = repos.filter((r) => !source || r.id === source);
    function renderCopyActions(repo: RepoView, skill: RepoSkill, copy: RepoCopy) {
      const target = copyTarget(copy);
      const pending = installation?.id === repo.id && installation.path === skill.path && installation.pending && target && installation.root === target.root && installation.workspace === target.workspace;
      return h('div', { className: 'dssm-repo-copy-actions' },
          copy.tracked && (copy.updateAvailable || copy.status === 'conflict') ? rowIcon('repo.review', () => preview(repo, skill, copy), !target) : null,
          copy.canRollback ? rowIcon('repo.rollback', () => preview(repo, skill, copy, true), !target) : null,
          copy.canUninstall ? rowIcon(pending && installation.action === 'uninstall' ? 'repo.uninstalling' : 'repo.uninstall', () => openInstallation('uninstall', repo, skill, copy), !target, locationLabel(copy)) : null);
    }
    function renderCopy(repo: RepoView, skill: RepoSkill, copy: RepoCopy) {
      const target = copyTarget(copy);
      return h("div", { className: "dssm-repo-copy", key: JSON.stringify([copy.installedRoot, copy.installedWorkspace || ""]) },
              renderLocation(copy),
              renderCopyActions(repo, skill, copy),
              !target ? h("div", { className: "dssm-note", role: "status" }, workspacesError || t("repo.destinationUnavailable")) : null);
    }
    const groups = visibleRepos.map((repo) => {
      const search = query.trim().toLowerCase();
      const skills = repo.skills.filter((s) => (!status || s.status === status) && (!search || `${s.name} ${s.description} ${repo.owner}/${repo.name}`.toLowerCase().includes(search)));
      const open = expanded[repo.id] === undefined ? !!search || !!status : expanded[repo.id];
      const body = open ? (skills.length ? skills.map((skill) => {
        const copies = copiesOf(skill);
        return h("div", { key: skill.path, className: "dssm-repo-row" },
          h("div", { className: "dssm-repo-head" },
            h("div", { className: "dssm-repo-main" }, h("div", { className: "dssm-name" }, skill.name), h("div", { className: "dssm-repo-description", title: skill.description }, skill.description),
                          !modal && installation?.id === repo.id && installation.path === skill.path
                            && !(installation.error && feedback?.error && installation.payload === feedback.payload)
                            ? h("div", { className: "dssm-note" + (installation.error ? " dssm-error" : ""), role: installation.error ? "alert" : "status", "aria-live": "polite" }, feedbackText(installation)) : null),
                        h("div", { className: "dssm-repo-actions" },
                          rowIcon("repo.detail", () => openDetail(repo, skill)),
                          rowIcon(installation?.id === repo.id && installation.path === skill.path && installation.pending && installation.action === "install" ? "repo.installing" : copies.length ? "repo.installElsewhere" : "repo." + (skill.status === "available" ? "install" : skill.status), () => openInstallation("install", repo, skill), !copies.length && skill.status !== "available"))),
                      copies.length ? h("div", { className: "dssm-repo-copies" }, copies.map(copy => renderCopy(repo, skill, copy))) : null);
      }) : h("div", { className: "dssm-empty" }, t("repo.noSkills"))) : null;
      return h("div", { key: repo.id },
        h("section", { className: "dssm-source" },
          h("div", { className: "dssm-source-head" },
            h("button", { type: "button", className: "dssm-source-toggle", "aria-expanded": open, onClick: () => setExpanded(previous => ({ ...previous, [repo.id]: !open })) }, h(IconChevronDownOutlineRegular, { size: 12, className: "dssm-fold-chevron" + (open ? " is-open" : "") }), h("div", { className: "dssm-source-label" },
              h("span", { className: "dssm-source-brand", title: "GitHub Repository" },
                h("svg", { viewBox: "0 0 16 16", width: 16, height: 16, fill: "currentColor" },
                  h("path", { d: "M8 0a8 8 0 0 0-2.53 15.59c.4.074.547-.173.547-.385 0-.19-.007-.693-.01-1.36-2.226.484-2.695-1.073-2.695-1.073-.364-.924-.89-1.17-.89-1.17-.726-.496.055-.486.055-.486.803.056 1.225.824 1.225.824.714 1.223 1.872.87 2.328.665.072-.517.28-.87.508-1.07-1.777-.202-3.645-.888-3.645-3.956 0-.874.31-1.588.823-2.148-.083-.202-.357-1.017.078-2.12 0 0 .672-.215 2.2.82A7.65 7.65 0 0 1 8 4.8c.68.003 1.365.092 2.004.27 1.527-1.035 2.197-.82 2.197-.82.437 1.103.162 1.918.08 2.12.513.56.822 1.274.822 2.148 0 3.076-1.872 3.752-3.654 3.95.288.248.544.735.544 1.482 0 1.07-.01 1.932-.01 2.195 0 .214.144.463.55.384A8.001 8.001 0 0 0 8 0Z" })
                )
              ),
              h("span", { className: "dssm-source-title" }, repo.owner + "/" + repo.name),
              h("span", { className: "dssm-count" }, skills.length),
              h("span", { className: "dssm-source-path", title: repo.owner + "/" + repo.name }, [repo.ref || t("repo.defaultBranchLabel"), repo.subdirectory].filter(Boolean).join(" · ") || (repo.owner + "/" + repo.name))
            )),
            h("span", { className: "dssm-repo-commit-badge", title: repo.commit || t("repo.notScanned") }, repo.commit ? repo.commit.slice(0, 7) : t("repo.notScanned"))),
          open ? h("div", { className: "dssm-source-body", role: "region" }, body) : null),
        repo.error ? h("div", { className: "dssm-feedback dssm-error", role: "alert" }, message(repo.error)) : null);
    });
    function select(label: string, value: string, change: (value: string) => void, options: string[][]) {
      return h(SourceSelect, { label: t(label), value, onChange: change, options: [{ value: "", label: t(label) }, ...options.map(([id, text]) => ({ value: id, label: text }))] });
    }
    const feedbackNode = feedback ? h("div", { className: "dssm-feedback" + (feedback.error ? " dssm-error" : ""), role: feedback.error ? "alert" : "status" }, feedbackText(feedback)) : null;
    const refreshProgress = refreshing ? h("div", { className: "dssm-note", role: "status", "aria-live": "polite" }, t("repo.refreshing") + " " + refreshing.index + "/" + refreshing.total + " · " + refreshing.name) : null;
    // Reserve feedback space so pending and failed writes do not move the dialog actions.
    function writeFeedback(progressKey?: string) {
      return h('div', { className: 'dssm-write-feedback', tabIndex: feedback?.error ? 0 : undefined },
        feedbackNode ?? (busy && progressKey ? h('div', { role: 'status', 'aria-live': 'polite' }, t(progressKey)) : null));
    }
    let dialog;
    if (modal) {
      let body: React.ReactNode;
            let description: string | undefined;
            let footer: React.ReactNode;
            if (modal.type === 'install') {
              body = h('div', { className: 'dssm-repo-panel', 'aria-busy': busy },
              h('div', { className: 'dssm-name' }, modal.skill.name),
              h(DestinationPicker, { t, value: destination, disabled: busy, allowAgents: true, workspaces, loading: workspacesLoading, workspaceError: workspacesError, onRetryWorkspaces: () => { void loadWorkspaces(); }, userDestinations: installRoots,
                onChange: updateDestination }),
              h('p', { className: 'dssm-note' }, t('repo.installLocationsHint')),
              h('p', { className: 'dssm-note' }, t('repo.installHint')),
              writeFeedback('repo.installProgress'));
              footer = h(react.Fragment, null, button('repo.cancel', close), button('repo.install', changeInstallation, false, !destinationReady(destination, workspaces, installRoots), false, 'repo.installing'));
            }
            if (modal.type === 'uninstall') {
              description = t('repo.uninstallHint');
              body = h('div', { className: 'dssm-repo-panel', 'aria-busy': busy },
                h('div', { className: 'dssm-name' }, modal.skill.name),
                modal.copy ? h('div', { className: 'dssm-repo-metadata' }, copyName(modal.copy)) : null,
                modal.copy?.installedRoot === 'agents' && !modal.copy.installedWorkspace ? h('p', { className: 'dssm-feedback dssm-warning', role: 'alert' }, t('repo.uninstallExternalWarning')) : null,
                writeFeedback('repo.uninstallProgress'));
              footer = h(react.Fragment, null, button('repo.cancel', close), button('repo.confirmUninstall', changeInstallation, true, !modal.copy || !copyTarget(modal.copy), true, 'repo.uninstalling'));
            }
            if (modal.type === "review" || modal.type === "rollback") {
              body = modal.detail ? h("div", { className: "dssm-repo-panel" },
                h("div", { className: "dssm-name" }, modal.skill.name),
                h('div', { className: 'dssm-repo-metadata' }, copyName(modal.copy)),
                h("div", { className: "dssm-repo-metadata" }, modal.repo.owner + "/" + modal.repo.name + " · " + modal.detail.commit?.slice(0, 7)),
                modal.detail.localModified ? h("p", { className: "dssm-feedback dssm-warning", role: "alert" }, t("repo.modified")) : null,
                modal.detail.changes.length ? h("ul", { style: { maxHeight: "240px", overflow: "auto", overflowWrap: "anywhere", paddingLeft: "20px" } }, modal.detail.changes.map(change => h("li", { key: change.path }, t("repo." + (change.kind === "modified" ? "modifiedFile" : change.kind)) + " · " + change.path))) : h("p", null, t("repo.noChanges")),
                writeFeedback('repo.updateProgress')) : readFeedback(modal, t("repo.previewLoading"));
              footer = h(react.Fragment, null, button("repo.cancel", close), modal.detail ? button(modal.detail.localModified ? "repo.overwrite" : modal.type === "rollback" ? "repo.confirmRollback" : "repo.confirmUpdate", update, false, !modal.detail.changes.length || !copyTarget(modal.copy), false, 'repo.updating') : null);
            }
      if (modal.type === "add") body = h("form", { className: "dssm-form", onSubmit: (e: React.FormEvent<HTMLFormElement>) => { e.preventDefault(); void addRepository(); } },
        [["url", "repo.url", "https://github.com/owner/repo"], ["ref", "repo.ref", t("repo.defaultBranch")], ["subdirectory", "repo.directory", t("repo.directoryHint")]].map(([key, label, placeholder]) => h("label", { className: "dssm-field", key }, h("span", { className: "dssm-label" }, t(label)), h(Input, { "aria-label": t(label), value: form[key], placeholder, maxLength: key === "url" ? 2048 : 512, required: key === "url", disabled: busy, onChange: (e: { target: { value: string } }) => setForm(previous => ({ ...previous, [key]: e.target.value })) }))),
        writeFeedback(), h("div", { className: "dssm-modal-actions" }, button("repo.cancel", close), button("repo.save", addRepository, false, !form.url.trim())));
      if (modal.type === "manage") body = h("div", { className: "dssm-repo-panel" }, h("p", { className: "dssm-desc" }, t("repo.removeHint")), refreshProgress, feedbackNode, manageRows());
      if (modal.type === "remove") {
              description = t("repo.removeHint");
              body = h("div", null, h("div", { className: "dssm-name" }, modal.repo.owner + "/" + modal.repo.name), writeFeedback());
              footer = h(react.Fragment, null, button("repo.cancel", () => setModal({ type: "manage" })), button("repo.removeConfirm", removeRepository, true, false, true));
            }
      if (modal.type === "catalog-detail" && modal.detail) body = h("div", { className: "dssm-repo-panel" }, h("div", { className: "dssm-name" }, modal.detail.name), h("p", { className: "dssm-desc" }, modal.detail.description), h("div", { className: "dssm-detail-path" }, modal.detail.origin), h("p", { className: "dssm-note" }, t("repo.installHint")), h(TextArea, { "aria-label": t("detail.body"), readOnly: true, value: modal.detail.body || "", rows: 6 }));
      if (modal.type === "catalog-detail" && !modal.detail) body = readFeedback(modal, t("repo.detailLoading"));
      if (modal.type === "catalog-install") {
        body = h("div", { className: "dssm-repo-panel", "aria-busy": busy },
        h("div", { className: "dssm-name" }, modal.target.name),
        h(DestinationPicker, { t, value: destination, disabled: busy, allowAgents: true, workspaces, loading: workspacesLoading, workspaceError: workspacesError, onRetryWorkspaces: () => { void loadWorkspaces(); }, userDestinations: installRoots, onChange: updateDestination }),
        h("p", { className: "dssm-note" }, t("repo.installLocationsHint")),
        h("p", { className: "dssm-note" }, t("repo.installHint")),
        writeFeedback('repo.installProgress'));
        footer = h(react.Fragment, null, button("repo.cancel", close), button("repo.install", confirmCatalogInstall, false, !destinationReady(destination, workspaces, installRoots), false, 'repo.installing'));
      }
      if (modal.type === "catalog-uninstall") {
        description = t('repo.uninstallHint');
        body = h('div', { className: 'dssm-repo-panel', 'aria-busy': busy },
          h('div', { className: 'dssm-name' }, modal.copy.name),
          h('div', { className: 'dssm-repo-metadata' }, catalogCopyName(modal.copy)),
          modal.copy.installedRoot === "agents" && !modal.copy.installedWorkspace ? h('p', { className: 'dssm-feedback dssm-warning', role: 'alert' }, t('repo.uninstallExternalWarning')) : null,
          writeFeedback('repo.uninstallProgress'));
        footer = h(react.Fragment, null, button('repo.cancel', close), button('repo.confirmUninstall', confirmCatalogUninstall, true, false, true, 'repo.uninstalling'));
      }
      if (modal.type === "detail" && modal.detail) body = h("div", { className: "dssm-repo-panel" }, h("div", { className: "dssm-name" }, modal.detail.name), h("p", { className: "dssm-desc" }, modal.detail.description), h("div", { className: "dssm-detail-path" }, modal.repo.owner + "/" + modal.repo.name + " · " + modal.detail.path), h("div", { className: "dssm-repo-metadata" }, t("repo.commit") + " · " + modal.detail.commit), h("p", { className: "dssm-note" }, t("repo.installHint")), h(TextArea, { "aria-label": t("detail.body"), readOnly: true, value: modal.detail.body || "", rows: 6 }));
      if (modal.type === "detail" && !modal.detail) body = readFeedback(modal, t("repo.detailLoading"));
      const title = t("repo." + (modal.type === "catalog-detail" ? "detail" : modal.type === "catalog-install" ? "install" : modal.type === "catalog-uninstall" ? "uninstall" : modal.type));
      const reading = modal.type === 'detail' || modal.type === 'catalog-detail' || modal.type === 'review' || modal.type === 'rollback';
      dialog = h(Modal, { title, description, footer, closeLabel: t("repo.close"), onClose: close },
        h('div', { ref: readResult, role: reading ? 'region' : undefined, 'aria-label': reading ? title : undefined, tabIndex: reading ? -1 : undefined }, body));
    }

    function catalogInstalled(id: string) { return catalogInstallIds.includes(id) || catalogCopiesOf(id).length > 0; }
    function catalogCopiesOf(id: string) { return sortCopies(catalogCopies.filter(copy => copy.id === id)); }
        function catalogCopyName(copy: CatalogCopy) { return locationLabel(copy); }
        function openCatalogUninstall(copy: CatalogCopy) { if (!locked.current && copy.canUninstall) { setFeedback(null); setModal({ type: "catalog-uninstall", copy }); } }
        function confirmCatalogUninstall() {
          if (!modal || modal.type !== "catalog-uninstall") return;
          const copy = modal.copy;
          return perform(async () => {
            await api("trashSkill", { target: { name: copy.name, root: copy.installedRoot, ...(copy.installedWorkspace ? { workspace: copy.installedWorkspace } : {}) } });
            if (!mounted.current) return;
            setCatalogCopies(prev => prev.filter(item => item !== copy && !(item.id === copy.id && item.installedRoot === copy.installedRoot && item.installedWorkspace === copy.installedWorkspace)));
            setFeedback({ key: "repo.uninstallSuccess", name: copy.name });
                        setModal(null);
                        await refreshAfterWrite("repo.catalog.uninstallRefreshWarning", copy.name);
          });
        }
        function renderCatalogActions(id: string, openDetail: () => void, openInstall: () => void) {
          const copies = catalogCopiesOf(id);
          return h("div", { className: "dssm-repo-actions" },
            rowIcon("repo.detail", openDetail),
            copies.length ? rowIcon("repo.installElsewhere", openInstall) : catalogInstalled(id) ? h("span", { className: "dssm-catalog-installed", role: "status" }, t("repo.installed")) : rowIcon("repo.install", openInstall));
        }
        function renderCatalogLocations(id: string) {
          const copies = catalogCopiesOf(id);
          if (!copies.length) return null;
          return h("div", { className: "dssm-repo-copies" }, copies.map(copy => h("div", { className: "dssm-repo-copy", key: JSON.stringify([copy.id, copy.installedRoot, copy.installedWorkspace || ""]) },
                      renderLocation(copy),
                      copy.canUninstall ? rowIcon("repo.uninstall", () => openCatalogUninstall(copy), false, locationLabel(copy)) : null)));
        }
    const filteredCatalogItems = catalogItems.filter(item => {
      const installed = catalogInstalled(`clawhub:${item.owner}/${item.slug}`);
      const matchesStatus = !catalogStatus || (catalogStatus === "installed" ? installed : !installed);
      return matchesStatus;
    });
    const catalogList = catalogSort === "installs" ? filteredCatalogItems.slice().sort((left, right) => (right.installs || 0) - (left.installs || 0)) :
      catalogSort === "name" ? filteredCatalogItems.slice().sort((left, right) => left.name.localeCompare(right.name)) : filteredCatalogItems;
    react.useLayoutEffect(() => {
      if (catalogLoading || catalogRevealFocus.current === undefined) return;
      const previous = catalogRevealFocus.current;
      catalogRevealFocus.current = undefined;
      if (catalogHasMore || catalogError) return;
      const added = Array.from(catalogListNode.current?.children ?? [])
        .find(row => row.hasAttribute('data-catalog-skill') && !previous.has(row.getAttribute('data-catalog-skill')!));
      const target = added?.querySelector<HTMLButtonElement>('button') ?? catalogSearch.current;
      if (target) focusWithoutRing(target);
    }, [catalogLoading, catalogHasMore, catalogError]);
    const renderCatalogItem = (item: CatalogSkillItem) => {
      const metadata = [
        item.source,
        item.downloads === undefined ? null : item.downloads.toLocaleString() + " " + t("repo.catalog.downloads"),
        item.installs === undefined ? null : item.installs.toLocaleString() + " " + t("repo.catalog.installs"),
        item.stars === undefined ? null : item.stars.toLocaleString() + " " + t("repo.catalog.stars"),
      ].filter(Boolean).join(" · ");
      return h("div", { key: item.id, className: "dssm-repo-row", 'data-catalog-skill': item.id },
              h("div", { className: "dssm-repo-head" },
                h("div", { className: "dssm-repo-main" },
                  h("div", { className: "dssm-name" }, item.name),
                  item.description ? h("div", { className: "dssm-repo-description", title: item.description }, item.description) : null,
                  h("div", { className: "dssm-meta-origin" }, metadata)
                ),
                renderCatalogActions(`clawhub:${item.owner}/${item.slug}`, () => openCatalogDetail({ catalog: "clawhub", owner: item.owner, slug: item.slug, name: item.name }), () => openCatalogInstall({ catalog: "clawhub", owner: item.owner, slug: item.slug, name: item.name }))
              ),
              renderCatalogLocations(`clawhub:${item.owner}/${item.slug}`)
            );
    };
    const catalogView = h("div", { ref: catalogListNode, className: "dssm-catalog-list", onWheel: onCatalogWheel },
      catalogList.map(renderCatalogItem),
      !catalogList.length && !catalogLoading && !catalogError ? h("div", { className: "product-capability-empty" }, t("repo.catalog.empty")) : null,
      catalogLoading && !catalogError && !catalogItems.length ? readLoading(t("repo.catalog.loading"), true) : null,
      catalogError || catalogItems.length > 0 && catalogHasMore ? h("div", {
        className: catalogError ? "dssm-feedback dssm-error" : "dssm-catalog-loading", role: catalogError ? "alert" : undefined,
      }, catalogError ? t("repo.catalog.loadError") : null, h(PrimitiveButton, {
        variant: "ghost", size: "sm", 'aria-disabled': catalogLoading, 'aria-busy': catalogLoading,
        className: catalogLoading ? 'product-control-pending' : undefined,
        onBlur: () => { catalogRevealFocus.current = undefined; },
        onClick: (event) => {
          if (catalogRequest.current) return;
          if (document.activeElement === event.currentTarget) catalogRevealFocus.current = new Set(catalogItems.map(item => item.id));
          void loadClawHubPage();
        },
      }, t(catalogError ? "repo.catalog.retry" : "repo.catalog.loadMore"))) : null,
      subsource === "clawhub" && !catalogQuery.trim() && catalogHasMore && !catalogError ? h("div", { className: "dssm-catalog-sentinel", ref: catalogSentinel, "aria-hidden": true }) : null
    );
    const clawhubSearchView = h("div", { className: "dssm-catalog-list", 'aria-busy': clawhubSearchLoading },
      clawhubSearchItems.map(renderCatalogItem),
      catalogQuery.trim() && !clawhubSearchItems.length && !clawhubSearchLoading && !clawhubSearchError ? h("div", { className: "product-capability-empty" }, t("repo.catalog.searchEmpty")) : null,
      clawhubSearchLoading && !clawhubSearchError && !clawhubSearchItems.length ? readLoading(t("repo.catalog.searchLoading"), true) : null,
      clawhubSearchError ? h("div", { className: "dssm-feedback dssm-error", role: "alert" }, t("repo.catalog.searchError"), h(PrimitiveButton, {
        ref: clawhubRetry, variant: "ghost", size: "sm", 'aria-disabled': clawhubSearchLoading, 'aria-busy': clawhubSearchLoading,
        className: clawhubSearchLoading ? 'product-control-pending' : undefined,
        onClick: () => { if (!clawhubSearchAbort.current) void fetchClawHubSearch(catalogQuery.trim()); },
      }, t("repo.catalog.retry"))) : null
    );

    const skillshVisible = skillshItems.filter(item => {
          if (!skillshStatus) return true;
          const installed = catalogInstalled(`skillsh:${item.source}/${item.skillId}`);
          return skillshStatus === "installed" ? installed : !installed;
        });
        const skillshView = h("div", { className: "dssm-catalog-list", 'aria-busy': skillshLoading },
          skillshVisible.map(item => {
            const skillshId = `skillsh:${item.source}/${item.skillId}`;
            const metadata = [item.source, item.installs === undefined ? null : item.installs.toLocaleString() + " " + t("repo.catalog.installs")].filter(Boolean).join(" · ");
            return h("div", { key: item.id, className: "dssm-repo-row" },
              h("div", { className: "dssm-repo-head" },
                h("div", { className: "dssm-repo-main" },
                  h("div", { className: "dssm-name" }, item.name),
                  h("div", { className: "dssm-meta-origin" }, metadata)
                ),
                renderCatalogActions(skillshId, () => openCatalogDetail({ catalog: "skillsh", source: item.source, skillId: item.skillId, name: item.name }), () => openCatalogInstall({ catalog: "skillsh", source: item.source, skillId: item.skillId, name: item.name }))
              ),
              renderCatalogLocations(skillshId)
            );
          }),
          skillshQuery.trim() && !skillshVisible.length && !skillshLoading && !skillshError ? h("div", { className: "product-capability-empty" }, t("repo.catalog.skillshEmpty")) : null,
          skillshLoading && !skillshError && !skillshItems.length ? readLoading(t("repo.catalog.skillshLoading"), true) : null,
          skillshError ? h("div", { className: "dssm-feedback dssm-error", role: "alert" }, t("repo.catalog.skillshError"), h(PrimitiveButton, {
            ref: skillshRetry, variant: "ghost", size: "sm", 'aria-disabled': skillshLoading, 'aria-busy': skillshLoading,
            className: skillshLoading ? 'product-control-pending' : undefined,
            onClick: () => { if (!skillshAbort.current) void fetchSkillshResults(skillshQuery.trim()); },
          }, t("repo.catalog.retry"))) : null
        );

    const subsourceToolbar = h("div", { className: "dssm-subsources" },
      h("button", { type: "button", className: "dssm-subsource-btn" + (subsource === "github" ? " on" : ""), "aria-pressed": subsource === "github", onClick: () => selectSubsource("github") }, t("repo.subsource.github") + " (" + (repoLoaded ? repos.length : "—") + ")"),
      h("button", { type: "button", className: "dssm-subsource-btn" + (subsource === "clawhub" ? " on" : ""), "aria-pressed": subsource === "clawhub", onClick: () => selectSubsource("clawhub") }, t("repo.subsource.clawhub")),
      h("button", { type: "button", className: "dssm-subsource-btn" + (subsource === "skillsh" ? " on" : ""), "aria-pressed": subsource === "skillsh", onClick: () => selectSubsource("skillsh") }, t("repo.subsource.skillsh"))
    );

    const filtersRow = subsource === "github" ? h("div", { className: "dssm-filters" },
        h("div", { className: "dssm-source-filter" }, select("repo.all", source, setSource, repos.map((r) => [r.id, r.owner + "/" + r.name]))),
        h("div", { className: "dssm-status-filter" }, select("repo.states", status, (value) => { setStatus(value); setExpanded({}); }, ["available", "installed", "update", "conflict", "invalid"].map((s) => [s, t("repo." + s)]))),
        h(Input, { ref: repositorySearch, className: "dssm-search", "aria-label": t("repo.search"), placeholder: t("repo.search"), value: query, onChange: (e: { target: { value: string } }) => { setQuery(e.target.value); setExpanded({}); } }),
        repositoryFilterActions()
      ) : subsource === "clawhub" ? h("div", { className: "dssm-filters dssm-catalog-filters" },
              !catalogQuery.trim() ? h("div", { className: "dssm-catalog-sort-filter" }, select("repo.subsource.popular", catalogSort, setCatalogSort, [["installs", t("repo.sort.installs")], ["name", t("repo.sort.name")]])) : null,
              !catalogQuery.trim() ? h("div", { className: "dssm-catalog-status-filter" }, select("repo.catalog.states", catalogStatus, setCatalogStatus, [["available", t("repo.available")], ["installed", t("repo.installed")]])) : null,
              h(Input, { ref: catalogSearch, className: "dssm-search", maxLength: 100, "aria-label": t("repo.catalog.searchClawhub"), placeholder: t("repo.catalog.searchClawhub"), value: catalogQuery, onChange: (e: { target: { value: string } }) => updateClawHubQuery(e.target.value) })
            ) : subsource === "skillsh" ? h("div", { className: "dssm-filters dssm-catalog-filters dssm-skillsh-filters" },
              h("div", { className: "dssm-catalog-status-filter" }, select("repo.catalog.states", skillshStatus, setSkillshStatus, [["available", t("repo.catalog.uninstalled")], ["installed", t("repo.installed")]])),
              h(Input, { ref: skillshSearch, className: "dssm-search", maxLength: 100, "aria-label": t("repo.catalog.searchSkillsh"), placeholder: t("repo.catalog.searchSkillsh"), value: skillshQuery, onChange: (e: { target: { value: string } }) => updateSkillshQuery(e.target.value) })
            ) : null;

    const content = h("div", { key: "repositories", ref: repositoryArea, id: "dssm-scope-panel", role: "tabpanel", "aria-labelledby": "dssm-tab-repositories", className: "dssm-repo-panel", "aria-busy": busy }, h("style", null, CSS),
      subsourceToolbar,
      subsource === "github" ? h("p", { className: "dssm-desc" }, t("repo.hint")) : subsource === "clawhub" && !catalogQuery.trim() ? h("p", { className: "dssm-desc" }, t("repo.subsource.catalogNote")) : null,
      filtersRow,
      catalogWarnings.map(warning => h("div", { key: warning.id, className: "dssm-feedback dssm-error", role: "alert" }, warning.id + " · " + message(warning))),
      !modal ? feedbackNode : null, !modal ? refreshProgress : null, !modal && busy && !refreshing ? h("div", { className: "dssm-note", role: "status" }, t("repo.loading")) : null,
      subsource === "github" ? (!repoLoaded ? (feedback ? null : readLoading(t("repo.loading"), true)) : repos.length ? groups : h("div", { className: "product-capability-empty" }, t("repo.empty"))) :
        subsource === "skillsh" ? skillshView : catalogQuery.trim() ? clawhubSearchView : catalogView,
      dialog);
    return { content, focusSource: (origin: InstallSource, name: string) => { setSource(origin.id); setQuery(name); setStatus(""); setExpanded({ [origin.id]: true }); } };
  };
}
