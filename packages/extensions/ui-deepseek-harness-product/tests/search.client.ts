import { act } from '@testing-library/react'

/** Let typed search text reach the server. */
export async function settleSearch(): Promise<void> {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 320)) })
}
