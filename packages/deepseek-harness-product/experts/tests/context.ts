import { Context } from '@deepseek-ai/cordis'
import { onTestFinished } from 'vitest'

/** Keep real Context identity and lifecycle while substituting only the exercised services. */
export function createTestContext(services: object): Context {
  const owner = new Context()
  onTestFinished(() => owner.fiber.dispose())
  return owner.extend({ get: () => undefined, ...services })
}

/**
 * Present the members a test exercises as the complete collaborator type.
 * @param members Members reached by the behavior under test.
 * @returns The same object, typed as the collaborator.
 */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters -- Callers name the collaborator they substitute.
export function partial<T extends object>(members: object): T {
  return members as T
}
