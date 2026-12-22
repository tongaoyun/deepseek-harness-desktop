import { desktopArtifactOutput, desktopTargetBuildPaths } from '../../desktop/scripts/desktop-build-paths.mjs'

/** Native platforms distributed by the product desktop release. */
export const PRODUCT_DESKTOP_TARGETS = Object.freeze(['win-x64', 'mac-arm64'])

/** Resolve the official output directory for the product distribution's signing mode. */
export function productArtifactDirectory(target, signing, environment = process.env) {
  const paths = desktopTargetBuildPaths(target, environment)
  return desktopArtifactOutput(paths, { unsigned: signing !== 'signed', skipNotarization: false }).directory
}

/** Check the installer set before recording or publishing a target. Feed metadata is checked separately. */
export function validateProductInstallers(target, signing, names) {
  const macExtensions = signing === 'unsigned' ? ['.dmg'] : ['.dmg', '.zip']
  const required = target === 'win-x64' ? ['.exe'] : macExtensions
  for (const extension of required) {
    if (names.filter(name => name.endsWith(extension)).length !== 1) throw new Error(`Expected one ${extension} installer for ${target}`)
  }
  if (signing === 'signed' && names.some(name => /-(?:unsigned|unnotarized|internal)\./u.test(name))) {
    throw new Error('Signed release contains non-production artifacts')
  }
  if (signing === 'internal' && names.some(name => !/-internal\.(?:exe|dmg|zip)(?:\.blockmap)?$/u.test(name))) {
    throw new Error('Internal release contains artifacts from another distribution mode')
  }
}
