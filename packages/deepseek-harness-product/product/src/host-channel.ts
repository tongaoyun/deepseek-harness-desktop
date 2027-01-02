/** Private message channel between the Electron main process and the product plugin in its Host. */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { connect, createServer, type Server, type Socket } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { deserialize, serialize } from 'node:v8'
import { ProductInternalError } from './errors.ts'

/** Launch variable naming the channel; the Host removes it before other plugins can start subprocesses. */
export const HOST_CHANNEL_ENV = 'DSH_PRODUCT_CHANNEL'
const TOKEN_BYTES = 32
const MAX_FRAME_BYTES = 256 * 1024 * 1024
const CLIENT = Symbol.for('deepseek-harness.product.host-channel')

type Send = (message: object, callback?: (error: Error | null) => void) => void

/** Split a socket into length-prefixed frames. */
function readFrames(socket: Socket, receive: (frame: Buffer) => void): void {
  let chunks: Buffer[] = []
  let length = 0
  socket.on('data', (chunk: Buffer) => {
    chunks.push(chunk)
    length += chunk.length
    while (length >= 4) {
      let [head] = chunks
      if (head === undefined || head.length < 4) chunks = [head = Buffer.concat(chunks)]
      const size = head.readUInt32BE(0)
      if (size > MAX_FRAME_BYTES) { socket.destroy(new ProductInternalError('Product channel frame is too large', 'PRODUCT_LIMIT_REACHED')); return }
      if (length < size + 4) return
      const data = Buffer.concat(chunks)
      chunks = data.length === size + 4 ? [] : [data.subarray(size + 4)]
      length = data.length - size - 4
      receive(data.subarray(4, size + 4))
      if (socket.destroyed) return
    }
  })
}

function writeFrame(socket: Socket, body: Buffer, callback?: (error: Error | null) => void): void {
  const header = Buffer.alloc(4)
  header.writeUInt32BE(body.length)
  socket.cork()
  socket.write(header)
  socket.write(body, error => callback?.(error ?? null))
  socket.uncork()
}

function sender(socket: Socket): Send {
  return (message, callback) => {
    if (socket.destroyed) { callback?.(new ProductInternalError('Product channel is closed', 'PRODUCT_CLOSED')); return }
    writeFrame(socket, serialize(message), callback)
  }
}

/** Main-process end: accepts one authenticated Host at a time. */
export class HostChannelServer {
  readonly #token = randomBytes(TOKEN_BYTES)
  readonly #path = process.platform === 'win32'
    ? `\\\\.\\pipe\\dsh-product-${randomBytes(16).toString('hex')}`
    : join(mkdtempSync(join(tmpdir(), 'dsh-product-')), 'host.sock')
  readonly #server: Server
  readonly #sockets = new Set<Socket>()
  #host: Socket | undefined

  /**
   * @param receive - Message sent by the authenticated Host.
   * @param disconnected - The authenticated Host closed its end or exited.
   */
  constructor(receive: (message: unknown) => void, disconnected: () => void) {
    this.#server = createServer((socket) => {
      this.#sockets.add(socket)
      let authenticated = false
      socket.on('error', () => { /* Closing reports the lost Host. */ })
      socket.once('close', () => {
        this.#sockets.delete(socket)
        if (this.#host !== socket) return
        this.#host = undefined
        disconnected()
      })
      readFrames(socket, (frame) => {
        if (authenticated) { receive(deserialize(frame)); return }
        if (this.#host !== undefined || frame.length !== TOKEN_BYTES || !timingSafeEqual(frame, this.#token)) {
          socket.destroy()
          return
        }
        authenticated = true
        this.#host = socket
      })
    })
  }

  /** Whether an authenticated Host is connected. */
  get connected(): boolean { return this.#host !== undefined }

  /** Start listening.
   * @returns Launch variables inherited by the Host.
   */
  async listen(): Promise<Record<string, string>> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once('error', reject)
      this.#server.listen(this.#path, () => { this.#server.off('error', reject); resolve() })
    })
    return { [HOST_CHANNEL_ENV]: JSON.stringify({ path: this.#path, token: this.#token.toString('hex') }) }
  }

  /** Send one message to the Host.
   * @param message - Structured-cloneable message.
   * @param callback - Receives the write result.
   */
  send(message: object, callback?: (error: Error | null) => void): void {
    if (this.#host === undefined) { callback?.(new ProductInternalError('Desktop Host is unavailable', 'PRODUCT_UNAVAILABLE')); return }
    sender(this.#host)(message, callback)
  }

  /** Disconnect the Host and remove the socket directory. */
  async close(): Promise<void> {
    for (const socket of this.#sockets) socket.destroy()
    if (this.#server.listening) await new Promise<void>((resolve) => { this.#server.close(() => { resolve() }) })
    if (process.platform !== 'win32') rmSync(dirname(this.#path), { recursive: true, force: true })
  }
}

/** Host-process end, shared by successive loads of the product plugin. */
export interface HostChannel {
  readonly connected: boolean
  readonly send: Send
  /** @returns Stops delivery to this listener. */
  subscribe(listener: (message: unknown) => void): () => void
  /** Optional close subscription notified when the Electron main socket disconnects. */
  onClose?(listener: () => void): () => void
}

/** Connect once per Host process.
 * @returns The channel, or undefined when the Host was not started by the product desktop.
 */
export function hostChannel(): HostChannel | undefined {
  const holder = globalThis as { [CLIENT]?: HostChannel }
  if (holder[CLIENT] !== undefined) return holder[CLIENT]
  const configured = process.env[HOST_CHANNEL_ENV]
  if (configured === undefined) return undefined
  Reflect.deleteProperty(process.env, HOST_CHANNEL_ENV)
  const { path, token } = JSON.parse(configured) as { path: string; token: string }
  const listeners = new Set<(message: unknown) => void>()
  const closeListeners = new Set<() => void>()
  const socket = connect(path)
  // The Host outlives neither its parent nor this channel's work; requests still settle by deadline.
  socket.unref()
  socket.on('error', (error) => { console.error('Product desktop channel failed', error) })
  socket.once('close', () => {
    for (const listener of [...closeListeners]) listener()
    closeListeners.clear()
  })
  readFrames(socket, (frame) => {
    const message: unknown = deserialize(frame)
    for (const listener of [...listeners]) listener(message)
  })
  writeFrame(socket, Buffer.from(token, 'hex'))
  return holder[CLIENT] = {
    get connected() { return !socket.destroyed },
    send: sender(socket),
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    onClose(listener) {
      if (socket.destroyed) { queueMicrotask(listener); return () => {} }
      closeListeners.add(listener)
      return () => { closeListeners.delete(listener) }
    },
  }
}
