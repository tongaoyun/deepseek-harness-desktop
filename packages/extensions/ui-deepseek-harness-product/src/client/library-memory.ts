/** In-memory library navigation shown while a reopened page refreshes. */
import { createContext } from 'react'
import type { Library, LibraryEntry } from '@deepseek-harness/product/library'
import type { LibraryItem } from './LibraryFileList.tsx'

/** Libraries confirmed by the last completed catalog read. */
export interface RememberedCatalog {
  readonly libraries: readonly Library[]
  readonly page: number
  readonly pages: number
}
/** First-level folders confirmed by the last completed read of one library. */
export interface RememberedFolders {
  readonly data: readonly LibraryEntry[]
  readonly page: number
  readonly pages: number
}
/** First unfiltered page of recent files. */
export interface RememberedFiles {
  readonly data: readonly LibraryItem[]
  readonly totalPages: number
}
/** Navigation and recent files confirmed for one employee. */
export interface LibraryMemory {
  catalog?: RememberedCatalog
  recent?: RememberedFiles
  readonly folders: Map<string, RememberedFolders>
}

/** Verified employee whose content is mounted; undefined outside the employee gate. */
export const EmployeeIdentity = createContext<string | undefined>(undefined)

/** Keep navigation for the most recent employee only.
 * @returns Lookup that discards the previous employee's navigation when the identity changes.
 */
export function createLibraryMemory(): (employeeId: string) => LibraryMemory {
  let current: { readonly employeeId: string; readonly memory: LibraryMemory } | undefined
  return (employeeId) => {
    if (current?.employeeId !== employeeId) current = { employeeId, memory: { folders: new Map() } }
    return current.memory
  }
}
