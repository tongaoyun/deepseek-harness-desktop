/**
 * Agency 客户端词条字典。zh 为 key 集真相源；en 用 satisfies 校验 key 与 zh
 * 完全一致（缺 key 或多余 key 均为编译错误）。模板占位符使用平台约定的
 * {word} 形式（locale 服务 translate 以 /\{(\w+)\}/g 替换）。
 */
import { customEn, customZh } from './custom-locales.ts'
import { teamEn, teamZh } from './team-locales.ts'

/** 简体中文词条（key 集真相源）。 */
export const zh = {
  'expert.use': '使用',
  'expert.abilities': '能做什么', 'expert.instructions': '查看完整说明', 'expert.connectors': '需要的连接器',
  'expert.connectorReady': '{name}：可用', 'expert.connectorMissing': '{name}：不可用',
  'expert.connectorsHint': '可以先使用专家，但不可用的连接器查不到数据。请到“插件 → 连接器”中检查。',
  'code.copy': '复制',
  'code.copied': '已复制',
  'markdown.footnotes': '脚注',
  'custom.importHint': '选择 AgentSpec 目录或 ZIP，导入后核对并保存。创建新专家请使用对话创建。',
  'custom.importPackage': '导入专家包',
  'creation.expert': '创建专家',
  'creation.expertPrompt': '帮我创建一个「……」专家，擅长「……」。我的行业背景和相关经验是：\n\n请通过对话了解需求，生成专家说明及所需参考资料，确认后直接保存到我的专家。',
  'creation.teamPrompt': '帮我创建一个专家团，用于「……」。请通过对话了解目标，从现有专家中选择成员并设计分工、交付要求和主理人规则，确认后直接保存到我的专家团。',
  'bulk.enable': '启用当前列表',
  'bulk.disable': '停用当前列表',
  'bulk.title': '批量修改个人启用状态？',
  'bulk.description': '将{action}当前列表中的 {count} 位专家。仅处理本次确认的专家，已删除或冲突的专家会跳过。',
  'bulk.enableVerb': '启用',
  'bulk.disableVerb': '停用',
  'bulk.confirm': '确认修改',
  'company.retry': '重试加载',
  ...customZh,
  ...teamZh,
  'discovery.search': '搜索名称、领域或关键词',
  'discovery.refine': '仅显示最相关的 8 位专家，请补充关键词缩小范围。',
  'discovery.working': '正在处理…',
  'discovery.conflict': '名称冲突',
  'discovery.enableSelect': '启用并选择',
  'discovery.noResults': '没有匹配的专家，请尝试其他关键词。',
  'discovery.browse': '还没有启用专家，可从下面直接选择。',
  'discovery.empty': '还没有可用的专家。',
  'discovery.enabledInsertFailed': '专家已启用，但未能插入标签，请重试选择。',
  'settings.nav': '专家',
  'settings.title': '专家套件',
  'settings.loading': '正在加载专家…',
  'settings.submissions': '提交记录',
  'settings.enabled': '已启用',
  'settings.disabled': '未启用',
  'settings.scope': '专家套件目录',
  'settings.market.empty': '市场还没有专家，审核发布后会展示在这里。',
  'settings.market.hint': '在市场发现公司成员发布的专家套件，在「我的」管理个人专家和专家团。',
  'settings.source.company': '市场',
  'settings.more': '更多操作',
  'settings.filter.category': '分类',
  'settings.filter.status': '状态',
  'settings.filter.allStatuses': '全部状态',
  'settings.filter.allCategories': '全部分类',
  'settings.search': '搜索',
  'settings.search.placeholder': '搜索专家、职责或领域',
  'settings.viewPrompt': '查看',
  'settings.promptClose': '关闭',
  'dialog.close': '关闭弹窗',
  'settings.empty': '没有匹配的专家，请更换关键词或筛选条件。',
  'settings.empty.reset': '清除筛选',
  'error.conflict': '配置已被其他窗口修改。',
  'error.conflict.refreshed': '配置已被其他窗口修改，已为您刷新。',
  'error.conflict.refreshFailed': '配置已被其他窗口修改，但刷新失败，请手动刷新。',
  'error.insertFailed': '未能插入专家标签，请重试。',
  'btn.refresh': '刷新',
  'summary.countEnabled': '{total} · 已启用 {enabled}',
  'button.title': '召唤专家',
} satisfies Record<string, string>

/** agency 命名空间词条 key 联合。 */
export type AgencyKey = keyof typeof zh

/** 英文词条，key 完整性由 satisfies 在编译期保证。 */
export const en = {
  'expert.use': 'Use',
  'expert.abilities': 'What it does', 'expert.instructions': 'Show full instructions', 'expert.connectors': 'Connectors it needs',
  'expert.connectorReady': '{name}: available', 'expert.connectorMissing': '{name}: unavailable',
  'expert.connectorsHint': 'You can use the expert now, but unavailable connectors return no data. Check them under Plugins → Connectors.',
  'code.copy': 'Copy',
  'code.copied': 'Copied',
  'markdown.footnotes': 'Footnotes',
  'custom.importHint': 'Choose an AgentSpec directory or ZIP, then review and save. Use chat to create a new expert.',
  'custom.importPackage': 'Import expert package',
  'creation.expert': 'Create expert',
  'creation.expertPrompt': 'Help me create an expert in […]. My background and experience: […]. Clarify my needs in chat, generate the instructions and reference files, then save to Mine after confirmation.',
  'creation.teamPrompt': 'Help me create an expert team for […]. Clarify the goal in chat, select existing experts and design duties, deliverables and coordinator rules, then save to Mine after confirmation.',
  'bulk.enable': 'Enable current list',
  'bulk.disable': 'Disable current list',
  'bulk.title': 'Change personal activation in bulk?',
  'bulk.description': '{action} {count} experts in this list. Only these confirmed experts are affected; removed or conflicted entries are skipped.',
  'bulk.enableVerb': 'Enable',
  'bulk.disableVerb': 'Disable',
  'bulk.confirm': 'Confirm changes',
  'company.retry': 'Retry loading',
  ...customEn,
  ...teamEn,
  'discovery.search': 'Search names, fields or keywords',
  'discovery.refine': 'Showing the 8 most relevant experts. Add keywords to narrow the results.',
  'discovery.working': 'Working…',
  'discovery.conflict': 'Name conflict',
  'discovery.enableSelect': 'Enable and select',
  'discovery.noResults': 'No matching experts. Try a different keyword.',
  'discovery.browse': 'No experts enabled yet. Choose one below.',
  'discovery.empty': 'No experts available yet.',
  'discovery.enabledInsertFailed': 'The expert is enabled, but its reference could not be inserted. Try selecting it again.',
  'settings.nav': 'Experts',
  'settings.title': 'Expert Kits',
  'settings.loading': 'Loading experts…',
  'settings.submissions': 'Submissions',
  'settings.enabled': 'Enabled',
  'settings.disabled': 'Disabled',
  'settings.scope': 'Expert kit catalog',
  'settings.market.empty': 'No experts in the marketplace yet. Approved publications will appear here.',
  'settings.market.hint': 'Discover expert kits published by colleagues, and manage personal experts and teams in Mine.',
  'settings.source.company': 'Marketplace',
  'settings.more': 'More actions',
  'settings.filter.category': 'Category',
  'settings.filter.status': 'Status',
  'settings.filter.allStatuses': 'All statuses',
  'settings.filter.allCategories': 'All categories',
  'settings.search': 'Search',
  'settings.search.placeholder': 'Search experts, roles, or domains',
  'settings.viewPrompt': 'View',
  'settings.promptClose': 'Close',
  'dialog.close': 'Close dialog',
  'settings.empty': 'No matching experts. Try another keyword or filter.',
  'settings.empty.reset': 'Clear filters',
  'error.conflict': 'Settings were changed in another window.',
  'error.conflict.refreshed': 'Settings were changed in another window and have been refreshed.',
  'error.conflict.refreshFailed': 'Settings were changed in another window, but refresh failed. Please refresh manually.',
  'error.insertFailed': 'The expert reference could not be inserted. Please try again.',
  'btn.refresh': 'Refresh',
  'summary.countEnabled': '{total} · {enabled} enabled',
  'button.title': 'Summon expert',
} satisfies Record<AgencyKey, string>

/** 按指定语言读取词条，供没有 `t` 的引用、确认和草稿操作使用。
 * @param locale 界面语言。
 * @param key 词条键。
 * @param params 占位符的值；缺少的占位符保留原样。
 * @returns 替换占位符后的文案。
 */
export function agencyText(locale: 'zh' | 'en', key: AgencyKey, params: Readonly<Record<string, string | number>> = {}): string {
  const text: string = (locale === 'en' ? en : zh)[key]
  return text.replace(/\{(\w+)\}/gu, (match, name: string) => String(params[name] ?? match))
}
