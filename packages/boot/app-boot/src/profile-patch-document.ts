/** Source-preserving operations on an editable profile patch. */
import type { EntryOptions } from '@deepseek-ai/cordis-plugin-loader'
import { isNode, isSeq, parseDocument, type Document, type YAMLSeq } from 'yaml'

/** Parse a profile patch for editing without evaluating its Cordis expressions.
 * @param text YAML source.
 * @returns The document and its top-level sequence.
 */
export function parseProfilePatchDocument(text: string): { document: Document; sequence: YAMLSeq } {
  const document = parseDocument(text, {
    customTags: [{ tag: 'tag:yaml.org,2002:js', resolve: (value: string) => value }],
  })
  if (document.errors[0] !== undefined) throw document.errors[0]
  if (!isSeq(document.contents)) throw new Error('Profile patch must be a YAML sequence')
  return { document, sequence: document.contents }
}

/** Remove one override and preserve the preceding comment, including a file header.
 * @param document Patch being edited.
 * @param sequence Top-level sequence in the patch.
 * @param index Position of the override.
 */
export function removeProfilePatchItem(document: Document, sequence: YAMLSeq, index: number): void {
  const [item] = sequence.items.splice(index, 1)
  const comment = isNode(item) && item.commentBefore
  if (!comment) return
  const next = sequence.items[index]
  if (isNode(next)) next.commentBefore = next.commentBefore ? `${comment}\n${next.commentBefore}` : comment
  else if (sequence.items.length === 0) sequence.commentBefore = comment
  else document.comment = document.comment ? `${comment}\n${document.comment}` : comment
}

/** Include the nested group entries that profile patches can address.
 * @param rows Composed profile entries.
 * @returns Entries in depth-first order.
 */
export function flattenProfileEntries(rows: EntryOptions[]): EntryOptions[] {
  return rows.flatMap(row => [row, ...(row.group && Array.isArray(row.config) ? flattenProfileEntries(row.config as EntryOptions[]) : [])])
}
