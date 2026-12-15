import type { ReferenceInsert, TokenSpan } from '@deepseek-ai/dsh-client-ui-input-trigger/client'

/** 输入机暴露给工具栏的最小原子引用写入面，避免依赖 slot 的非标准 owner 参数。 */
export interface ReferenceInsertionTarget {
  readonly state: {
    getSnapshot(): {
      readonly draft: string
      readonly draftRev: number
      readonly occurrences?: ReadonlyArray<{ readonly source: string; readonly offset: number; readonly length?: number }>
    }
  }
  insertReference(reference: ReferenceInsert, span: TokenSpan, appendText?: string): boolean
  notify?(level: 'info' | 'error', text: string): void
}

type Snapshot = ReturnType<ReferenceInsertionTarget['state']['getSnapshot']>

/** 将剪贴板文本和待替换的引用统一映射到编辑器坐标。
 * @param snapshot 当前草稿。
 * @param trigger 原生触发区间。
 * @param replaceSource 需要替换的引用来源。
 * @returns 本次编辑的区间及是否保留了任务正文。
 */
export function referenceEdit(snapshot: Snapshot, trigger?: TokenSpan, replaceSource?: string) {
  const chunks: string[] = []
  let cursor = 0
  let removed = 0
  let span = trigger
  for (const item of [...(snapshot.occurrences ?? [])].sort((a, b) => a.offset - b.offset)) {
    const length = item.length ?? 1
    if (item.offset < cursor || length < 1 || item.offset + length > snapshot.draft.length) continue
    if (!span && item.source === replaceSource) {
      const start = item.offset - removed
      span = { start, end: start + 1, draftRev: snapshot.draftRev }
    }
    chunks.push(snapshot.draft.slice(cursor, item.offset), '\uFFFC')
    cursor = item.offset + length
    removed += length - 1
  }
  const draft = chunks.join('') + snapshot.draft.slice(cursor)
  if (!span) {
    let end = 0
    while (draft[end] === '\uFFFC') {
      end += 1
      if (/\s/u.test(draft[end] ?? '') && draft[end] !== '\n') end += 1
    }
    span = { start: end, end, draftRev: snapshot.draftRev }
  }
  const remaining = draft.slice(0, span.start) + draft.slice(span.end)
  return { span, hasBody: /[^\s\uFFFC]/u.test(remaining) }
}

/** 在当前草稿中插入专家，已有正文时不自动追加示例。
 * @param target 当前会话输入框。
 * @param reference 原生引用。
 * @param example 空白任务的示例。
 * @param triggerSpan 可选的触发区间。
 * @returns 编辑器是否接受此次修改。
 */
export function insertExpertReference(target: ReferenceInsertionTarget | undefined, reference: ReferenceInsert, example?: string, triggerSpan?: TokenSpan): boolean {
  if (!target) return false
  const { span, hasBody } = referenceEdit(target.state.getSnapshot(), triggerSpan)
  return !hasBody && example !== undefined ? target.insertReference(reference, span, '\n\n' + example) : target.insertReference(reference, span)
}
