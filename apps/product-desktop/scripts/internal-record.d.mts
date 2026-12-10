/**
 * Record source and actual signing mode after successful internal packaging.
 * @param root - Repository root.
 * @param directory - Completed artifacts directory.
 * @param target - Validated native package target.
 * @param environment - Internal signing mode, public feed and certificate fingerprint.
 * @returns Completion after exclusive record creation.
 */
export function writeInternalBuildRecord(root: string, directory: string, target: string, environment: NodeJS.ProcessEnv): Promise<void>
