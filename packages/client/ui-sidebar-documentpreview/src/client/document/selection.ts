/** Viewer selection for any document source. */
import { useMemo } from 'react'
import { PLAIN_BODY_ID } from '../text/index.ts'
import { binaryDocumentPath, matchingDocumentPreviews, type DocumentPreviewDefinition } from './registry.ts'
import { unviewableBinaryPath } from './unviewable.ts'

/**
 * Resolve the ordered viewer choices and the selected renderer for a file.
 * @param definitions - current registry snapshot.
 * @param path - source filename or path.
 * @param rendererId - reader's preferred viewer.
 * @returns Available viewers and the active viewer, if the file is supported.
 */
export function useDocumentViewer(definitions: readonly DocumentPreviewDefinition[], path: string, rendererId?: string): {
  candidates: readonly DocumentPreviewDefinition[]
  selected: DocumentPreviewDefinition | undefined
} {
  const candidates = useMemo(() => {
    const matching = matchingDocumentPreviews(definitions, path)
    if (binaryDocumentPath(definitions, path) || (matching.length === 0 && unviewableBinaryPath(path))) return matching
    const fallback = definitions.find(definition => definition.id === PLAIN_BODY_ID)
    return fallback === undefined ? matching : [...matching, fallback]
  }, [definitions, path])
  return { candidates, selected: candidates.find(candidate => candidate.id === rendererId) ?? candidates[0] }
}
