import { clientBundle } from '../../client/tsdown.client.ts'
import { cleanProductOutputs } from '../../deepseek-harness-product/build-outputs.ts'

export default clientBundle(import.meta.dirname, ['lib/types/index.js'], {
  lib: { clean: cleanProductOutputs(import.meta.dirname) },
})
