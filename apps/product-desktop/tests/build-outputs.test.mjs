import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { it } from 'node:test'
import { cleanProductOutputs } from '../../../packages/deepseek-harness-product/build-outputs.ts'

it('cleans previous bundles and all compiler outputs of a removed UI module', () => {
  const root = mkdtempSync(join(tmpdir(), 'product-build-'))
  const emitted = ['.js', '.js.map', '.d.ts', '.d.ts.map']
  const outputs = name => emitted.map(suffix => 'lib/types/' + name + suffix)
  const removed = outputs('client/removed')
  try {
    for (const file of ['src/index.ts', 'src/client/active.tsx', ...outputs('index'), ...outputs('client/active'), ...removed]) {
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), '')
    }
    assert.deepEqual(cleanProductOutputs(root).sort(), ['lib/*.js', ...removed].sort())
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
