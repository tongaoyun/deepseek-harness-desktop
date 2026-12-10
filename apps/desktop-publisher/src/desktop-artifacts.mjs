/** Shared byte verification and update-feed ordering for desktop publishers. */
import { createHash } from 'node:crypto'

/**
 * Measure and hash the same bytes, with an optional upper bound for remote streams.
 * @param {Iterable<Uint8Array> | AsyncIterable<Uint8Array>} chunks Artifact bytes.
 * @param {'sha256' | 'sha512'} algorithm Digest algorithm required by the destination.
 * @param {'hex' | 'base64'} encoding Digest encoding required by the manifest.
 * @param {number} [maximumSize] Stop reading once the declared size is exceeded.
 * @returns {Promise<{size: number, digest: string}>} Artifact byte identity.
 */
export async function digestDesktopBytes(chunks, algorithm, encoding, maximumSize) {
  const hash = createHash(algorithm)
  let size = 0
  for await (const chunk of chunks) {
    size += chunk.byteLength
    if (maximumSize !== undefined && size > maximumSize) throw new Error('Remote release asset exceeds declared size')
    hash.update(chunk)
  }
  return { size, digest: hash.digest(encoding) }
}

/**
 * Verify or stage all immutable files before making any update metadata available.
 * @template Artifact
 * @param {readonly Artifact[]} files All planned artifacts.
 * @param {(file: Artifact) => boolean} isFeed Identifies update metadata.
 * @param {(files: Artifact[]) => Promise<unknown>} reconcile A stage resolves only after all its files are verified.
 * @returns {Promise<void>} Both stages are verified.
 */
export async function reconcileDesktopArtifacts(files, isFeed, reconcile) {
  const artifacts = []
  const feeds = []
  for (const file of files) (isFeed(file) ? feeds : artifacts).push(file)
  await reconcile(artifacts)
  if (feeds.length > 0) await reconcile(feeds)
}
