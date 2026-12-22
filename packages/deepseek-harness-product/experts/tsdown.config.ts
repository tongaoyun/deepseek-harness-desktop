import { defineConfig } from 'tsdown'
import { decoratorPlugin } from '@deepseek-ai/dsh-typert-generator/tsdown'
import { generateExpertRemote } from './scripts/generate-remote.ts'

/** Build the Host service and browser client with native decorator lowering. */
export default defineConfig(({ env }) => env?.DSH_BUILD_FACE === 'client' ? [] : {
  entry: { index: 'src/index.ts', remote: 'src/remote.ts', client: 'src/client.ts', types: 'src/types.ts' },
  outDir: 'lib', format: 'esm', platform: 'node',
  hooks: { 'build:prepare': async () => {
    await generateExpertRemote(true)
  } },
  // 样式由引用方的 clientBundle 编译，这里保留导入并随产物发布。
  plugins: [decoratorPlugin(), { name: 'expert-styles', resolveId: source => source.endsWith('.module.css') ? { id: source, external: true } : null }],
  copy: [{ from: 'src/client/Experts.module.css', to: 'lib' }],
  deps: { neverBundle: ['react-dom', 'react-dom/client'] },
  dts: true, fixedExtension: false, clean: true,
})
