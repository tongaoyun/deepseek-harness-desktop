import { TextSearchIndex } from '@deepseek-ai/dsh-util-text-search'
import { createMentionDirectory, expertSearchKeys } from '../../src/client/catalog-search.ts'
import { TEST_TEAMS } from '../fixtures/teams.ts'
import { describe, expect, it, vi } from 'vitest'
import { insertExpertReference, type ReferenceInsertionTarget } from '../../src/client/reference-insertion.ts'
import { composerProjection } from '../helpers/composer-projection.ts'
import { insertTeamReference, teamReference } from '../../src/client/team-reference.ts'

const reference = { source: 'agency', ref: 'expert', label: '专家', clipboardText: '@专家' }
function input(initial: string) {
  let draft = initial
  let draftRev = 4
  const notices: string[] = []
  const target: ReferenceInsertionTarget = {
    state: { getSnapshot: () => ({ ...composerProjection(draft, []), draftRev }) },
    insertReference: (_ref, span) => {
      if (span.draftRev !== draftRev) return false
      draft = draft.slice(0, span.start) + '\uFFFC ' + draft.slice(span.end)
      draftRev++
      return true
    },
    insertText: (text, span) => {
      if (span.draftRev !== draftRev) return false
      draft = draft.slice(0, span.start) + text + draft.slice(span.end)
      draftRev++
      return true
    },
    notify: (_level, text) => { notices.push(text) },
  }
  return { target, snapshot: () => target.state.getSnapshot(), notices }
}

it('keeps interleaved searches in the same division bound to their own snapshot', () => {
  const directory = createMentionDirectory()
  const snapshot = (name: string) => ({ revision: 1, enabled: new Set(['review']), experts: [{
    slug: 'review', name, nameEn: name, description: '', descriptionEn: '', emoji: '',
    division: 'engineering', divisionZh: '工程', divisionEn: 'Engineering', custom: true,
  }] })
  const old = directory.division(snapshot('Earlier'), 'engineering')
  const next = directory.division(snapshot('Later'), 'engineering')
  expect(next.search('Later')).toEqual(next.experts)
  expect(old.search('Earlier')).toEqual(old.experts)
  expect(next.search('Earlier')).toEqual([])
})

it('reuses the team index only within the same enabled snapshot', () => {
  const directory = createMentionDirectory()
  const team = TEST_TEAMS[0]
  const snapshot = { revision: 1, enabledTeams: [team.id], enabledExperts: [], teams: [team] }
  const index = directory.teamIndex(snapshot)
  expect(directory.teamIndex(snapshot)).toBe(index)
  expect(index.search('')).toEqual([team])
  expect(directory.teamIndex({ ...snapshot, enabledTeams: [] }).search('')).toEqual([])
})

describe('选择专家时自动填入任务示例', () => {
  it.each([false, true])('混合引用中替换团队，确认期间草稿变化时不再追问或写入 (%s)', async (changed) => {
    const team = TEST_TEAMS[0]
    const ref = teamReference(team)
    const file = '@[文件](guide.md)'
    let draftRev = 7
    const insertReference = vi.fn(() => true)
    const target = { insertReference, state: { getSnapshot: () => ({
      draftRev, draft: `${file} ${ref.clipboardText} 需求`, occurrences: [
        { source: ref.source, offset: file.length + 1, length: ref.clipboardText.length },
        { source: 'file', offset: 0, length: file.length },
      ],
    }) } }
    const confirm = vi.fn(async () => { if (changed) draftRev++; return true })
    expect(await insertTeamReference(target, team, '示例', undefined, 'zh', confirm)).toBe(!changed)
    expect(confirm).toHaveBeenCalledTimes(changed ? 1 : 2)
    if (changed) expect(insertReference).not.toHaveBeenCalled()
    else expect(insertReference).toHaveBeenCalledExactlyOnceWith(ref, { start: 2, end: 3, draftRev: 7 })
  })

  it('异步确认期间草稿变化时停止插入，不覆盖用户的新内容', async () => {
    const value = input('原始需求')
    const result = await insertTeamReference(value.target, TEST_TEAMS[0], '示例', undefined, 'en', async () => {
      value.target.insertReference(reference, { start: 0, end: 0, draftRev: 4 })
      return true
    })
    expect(result).toBe(false)
    expect(value.snapshot().draft).not.toContain('示例')
  })
  it('用户拒绝替换团队时返回取消，不写入也不提示', async () => {
    const value = input('原始需求')
    const state = value.target.state.getSnapshot()
    const target = { ...value.target, state: { getSnapshot: () => ({ ...state,
      occurrences: [{ source: 'agency-agents:teams', offset: 0, length: 1 }] }) } }
    expect(await insertTeamReference(target, TEST_TEAMS[0], undefined, undefined, 'zh', async () => false)).toBe('cancelled')
    expect(value.snapshot().draft).toBe('原始需求')
    expect(value.notices).toEqual([])
  })
  it('团队使用独立的原生引用，空白草稿填入示例且不发送', async () => {
    const value = input('')
    expect(teamReference(TEST_TEAMS[0])).toMatchObject({ source: 'agency-agents:teams', ref: TEST_TEAMS[0].id, label: '产品方案评审团' })
    expect(await insertTeamReference(value.target, TEST_TEAMS[0])).toBe(true)
    expect(value.snapshot().draft).toContain(TEST_TEAMS[0].examples[0])
  })
  it('已有正文选择团队不会覆盖草稿，也不添加默认示例', async () => {
    const value = input('请保留我的需求')
    expect(await insertTeamReference(value.target, TEST_TEAMS[0])).toBe(true)
    expect(value.snapshot().draft).toBe('@专家 请保留我的需求')
  })
  it('仅有团队触发词时，选中后仍填入默认示例', async () => {
    const value = input('@产品')
    expect(await insertTeamReference(value.target, TEST_TEAMS[0], undefined, { start: 0, end: 3, draftRev: 4 })).toBe(true)
    expect(value.snapshot().draft).toContain(TEST_TEAMS[0].examples[0])
  })
  it('名称前缀排在简介子串之前，支持全角与多关键词', () => {
    const builder = { slug: 'builder', name: '开发专家', nameEn: 'Builder', division: '', description: 'Build a guide' }
    const designer = { ...builder, slug: 'designer', nameEn: 'UI designer' }
    const index = new TextSearchIndex([builder, designer], expertSearchKeys)
    expect(index.search('ＵＩ')).toEqual([designer, builder])
    expect(index.search('dsg 开发')).toEqual([designer])
  })
  it('已有多枚剪贴板引用时按 detect 坐标追加专家和示例', () => {
    const value = input('\uFFFC \uFFFC ')
    insertExpertReference(value.target, reference, '示例任务')
    expect(value.snapshot().draft).toBe('@专家 @专家 @专家 \n\n示例任务')
  })
  it('已有引用后的 @ 触发区间仍以 detect 坐标替换', () => {
    const value = input('\uFFFC @UI')
    insertExpertReference(value.target, reference, '示例任务', { start: 2, end: 5, draftRev: 4 })
    expect(value.snapshot().draft).toBe('@专家 @专家 \n\n示例任务')
  })
  it('空白正文保留原生引用并填入一次示例', () => {
    const value = input('')
    expect(insertExpertReference(value.target, reference, '示例任务')).toBe(true)
    expect(value.snapshot().draft).toBe('@专家 \n\n示例任务')
    insertExpertReference(value.target, reference, '其他示例')
    expect(value.snapshot().draft).toBe('@专家 @专家 \n\n示例任务')
  })
  it('有正文时仅插入引用，不追加或覆盖用户需求', () => {
    const value = input('我的需求\n保持内容')
    insertExpertReference(value.target, reference, '示例任务')
    expect(value.snapshot().draft).toBe('@专家 我的需求\n保持内容')
  })
  it('@ 候选用原触发区间替换，排除触发词后判断空白正文', () => {
    const value = input('@UX')
    expect(insertExpertReference(value.target, reference, '示例任务', { start: 0, end: 3, draftRev: 4 })).toBe(true)
    expect(value.snapshot().draft).toBe('@专家 \n\n示例任务')
  })
  it('过期触发区间不插入标签，也不写示例', () => {
    const value = input('@UX')
    expect(insertExpertReference(value.target, reference, '示例任务', { start: 0, end: 3, draftRev: 3 })).toBe(false)
    expect(value.snapshot().draft).toBe('@UX')
  })
  it('键盘选择时引用和示例各产生一次修订', () => {
    const value = input('@UX')
    expect(insertExpertReference(value.target, reference, '示例任务', { start: 0, end: 3, draftRev: 4 })).toBe(true)
    expect(value.snapshot()).toMatchObject({ draft: '@专家 \n\n示例任务', draftRev: 6 })
  })
  it('编辑器拒绝团队选择时正文和示例都不变', async () => {
    const value = input('原始正文')
    const target = { ...value.target, insertReference: () => false }
    expect(await insertTeamReference(target, TEST_TEAMS[0], '示例', undefined, 'zh', async () => true)).toBe(false)
    expect(value.snapshot()).toMatchObject({ draft: '原始正文', draftRev: 4 })
  })
  it('完成团队选择前写入已确认的示例，不留下延迟的草稿修改', async () => {
    const value = input('保留原始正文')
    expect(await insertTeamReference(value.target, TEST_TEAMS[0], '团队示例', undefined, 'zh', async () => true)).toBe(true)
    expect(value.snapshot().draft).toBe('@专家 保留原始正文\n\n团队示例')
    expect(value.notices).toEqual([])
  })
  it('取消追加示例时仍选择团队并保留原始正文', async () => {
    const value = input('原始正文')
    expect(await insertTeamReference(value.target, TEST_TEAMS[0], '团队示例', undefined, 'zh', async () => false)).toBe(true)
    expect(value.snapshot().draft).toBe('@专家 原始正文')
    expect(value.notices).toEqual([])
  })
})
