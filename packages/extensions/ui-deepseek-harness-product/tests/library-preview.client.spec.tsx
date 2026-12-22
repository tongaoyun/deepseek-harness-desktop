// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { zh as commonZh } from '@deepseek-ai/dsh-client-locale/src/locales/zh.ts'
import { ProductError } from '@deepseek-harness/product/errors'
import { LibraryDocument } from '../src/client/LibraryDocument.tsx'
import { LibraryPreview } from '../src/client/LibraryPreview.tsx'
import { zh } from '../src/locales.ts'

const t = makeTranslate(zh, commonZh)
const registered: readonly never[] = []
const documents = { definitions: { subscribe: () => () => {}, getSnapshot: () => registered }, viewers: () => registered }
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

it.each([
  { code: 'LIBRARY_PREVIEW_TOO_LARGE', text: zh.libraryPreviewTooLarge, retry: false },
  { code: 'EXTERNAL_SERVICE_ERROR', text: zh.libraryReadFailed, retry: true },
])('offers a retry only when reading $code again can succeed', async ({ code, text, retry }) => {
  vi.stubGlobal('deepseekHarnessProduct', {
    invoke: async () => { throw new ProductError(code, 'private detail', retry) }, cancel: vi.fn(), subscribe: () => () => {},
  })
  const now = '2026-12-20T01:00:00Z'
  const Document = LibraryDocument as (props: object) => ReactNode
  render(<LibraryPreview t={t} onClose={() => {}} renderFactorySlot={(_name, props) => <Document {...props} documents={documents} t={t} />}
    entry={{ id: '22222222-2222-4222-8222-222222222222', libraryId: '11111111-1111-4111-8111-111111111111', parentId: null, name: '大文件.pdf',
      kind: 'FILE', sha256: 'a'.repeat(64), mediaType: 'application/pdf', sizeBytes: 90_000_000, version: 1, createdAt: now, updatedAt: now }} />)
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain(text)
  expect(alert.textContent).not.toContain('private detail')
  expect(screen.queryByRole('button', { name: t('retry') }) !== null).toBe(retry)
  expect(screen.getByRole('button', { name: zh.libraryDownload })).toBeDefined()
})
