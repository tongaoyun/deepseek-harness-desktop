import { Button, Modal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { TextArea } from './plugin-ui.ts'
import React from 'react'

/** 提示词正文独立滚动，标题和关闭操作保留在视口内；焦点由原生弹窗管理。 */
export function PromptDialog(props: {
  readonly value: { name: string; prompt: string }
  readonly title: string
  readonly closeLabel: string
  readonly dialogCloseLabel: string
  readonly onClose: () => void
}): React.ReactElement {
  return React.createElement(Modal, {
    open: true,
    closeLabel: props.dialogCloseLabel,
    title: props.title,
    className: 'aag-theme aag-host-modal aag-prompt-modal',
    contentClassName: 'aag-prompt-content',
    onClose: props.onClose,
    footer: [
      React.createElement(Button, { key: 'close', variant: 'primary', ...{ 'data-modal-autofocus': true }, onClick: props.onClose }, props.closeLabel),
    ],
  }, React.createElement(TextArea, {
    className: 'aag-prompt-body',
    readOnly: true,
    value: props.value.prompt,
    'aria-label': props.title,
  }))
}
