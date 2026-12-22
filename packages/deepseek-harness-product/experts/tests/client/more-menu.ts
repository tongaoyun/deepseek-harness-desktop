/** Open a "more actions" menu and choose one entry, as an employee would. */
import { fireEvent, screen } from '@testing-library/react'

/**
 * @param owner Whether the menu belongs to the page toolbar or to the first visible card.
 * @param item Localized menu entry.
 */
export function chooseMore(owner: 'toolbar' | 'card', item: string): void {
  const name = owner === 'toolbar' ? /^(更多操作|More actions)$/ : /^(更多操作|More actions): /
  fireEvent.click(screen.getAllByRole('button', { name })[0])
  fireEvent.click(screen.getByRole('menuitem', { name: item }))
}
