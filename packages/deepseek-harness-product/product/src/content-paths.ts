/** Collision checks for normalized skill and AgentSpec package paths, usable in Host and Client. */

/** Maximum decoded bytes, ordinary files and relative path length in a content package. */
export const COMPANY_CONTENT_MAX_BYTES = 32 * 1024 * 1024
/** Maximum file count accepted per package. */
export const COMPANY_CONTENT_MAX_FILES = 2048
/** Maximum length of one relative path. */
export const COMPANY_CONTENT_MAX_PATH_LENGTH = 240

/** Derive the publication version used to address immutable expert and team packages.
 * @param sha256 Validated full SHA-256 digest.
 * @returns Version recorded alongside the full digest in package coordinates.
 */
export function contentPackageVersion(sha256: string): string {
  return `0.0.0-${sha256.slice(0, 56)}`
}

/** Check package limits before decoding base64 files.
 * @param files Encoded files keyed by relative path.
 * @returns Whether file count and total encoded size fit the limits.
 */
export function fitsEncodedContentLimits(files: Readonly<Record<string, string>>): boolean {
  const values = Object.values(files)
  const maxEncoded = Math.ceil((COMPANY_CONTENT_MAX_BYTES + 2 * COMPANY_CONTENT_MAX_FILES) / 3) * 4
  return values.length <= COMPANY_CONTENT_MAX_FILES && values.reduce((size, value) => size + value.length, 0) <= maxEncoded
}

/** Check a relative path across supported filesystems.
 * @param path Candidate package entry.
 * @returns Whether every component can be stored portably.
 */
export function isPortableContentPath(path: string): boolean {
  return path.length <= COMPANY_CONTENT_MAX_PATH_LENGTH && !/[\\\u0000-\u001f:"<>|?*]/u.test(path)
    && path.split('/').every(part => part !== '' && part !== '.' && part !== '..' && !/[. ]$/u.test(part)
      && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu.test(part))
}

/** Check explicit entries and their implied directories without relying on filesystem case rules.
 * @param fail Operation-owned failure constructor; every conflict must throw.
 * Paths must be normalized and validated by the caller before checking collisions.
 * @returns Validator rejecting duplicates, case and Unicode normalization aliases, and file/directory conflicts without rewriting names.
 */
export function createArchivePathValidator(
  fail: (kind: 'duplicate' | 'conflict', path: string) => never,
): (entry: { readonly path: string; readonly directory: boolean }) => void {
  const entries = new Set<string>()
  const nodes = new Map<string, { path: string; directory: boolean }>()
  const keyOf = (path: string) => path.normalize('NFC').toLowerCase()
  return (entry): void => {
    const key = keyOf(entry.path)
    if (entries.has(key)) fail('duplicate', entry.path)
    entries.add(key)
    const parts = entry.path.split('/')
    for (let index = 1; index <= parts.length; index += 1) {
      const path = parts.slice(0, index).join('/')
      const directory = index < parts.length || entry.directory
      const key = keyOf(path)
      const previous = nodes.get(key)
      if (previous && (previous.path !== path || previous.directory !== directory)) fail('conflict', path)
      nodes.set(key, { path, directory })
    }
  }
}
