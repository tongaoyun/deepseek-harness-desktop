/** Measure and hash one artifact stream. */
export function digestDesktopBytes(
  chunks: Iterable<Uint8Array> | AsyncIterable<Uint8Array>,
  algorithm: 'sha256' | 'sha512',
  encoding: 'hex' | 'base64',
  maximumSize?: number,
): Promise<{ size: number; digest: string }>

/** Reconcile the immutable artifacts before the update feeds. */
export function reconcileDesktopArtifacts<Artifact>(
  files: readonly Artifact[],
  isFeed: (artifact: Artifact) => boolean,
  reconcile: (artifacts: Artifact[]) => Promise<unknown>,
): Promise<void>
