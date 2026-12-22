/** Product identity applied over the official electron-builder configuration. */
import { fileURLToPath } from 'node:url'
import { productUpdateUrl } from './update-release.mjs'

const resource = name => fileURLToPath(new URL(`../../../packages/deepseek-harness-product/desktop/resources/${name}`, import.meta.url))

/**
 * Select the product extension, artwork, service configuration and company update feed.
 * @param {object} config Official builder configuration.
 * @param {NodeJS.ProcessEnv} environment Packaging settings.
 * @returns {object} Product configuration; official signing and runtime checks are retained.
 */
export function productBuilderConfig(config, environment) {
  const { dshMandatoryUpdatePolicy: _officialPolicy, ...metadata } = config.extraMetadata
  const artwork = { 'icon.png': resource('icon-windows.png'), 'tray.ico': resource('tray-windows.ico') }
  return { ...config,
    extraMetadata: { ...metadata, dshDesktopExtension: '@deepseek-harness/product-desktop' },
    extraResources: [
      ...config.extraResources.map(entry => ({ ...entry, from: artwork[entry.to] ?? entry.from })),
      { from: resource('product.json'), to: 'deepseek-harness/product.json' },
    ],
    mac: { ...config.mac, icon: resource('icon-macos.png') },
    win: { ...config.win, icon: resource('icon-windows.png') },
    publish: config.publish === null ? null
      : [{ provider: 'generic', url: productUpdateUrl(environment.PACKAGE_DOWNLOAD_REPOSITORY), channel: 'nightly' }],
  }
}
