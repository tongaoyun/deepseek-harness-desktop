/** Credential-free, additive company model composition. */
import { COMPANY_MODEL_KEY, companyModelProvider } from '@deepseek-harness/product/protocol'
import type { ProductRuntimeBootstrap } from '@deepseek-harness/product/bridge'

/** Add company routes without replacing native providers or user configuration.
 * @param bootstrap Main-process bootstrap; its API key is never serialized.
 * @param defaultPlugin Public product-runtime entry that repairs an unavailable default.
 * @returns Loader patch rows containing only model and endpoint metadata.
 */
export function inferenceProfile(bootstrap: ProductRuntimeBootstrap, defaultPlugin: string) {
  const generic = bootstrap.models.filter(model => companyModelProvider(model) === 'product-gateway')
  const gateway = generic.length > 0 ? [{
    id: 'llm-pi-ai-product-gateway', name: '@deepseek-ai/dsh-llm-pi-ai/provider',
    config: { provider: 'product-gateway', displayName: 'Enterprise models', api: 'openai-completions',
      apiKeyEnv: COMPANY_MODEL_KEY, baseURL: bootstrap.endpoints.litellm,
      models: generic.map(id => ({ id, name: id })) },
  }] : []
  return [
    { id: 'llm-deepseek-account', disabled: true },
    { id: 'ui-settings-account', disabled: true },
    { id: 'ui-account-notifications', disabled: true },
    { insert: [...gateway, { id: 'product-inference-default', name: defaultPlugin,
      config: { baseURL: bootstrap.endpoints.litellm, models: bootstrap.models } }] },
  ]
}
