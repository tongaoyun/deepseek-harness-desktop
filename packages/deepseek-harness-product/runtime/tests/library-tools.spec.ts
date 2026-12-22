/** Library tools as the model calls them. */
import type { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { expect, it, vi } from 'vitest'
import { registerLibraryTools } from '../src/library-tools.ts'
import { toolHost } from './tool-host.ts'

const LIBRARY = '11111111-1111-4111-8111-111111111111'
const ENTRY = '22222222-2222-4222-8222-222222222222'
const text = { entryId: ENTRY, name: '退货规则.docx', status: 'READY', text: '七天内可退货', offset: 0, nextOffset: 6, totalCharacters: 20, truncated: false }

async function fixture(result: unknown) {
  const ctx = await toolHost()
  const invoke = vi.fn(async () => result)
  const plugin = ctx.plugin({ inject: ['tools'], apply(scope: Context) { registerLibraryTools(scope, { invoke }) } })
  await plugin.await()
  const call = (name: string, args: Record<string, unknown>) => executeToolFixture(ctx, {
    callId: ToolCallId(name), name, arguments: args, signal: new AbortController().signal,
  })
  return { ctx, plugin, invoke, call }
}

it('reads one part of a document and tells the model where to continue', async () => {
  const b = await fixture(text)
  const result = await b.call('read_library_file', { libraryId: LIBRARY, entryId: ENTRY })
  expect(JSON.parse(result.value as string)).toEqual({ name: '退货规则.docx', totalCharacters: 20, truncatedSource: false, nextOffset: 6, text: '七天内可退货' })
  expect(b.invoke).toHaveBeenCalledWith('runtime.library.text', { libraryId: LIBRARY, entryId: ENTRY, offset: 0 }, expect.any(AbortSignal))
})

it.each([['PENDING', 'Try again'], ['UNSUPPORTED', 'attach it'], ['FAILED', 'attach it']])('explains %s text instead of returning an empty document', async (status, hint) => {
  const b = await fixture({ ...text, status, text: '', nextOffset: null, totalCharacters: 0 })
  expect((await b.call('read_library_file', { libraryId: LIBRARY, entryId: ENTRY })).value).toContain(hint)
})

it('withdraws both tools with the plugin', async () => {
  const b = await fixture(text)
  expect(b.ctx.tools.get('search_library')).toBeDefined()
  await b.plugin.dispose()
  expect(b.ctx.tools.get('search_library')).toBeUndefined()
  expect(b.ctx.tools.get('read_library_file')).toBeUndefined()
})
