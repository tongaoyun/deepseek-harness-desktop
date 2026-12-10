import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { createElectronBuilderConfig } from '../../desktop/scripts/electron-builder-config.mjs'
import { readDesktopAssembly } from '../../desktop/scripts/desktop-assembly.mjs'

for (const [platform, arch] of [['darwin', 'arm64'], ['win32', 'x64']]) {
  test(`packages product configuration and icons for ${platform}-${arch}`, async () => {
    const source = fileURLToPath(new URL('../../../packages/deepseek-harness-product/desktop/assembly.json', import.meta.url))
    const assembly = readDesktopAssembly({ DSH_DESKTOP_ASSEMBLY_MANIFEST: source }, platform)
    const config = createElectronBuilderConfig({ DSH_DESKTOP_ASSEMBLY_MANIFEST: source,
      DSH_DESKTOP_UNSIGNED: '1', DSH_DESKTOP_APP_ID: 'com.example.qualification' }, platform, arch)
    const service = config.extraResources.find(resource => resource.to === 'deepseek-harness/product.json')
    assert.ok(service)
    const product = JSON.parse(await readFile(service.from, 'utf8'))
    assert.equal(product.version, 1)
    assert.ok(new URL(product.serverUrl).host)
    assert.equal(config.extraResources.find(resource => resource.to === 'icon.png').from, assembly.icons.windows)
    assert.equal(config.extraResources.find(resource => resource.to === 'tray.ico')?.from,
      platform === 'win32' ? assembly.icons.tray : undefined)
  })
}
