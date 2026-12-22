/** Expose the product transport to the official application document. */
import { contextBridge, ipcRenderer } from 'electron'
import { PRODUCT_IPC, isApplicationUrl } from './renderer-ipc.ts'
import { invokeProductOperation } from './renderer-transport.ts'

if (process.isMainFrame && isApplicationUrl(location.href)) {
  contextBridge.exposeInMainWorld('deepseekHarnessProduct', {
    invoke: (method: string, payload?: unknown, requestId?: string, timeoutMs?: number) =>
      invokeProductOperation((operation, input, id) => ipcRenderer.invoke(PRODUCT_IPC.invoke, operation, input, id),
        (id) => { ipcRenderer.send(PRODUCT_IPC.cancel, id) }, method, payload, requestId, timeoutMs),
    cancel: (requestId: string) => { ipcRenderer.send(PRODUCT_IPC.cancel, requestId) },
    subscribe(listener: (event: unknown) => void) {
      const handle = (_event: Electron.IpcRendererEvent, event: unknown): void => { listener(event) }
      ipcRenderer.on(PRODUCT_IPC.event, handle)
      return () => { ipcRenderer.off(PRODUCT_IPC.event, handle) }
    },
  })
}
