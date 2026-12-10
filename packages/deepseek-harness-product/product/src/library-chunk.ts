/** Decode a nonempty canonical Base64 payload within its IPC byte limit.
 * @param encoded Base64 string received over IPC.
 * @param maxBytes Maximum number of decoded bytes.
 * @returns The decoded bytes, or undefined for an invalid chunk.
 */
export function decodeLibraryBytes(encoded: unknown, maxBytes: number): Buffer | undefined {
  if (typeof encoded !== 'string' || !encoded.length || encoded.length > Math.ceil(maxBytes / 3) * 4) return undefined
  const bytes = Buffer.from(encoded, 'base64')
  return bytes.byteLength <= maxBytes && bytes.toString('base64') === encoded ? bytes : undefined
}
