/** Decode one nonempty, bounded IPC chunk.
 * @param encoded Base64 string received over IPC.
 * @param maxBytes Maximum number of decoded bytes.
 * @returns The decoded bytes, or undefined for an invalid chunk.
 */
export function decodeLibraryChunk(encoded: unknown, maxBytes: number): Buffer | undefined {
  if (typeof encoded !== 'string' || !encoded.length || encoded.length > Math.ceil(maxBytes / 3) * 4
    || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(encoded)) return undefined
  const bytes = Buffer.from(encoded, 'base64')
  return bytes.byteLength <= maxBytes ? bytes : undefined
}
