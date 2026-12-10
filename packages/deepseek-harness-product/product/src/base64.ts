/** Decode canonical Base64 within the remaining byte budget.
 * @param encoded Encoded file or transfer chunk.
 * @param maxBytes Maximum number of decoded bytes.
 * @returns Decoded bytes, including an empty buffer for an empty file, or undefined for invalid input.
 */
export function decodeCanonicalBase64(encoded: unknown, maxBytes: number): Buffer | undefined {
  if (typeof encoded !== 'string' || encoded.length > Math.ceil(maxBytes / 3) * 4) return undefined
  const bytes = Buffer.from(encoded, 'base64')
  return bytes.byteLength <= maxBytes && bytes.toString('base64') === encoded ? bytes : undefined
}
