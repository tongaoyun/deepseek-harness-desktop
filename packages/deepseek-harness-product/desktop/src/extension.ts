/** Employee, library and company-content services owned by the product desktop. */
import type { BrowserWindow } from 'electron'

/** Shell access used by the product services. */
export interface DesktopExtensionContext {
  readonly getWindow: () => BrowserWindow | undefined
  readonly isQuitting: () => boolean
  readonly requestHost: (method: string, payload?: unknown, signal?: AbortSignal, timeoutMs?: number) => Promise<unknown>
}

/** Product services consumed by the desktop entry. */
export interface DesktopExtension {
  /** Present only when unsigned installers are offered through company downloads. */
  readonly checkUpdates?: () => void
  prepareHost(profile: { readonly directory: string; readonly installAnchor: string }): Promise<NodeJS.ProcessEnv | undefined>
  invoke(method: unknown, payload?: unknown, signal?: AbortSignal): Promise<unknown>
  invokeRuntime(method: unknown, payload?: unknown, signal?: AbortSignal): Promise<unknown>
  subscribe(listener: (event: unknown) => void): () => void
  focus(): void
  close(): Promise<void>
}
