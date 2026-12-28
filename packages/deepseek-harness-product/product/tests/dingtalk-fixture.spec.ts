import { expect, it } from 'vitest'
import { parseDingTalkAuthorization } from '../src/dingtalk-auth.ts'
import { dingTalkFixture } from './dingtalk-fixture.ts'

it('accepts the native fixture without changing the intercepted URL', () => {
  expect(parseDingTalkAuthorization(dingTalkFixture)).toMatchObject(dingTalkFixture)
})
