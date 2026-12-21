import type { SyncSocket } from '../sync/live'
import { fromBase64, toBase64 } from '../core/assets'

/** Calls riff-mcp's riff_link tool through the chat app; answers its JSON. */
export type CallLink = (args: Record<string, unknown>) => Promise<any>

type Frame = { b: string } | { j: string }

/** How long each request waits for news before coming back empty. */
export const POLL_WAIT_MS = 12_000

/**
 * A WebSocket look-alike for a board view inside a chat app. The app's sandbox
 * allows no network, so everything goes through the host as tool calls:
 * one request stays open waiting for news from the board (a long poll), and
 * whatever the view has to say goes out at once in its own call, batched per
 * task. To LiveSync it is just another socket: open, messages, close.
 */
export class ToolSocket implements SyncSocket {
  readyState = 0
  binaryType = 'arraybuffer'
  onopen: SyncSocket['onopen'] = null
  onmessage: SyncSocket['onmessage'] = null
  onclose: SyncSocket['onclose'] = null
  session = ''
  /** What open_board answered with: board name and its address in the browser. */
  info: { board: string; url: string } | null = null
  private out: Frame[] = []
  private flushing: Promise<void> | null = null
  private closed = false

  constructor(
    private call: CallLink,
    board: string,
  ) {
    void this.start(board)
  }

  private async start(board: string) {
    try {
      const r = await this.call({ open: true, board })
      if (this.closed) return void this.call({ session: r.session, close: true }).catch(() => {})
      this.session = r.session
      this.info = { board: r.board, url: r.url }
      this.readyState = 1
      this.onopen?.()
      this.deliver(r.frames)
      void this.poll()
    } catch {
      this.end()
    }
  }

  private async poll() {
    while (this.readyState === 1) {
      try {
        const r = await this.call({ session: this.session, wait: POLL_WAIT_MS })
        this.deliver(r.frames)
      } catch {
        return this.end()
      }
    }
  }

  private deliver(frames: Frame[] = []) {
    for (const f of frames) {
      if (this.readyState !== 1) return
      if ('b' in f) this.onmessage?.({ data: fromBase64(f.b).buffer })
      else this.onmessage?.({ data: f.j })
    }
  }

  send(data: Uint8Array | string) {
    if (this.readyState !== 1) return
    this.out.push(typeof data === 'string' ? { j: data } : { b: toBase64(data) })
    this.flushing ??= Promise.resolve().then(() => this.flush())
  }

  /** One call at a time, in order: Yjs needs updates to arrive, and the server answers with anything waiting. */
  private async flush() {
    while (this.out.length && this.readyState === 1) {
      const send = this.out
      this.out = []
      try {
        const r = await this.call({ session: this.session, send, wait: 0 })
        this.deliver(r.frames)
      } catch {
        this.flushing = null
        return this.end()
      }
    }
    this.flushing = null
  }

  close() {
    if (this.closed) return
    this.closed = true
    if (this.session) void this.call({ session: this.session, close: true }).catch(() => {})
    this.end()
  }

  private end() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.onclose?.()
  }
}
