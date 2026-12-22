// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
vi.mock('react-dom', async original => ({ ...await original<typeof import('react-dom')>(), createPortal: (children: React.ReactNode) => children }))
import { LibraryCard, LibraryConfirm } from '../../src/client/library-ui.tsx'
import { PromptDialog } from '../../src/client/prompt-dialog.ts'

test('专家开关把名称交给宿主 label，读屏能读到专家名', () => {
  const html = renderToStaticMarkup(React.createElement(LibraryCard, {
    name: '评审专家',
    avatar: null,
    metadata: '工程',
    description: '说明',
    enabled: true,
    enabledLabel: '已启用',
    disabledLabel: '未启用',
    toggle: () => undefined,
    actions: null,
    moreItems: [],
    moreLabel: '更多操作',
  }))
  assert.match(html, /role="switch"[^>]*aria-label="评审专家：已启用"|aria-label="评审专家：已启用"[^>]*role="switch"/)
})

test('弹窗右上角的关闭按钮与页脚动作不同名，避免同名二义', () => {
  // 宿主把 closeLabel 直接作为 × 的 aria-label；复用例文会让一个可访问名对应两个按钮。
  const nameCount = (html: string, name: string): number =>
    (html.match(new RegExp(`aria-label="${name}"`, 'g')) ?? []).length
    + (html.match(new RegExp(`>${name}</button>`, 'g')) ?? []).length
  const confirm = renderToStaticMarkup(React.createElement(LibraryConfirm, {
    closeLabel: 'Close dialog',
    title: '放弃修改',
    confirmLabel: '放弃',
    cancelLabel: '继续编辑',
    confirm: () => undefined,
    close: () => undefined,
  }))
  assert.equal(nameCount(confirm, '继续编辑'), 1, '× 不应复用取消文案')
  assert.match(confirm, /aria-label="Close dialog"/)
  const described = renderToStaticMarkup(React.createElement(LibraryConfirm, {
    closeLabel: '关闭弹窗',
    title: '删除专家',
    description: '删除后不能恢复。',
    confirmLabel: '删除',
    cancelLabel: '取消',
    danger: true,
    confirm: () => undefined,
    close: () => undefined,
  }))
  assert.match(described, /class="[^" ]*description[^" ]*">删除后不能恢复。/)
  assert.match(described, /is-danger/)
  const prompt = renderToStaticMarkup(React.createElement(PromptDialog, {
    dialogCloseLabel: '关闭弹窗',
    value: { name: '专家', prompt: '正文' },
    title: '提示词',
    closeLabel: '关闭',
    onClose: () => undefined,
  }))
  assert.equal(nameCount(prompt, '关闭'), 1, '× 不应复用页脚关闭文案')
})
