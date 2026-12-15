/** Trusted desktop assembly hooks implemented by an Electron product extension. */
import type { BrowserWindow } from 'electron'

export interface DesktopExtensionContext {
  readonly quitForAccessLoss?: () => void
  readonly getWindow: () => BrowserWindow | undefined
  readonly isQuitting: () => boolean
  readonly requestHost: (namespace: string, method: string, payload?: unknown, signal?: AbortSignal, timeoutMs?: number) => Promise<unknown>
}

export interface DesktopExtension {
  readonly namespace: string
  readonly ownsStartupDocument: boolean
  readonly updateMenu?: { label: string; click(): void }
  prepareHost(profile: { readonly directory: string; readonly installAnchor: string }): Promise<NodeJS.ProcessEnv | undefined>
  invoke(method: unknown, payload?: unknown, signal?: AbortSignal): Promise<unknown>
  invokeRuntime(method: unknown, payload?: unknown, signal?: AbortSignal): Promise<unknown>
  subscribe(listener: (event: unknown) => void): () => void
  focus(): Promise<void>
  close(): Promise<void>
}
