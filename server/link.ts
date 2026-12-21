/**
 * Board views that can't open a WebSocket to Riff: the live board shown
 * inside a chat app (Claude, VS Code's Copilot chat, the GitHub Copilot app)
 * as an MCP App. Such a view lives in the chat app's sandbox and talks only to
 * its host, which passes its calls to riff-mcp, which passes them here.
 *
 * Each view gets a LinkSocket: it looks like a WebSocket to the board's Room,
 * so a view in a chat is a view like any browser tab (the agent sees what it
 * shows, Cmd+Z takes back agent edits, the same messages flow). Messages for
 * the view wait in a queue until it asks for them: it keeps one request open
 * (a long poll), and sends what it has whenever it has something.
 */
import { EventEmitter } from 'node:events'
import { randomUUID } from 'node:crypto'

/** A message on the wire: binary frames as base64 (`b`), text messages as is (`j`). */
export type LinkFrame = { b: string } | { j: string }

export class LinkSocket extends EventEmitter {
  readonly OPEN = 1
  readyState = 1
  private queue: LinkFrame[] = []
  private waiter: { resolve: (frames: LinkFrame[]) => void; timer: NodeJS.Timeout } | null = null
  lastSeen = Date.now()

  constructor(readonly id: string) {
    super()
  }

  /** From the Room: queue it for the view. */
  send(data: Uint8Array | string) {
    if (this.readyState !== 1) return
    this.queue.push(typeof data === 'string' ? { j: data } : { b: Buffer.from(data).toString('base64') })
    // Several updates often come at once: hand them over together.
    if (this.waiter) {
      const w = this.waiter
      setImmediate(() => {
        if (this.waiter !== w) return
        this.waiter = null
        clearTimeout(w.timer)
        w.resolve(this.drain())
      })
    }
  }

  /** From the view: deliver what it sent to the Room, as a WebSocket would. */
  receive(frames: LinkFrame[]) {
    this.lastSeen = Date.now()
    for (const f of frames) {
      if ('b' in f) this.emit('message', Buffer.from(f.b, 'base64'), true)
      else if ('j' in f) this.emit('message', Buffer.from(f.j, 'utf8'), false)
    }
  }

  /** Everything waiting for the view; with `wait`, hold on up to that long for something to arrive. */
  take(wait: number): Promise<LinkFrame[]> {
    this.lastSeen = Date.now()
    if (this.queue.length || wait <= 0 || this.readyState !== 1) return Promise.resolve(this.drain())
    // Only one open request at a time: an older one is answered (empty) now.
    if (this.waiter) {
      clearTimeout(this.waiter.timer)
      this.waiter.resolve([])
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiter = null
        resolve(this.drain())
      }, wait)
      this.waiter = { resolve, timer }
    })
  }

  get waiting() {
    return !!this.waiter
  }

  private drain() {
    const out = this.queue
    this.queue = []
    this.lastSeen = Date.now()
    return out
  }

  close() {
    if (this.readyState !== 1) return
    this.readyState = 3
    if (this.waiter) {
      clearTimeout(this.waiter.timer)
      this.waiter.resolve([])
      this.waiter = null
    }
    this.emit('close')
  }

  terminate() {
    this.close()
  }
}

/** How long a view may go without asking before it counts as gone (closed chat, closed app). */
export const LINK_IDLE_MS = 40_000
/** The longest a view's request is held open waiting for news. */
export const LINK_MAX_WAIT_MS = 20_000

export class LinkSessions {
  private sockets = new Map<string, LinkSocket>()
  private sweep: NodeJS.Timeout

  constructor() {
    this.sweep = setInterval(() => {
      const now = Date.now()
      for (const s of this.sockets.values()) if (!s.waiting && now - s.lastSeen > LINK_IDLE_MS) s.close()
    }, 5_000)
    this.sweep.unref()
  }

  open(): LinkSocket {
    const s = new LinkSocket(randomUUID())
    this.sockets.set(s.id, s)
    s.on('close', () => this.sockets.delete(s.id))
    return s
  }

  get(id: string) {
    return this.sockets.get(id)
  }

  get size() {
    return this.sockets.size
  }

  close() {
    clearInterval(this.sweep)
    for (const s of [...this.sockets.values()]) s.close()
  }
}
