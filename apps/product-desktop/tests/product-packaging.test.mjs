import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { createElectronBuilderConfig } from '../../desktop/scripts/electron-builder-config.mjs'
import { linkProductToHost, hostPackDestination, PRODUCT_PACKAGES, productPnpmArguments } from '../scripts/pnpm.mjs'
import { productBuilderConfig } from '../scripts/product-builder.mjs'

const policy = { DSH_DESKTOP_AUTO_UPDATE_ENV: 'production', DSH_DESKTOP_MANDATORY_UPDATE_PROD_ORIGIN: 'https://policy.invalid' }
for (const [platform, arch] of [['darwin', 'arm64'], ['win32', 'x64']]) {
  test(`packages the product extension, configuration and icons for ${platform}-${arch}`, async () => {
    const official = createElectronBuilderConfig({ ...policy, DSH_DESKTOP_UNSIGNED: '1', DSH_DESKTOP_APP_ID: 'com.example.qualification' }, platform, arch)
    const config = productBuilderConfig(official, {})
    assert.equal(config.extraMetadata.dshDesktopExtension, '@deepseek-harness/product-desktop')
    assert.equal(Object.hasOwn(config.extraMetadata, 'dshMandatoryUpdatePolicy'), false)
    const resource = name => config.extraResources.find(entry => entry.to === name)?.from
    const product = JSON.parse(await readFile(resource('deepseek-harness/product.json'), 'utf8'))
    assert.equal(product.version, 1)
    for (const path of [resource('icon.png'), config.mac.icon, config.win.icon, ...platform === 'win32' ? [resource('tray.ico')] : []]) {
      assert.match(path, /deepseek-harness-product/u)
      await access(path)
    }
    assert.equal(resource('runtime'), official.extraResources.find(entry => entry.to === 'runtime').from)
    assert.equal(config.afterPack, official.afterPack)
    assert.equal(config.publish, null)
  })
}

test('changes only the official build, builder and Host pack steps', async () => {
  const builder = ['exec', 'electron-builder', '--config', 'electron-builder.config.mjs', '--mac', '--arm64', '--publish', 'never']
  const adapted = productPnpmArguments(builder)
  await access(adapted[3])
  assert.deepEqual(adapted.toSpliced(3, 1), builder.toSpliced(3, 1))
  assert.equal(hostPackDestination(builder), undefined)
  assert.deepEqual(productPnpmArguments(['run', 'build', '--profile', 'local']),
    ['run', 'build:artifacts', '--stage-dsh-docs', '--profile', 'local'])
  assert.deepEqual(productPnpmArguments(['run', 'build:official']),
    ['run', 'build:artifacts', '--stage-dsh-docs', '--profile', 'official'])
  assert.deepEqual(productPnpmArguments(['run', 'build:native', '--arch', 'x64']), ['run', 'build:native', '--arch', 'x64'])
  const { scripts } = JSON.parse(await readFile(new URL('../../../package.json', import.meta.url), 'utf8'))
  assert.equal(scripts.build, 'tsx scripts/build.ts --stage-dsh-docs')
  assert.equal(scripts['build:official'], 'tsx scripts/build.ts --profile official --stage-dsh-docs')
  assert.equal(scripts['build:artifacts'], 'tsx scripts/build.ts --scope artifacts')
  const host = ['--dir', 'apps/desktop-host', 'pack', '--pack-destination', '/packed']
  assert.deepEqual(productPnpmArguments(host), host)
  assert.equal(hostPackDestination(host), '/packed')
  const other = ['--dir', 'native/system/packages/entry', 'pack', '--pack-destination', '/packed']
  assert.equal(hostPackDestination(other), undefined)
  // The adapter depends on these exact steps of the official packager.
  const official = await readFile(new URL('../../desktop/scripts/package-target.ts', import.meta.url), 'utf8')
  for (const step of ["['run', 'build', '--profile', 'local'] : ['run', 'build:official']", "'electron-builder.config.mjs'", "'apps/desktop-host'", 'process.env.npm_execpath']) assert.ok(official.includes(step), step)
})

test('adds the product to the packed Host dependencies without changing its files', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'product-host-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await mkdir(join(directory, 'package/lib'), { recursive: true })
  await writeFile(join(directory, 'package/lib/index.js'), 'export {}\n')
  await writeFile(join(directory, 'package/package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-desktop-host', version: '1.0.0', dependencies: { koffi: '1.0.0' } }))
  const packed = join(directory, 'packed')
  await mkdir(packed)
  const tarball = join(packed, 'deepseek-ai-dsh-desktop-host-1.0.0.tgz')
  execFileSync('tar', ['-czf', 'packed/deepseek-ai-dsh-desktop-host-1.0.0.tgz', 'package'], { cwd: directory })
  linkProductToHost(packed)
  const read = path => execFileSync('tar', ['-xzOf', 'deepseek-ai-dsh-desktop-host-1.0.0.tgz', path], { cwd: packed, encoding: 'utf8' })
  await access(tarball)
  const product = JSON.parse(await readFile(resolve(import.meta.dirname, '../../..', PRODUCT_PACKAGES[0], 'package.json'), 'utf8'))
  assert.deepEqual(JSON.parse(read('package/package.json')).dependencies, { koffi: '1.0.0', [product.name]: product.version })
  assert.equal(read('package/lib/index.js'), 'export {}\n')
  await rm(tarball)
  assert.throws(() => linkProductToHost(packed), /one packed Desktop Host/u)
})
