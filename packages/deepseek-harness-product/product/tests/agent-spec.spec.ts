import { expect, it } from 'vitest'
import { agentSpecInstructions, agentSpecManifest, agentSpecPrompt } from '../src/agent-spec.ts'

const manifest = { worker: { suggested_name: 'orders' }, description: '核对订单' }

it('reads the product fields and keeps other upstream fields', () => {
  const complete = { ...manifest, name: '订单专家', category: 'orders', avatar: 35, examples: ['查订单'],
    connectors: { 'erp-mcp': ['order.get'] }, version: '1' }
  expect(agentSpecManifest(JSON.stringify(complete))).toEqual(complete)
  expect(agentSpecManifest(JSON.stringify(manifest))).toEqual(manifest)
})

it.each([
  { name: ' ' }, { name: 'x'.repeat(41) }, { name: '订单\n专家' }, { category: 'Orders' }, { avatar: 36 }, { avatar: 1.5 },
  { examples: ['1', '2', '3', '4'] }, { examples: [''] }, { connectors: { 'erp-mcp': [] } }, { connectors: { 'erp mcp': ['a'] } },
])('rejects invalid product fields: %j', (fields) => {
  expect(() => agentSpecManifest(JSON.stringify({ ...manifest, ...fields }))).toThrow()
})

it('adds the resource directory to the model prompt only', () => {
  const instructions = agentSpecInstructions('# 职责', '# 规则')
  expect(instructions).toBe('# 职责\n\n# 规则')
  expect(agentSpecPrompt(instructions, '/private/orders')).toMatch(/^# 职责\n\n# 规则\n\nExpert package resource directory: \/private\/orders\n/u)
})
