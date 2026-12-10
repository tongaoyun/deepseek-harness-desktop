import { desktopArtifactOutput, desktopTargetBuildPaths } from '../../desktop/scripts/desktop-build-paths.mjs'

/** Native platforms distributed by the product desktop release. */
export const PRODUCT_DESKTOP_TARGETS = Object.freeze(['win-x64', 'mac-arm64'])

/** Resolve the official output directory for the product distribution's signing mode. */
export function productArtifactDirectory(target, signing, environment = process.env) {
  const paths = desktopTargetBuildPaths(target, environment)
  return desktopArtifactOutput(paths, { unsigned: signing !== 'signed', skipNotarization: false }).directory
}
