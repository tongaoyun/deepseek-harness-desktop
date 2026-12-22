/** Tell the page's success toast from failure alerts; both use the alert role and only the toast mounts on body. */
import { screen } from '@testing-library/react'

/** @returns Text of the visible success toast, or undefined. */
export function toastText(): string | undefined {
  return screen.queryAllByRole('alert').find(node => node.parentElement === document.body)?.textContent ?? undefined
}

/** @returns Failure alerts currently shown inside the page or its dialogs. */
export function failureAlerts(): HTMLElement[] {
  return screen.queryAllByRole('alert').filter(node => node.parentElement !== document.body)
}
