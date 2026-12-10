import { expect, it } from 'vitest'
import { inferenceProfile } from '../src/inference-profile.ts'

it('adds company routes without overwriting native API-key or user provider configuration', () => {
  const rows = inferenceProfile({ modelApiKey: 'private-model-secret', endpoints: { litellm: 'https://models.test/v1' },
    models: ['deepseek-v4-flash', 'gpt-example'] }, 'file:///product/inference-default.js')
  expect(rows.flatMap(row => row.insert ?? [])).toEqual([
    { id: 'llm-pi-ai-product-gateway', name: '@deepseek-ai/dsh-llm-pi-ai/provider',
      config: { provider: 'product-gateway', displayName: 'Enterprise models', api: 'openai-completions',
        apiKeyEnv: 'DSH_PRODUCT_MODEL_API_KEY', baseURL: 'https://models.test/v1',
        models: [{ id: 'gpt-example', name: 'gpt-example' }] } },
    { id: 'product-inference-default', name: 'file:///product/inference-default.js',
      config: { baseURL: 'https://models.test/v1', models: ['deepseek-v4-flash', 'gpt-example'] } },
  ])
  expect(JSON.stringify(rows)).not.toContain('private-model-secret')
  expect(rows.some(row => row.id === 'llm-deepseek' || row.id === 'llm-pi-ai')).toBe(false)
})

it('keeps native API-key providers available when company models contain no DeepSeek route', () => {
  const rows = inferenceProfile({ modelApiKey: 'private', endpoints: { litellm: 'https://models.test/v1' },
    models: ['gpt-example'] }, 'file:///product/inference-default.js')
  expect(rows.filter(row => row.disabled).map(row => row.id)).toEqual(['llm-deepseek-account', 'ui-settings-account', 'ui-account-notifications'])
})
