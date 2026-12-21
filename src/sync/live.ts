import { effect } from '@preact/signals-core'
import * as Y from 'yjs'
import type { App } from '../app'
import { itemBox, type Item } from '../core/board'
import { boxUnion, type Box } from '../core/geom'
import { MAX_ZOOM } from '../core/camera'
import { exportSvg, svgToPng } from '../export/svg'
import { AGENT_ORIGIN } from '../agent/origin'

const MSG_UPDATE = 0
const MSG_AGENT_UPDATE = 1
const REMOTE = 'riff-remote'
const OPEN = 1

/**
 * What LiveSync needs from a connection: a WebSocket, or something that acts
 * like one (the board view inside a chat app talks through its host instead,
 * see src/mcp/toolSocket.ts).
 */
export interface SyncSocket {
  readonly readyState: number
  binaryType: string
  onopen: ((e?: unknown) => void) | null
  onmessage: ((e: { data: unknown }) => void) | null
  onclose: ((e?: unknown) => void) | null
  send(data: Uint8Array | string): void
  close(): void
}

/** How to reach Riff's server for a board. Default: a WebSocket to the server that served the page. */
export type OpenSocket = (board: string) => SyncSocket

/**
 * Keeps a browser tab in sync with the Riff server that served the page, which
 * owns the board file. Board changes flow both ways as Yjs updates. The tab also tells
 * the server what the person is looking at and answers its requests to move
 * the view or take a picture, so an agent can see what you see.
 *
 * Agent edits arrive with their own origin, which the undo manager tracks:
 * Cmd+Z takes back what the agent just did.
 */
export class LiveSync {
  private ws: SyncSocket | null = null
  private retry = 0
  private viewTimer = 0
  readonly ready: Promise<void>
  private resolveReady!: () => void
  readonly status: HTMLDivElement
  private statusTimer = 0
  private stopped = false
  /** The companion's conversation, as last sent by the server. */
  buddyState: import('../buddy/buddy').BuddyState | null = null
  /** The next close is a planned reconnect (a rename), not the server going away. */
  private quiet = false

  constructor(
    private app: App,
    private boardName: string,
    private open: OpenSocket = (board) => new WebSocket(LiveSync.url(board)) as unknown as SyncSocket,
  ) {
    this.ready = new Promise((r) => (this.resolveReady = r))
    app.board.undo.trackedOrigins.add(AGENT_ORIGIN)
    app.board.doc.on('update', (u: Uint8Array, origin: unknown) => {
      if (origin === REMOTE || origin === AGENT_ORIGIN) return
      this.send(MSG_UPDATE, u)
    })
    this.status = document.createElement('div')
    this.status.className = 'riff-live'
    this.status.dataset.state = 'connecting'
    this.status.textContent = 'Connecting…'
    this.connect()
  }

  static url(board: string) {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${proto}//${location.host}/riff/sync?board=${encodeURIComponent(board)}`
  }

  private connect() {
    if (this.stopped) return
    const ws = this.open(this.boardName)
    ws.binaryType = 'arraybuffer'
    this.ws = ws
    ws.onopen = () => {
      this.retry = 0
      this.app.buddy?.setConnected(true)
      this.setStatus('live', 'Live')
      // After a reconnect, hand over anything made while offline.
      this.send(MSG_UPDATE, Y.encodeStateAsUpdate(this.app.board.doc))
      this.reportView()
    }
    ws.onmessage = (e) => {
      if (e.data instanceof ArrayBuffer) {
        const buf = new Uint8Array(e.data)
        const origin = buf[0] === MSG_AGENT_UPDATE ? AGENT_ORIGIN : REMOTE
        // What the agent touched, so the companion can go and show it.
        const added = new Set<string>()
        const touched = new Set<string>()
        const off =
          origin === AGENT_ORIGIN
            ? this.app.board.onChange((c) => {
                c.added.forEach((id) => (added.add(id), touched.add(id)))
                c.updated.forEach((id) => touched.add(id))
              })
            : null
        try {
          Y.applyUpdate(this.app.board.doc, buf.subarray(1), origin)
        } finally {
          off?.()
        }
        this.resolveReady()
        if (origin === AGENT_ORIGIN) {
          this.flash('Agent changed the board')
          if (touched.size) this.app.buddy?.agentChanged([...touched], added.size)
          if (touched.size) this.app.onAgentChange?.([...touched])
        }
        return
      }
      const msg = JSON.parse(String(e.data))
      // The board was renamed or deleted in the library (maybe in another browser).
      if (msg.t === 'library') {
        // This tab renamed its own board: reconnect under the new name and carry on.
        if (msg.event === 'renamed' && msg.to && this.app.ownRename()) {
          this.boardName = msg.to
          this.quiet = true
          return
        }
        this.stop()
        this.app.boardGone(msg.event === 'renamed' ? msg.to : null)
        return
      }
      void this.handle(msg)
    }
    ws.onclose = () => {
      this.ws = null
      this.app.buddy?.setConnected(false)
      if (this.stopped) return
      if (this.quiet) {
        this.quiet = false
        this.connect()
        return
      }
      this.setStatus('offline', 'Offline: changes are kept here and sync when Riff is back')
      setTimeout(() => this.connect(), Math.min(5000, 500 * 2 ** this.retry++))
    }
  }

  /** The board was renamed in this tab: sync it under its new name. */
  retarget(name: string) {
    if (name === this.boardName) return
    this.boardName = name
    this.quiet = true
    // No socket means a reconnect is already on its way, and it will use the new name.
    this.ws?.close()
  }

  /** Disconnect for good: this tab no longer shows the board. */
  stop() {
    this.stopped = true
    this.ws?.close()
    this.ws = null
  }

  private send(kind: number, update: Uint8Array) {
    if (this.ws?.readyState !== OPEN) return
    const out = new Uint8Array(update.length + 1)
    out[0] = kind
    out.set(update, 1)
    this.ws.send(out)
  }

  /** For the companion's conversation, which lives on Riff's server. */
  sendJson(msg: unknown) {
    if (this.ws?.readyState === OPEN) this.ws.send(JSON.stringify(msg))
  }

  /** Report the camera, focus and selection (throttled) once the app is running. */
  watchView() {
    const { camera, state } = this.app
    effect(() => {
      camera.state.value
      camera.viewport.value
      state.selection.value
      state.focus.value
      clearTimeout(this.viewTimer)
      this.viewTimer = window.setTimeout(() => this.reportView(), 150)
    })
    // The most recently used tab is the one the agent looks at.
    for (const ev of ['pointerdown', 'keydown', 'wheel'] as const) window.addEventListener(ev, () => this.reportViewSoon(), { passive: true })
  }

  private reportViewSoon() {
    clearTimeout(this.viewTimer)
    this.viewTimer = window.setTimeout(() => this.reportView(), 150)
  }

  /** The part of the view the agent's chat doesn't cover, when it is open: where copies should land. */
  private openArea(r: (n: number) => number) {
    const chat = document.querySelector<HTMLElement>('.riff-buddy-chat')
    if (!chat || chat.hidden) return {}
    const c = chat.getBoundingClientRect()
    const box = this.app.renderer.root.getBoundingClientRect()
    if (!c.width || !c.height) return {}
    // The bigger of the strips left of and above the chat.
    const left = { x: 0, y: 0, w: c.left - box.left, h: box.height }
    const above = { x: 0, y: 0, w: box.width, h: c.top - box.top }
    const s = left.w * left.h >= above.w * above.h ? left : above
    if (s.w < 120 || s.h < 120) return {}
    const a = this.app.camera.screenToWorld({ x: s.x, y: s.y })
    const z = this.app.camera.z
    return { open: { x: r(a.x), y: r(a.y), w: r(s.w / z), h: r(s.h / z) } }
  }

  private reportView() {
    if (!this.app.renderer) return
    const v = this.app.camera.viewportWorld()
    const r = (n: number) => Math.round(n * 10) / 10
    this.sendJson({
      t: 'view',
      visible: { x: r(v.x), y: r(v.y), w: r(v.w), h: r(v.h) },
      ...this.openArea(r),
      zoom: Math.round(this.app.camera.z * 1000) / 1000,
      focus: this.app.state.focus.peek(),
      selection: [...this.app.state.selection.peek()],
    })
  }

  private async handle(msg: any) {
    const reply = (body: Record<string, unknown>) => this.sendJson({ t: 'reply', req: msg.req, ...body })
    try {
      if (msg.t === 'show') {
        const { app } = this
        if (msg.dive) {
          app.diveInto(msg.dive)
        } else {
          const items = (msg.ids ?? []).map((id: string) => app.board.get(id)).filter(Boolean) as Item[]
          const box: Box | null = msg.region ?? boxUnion(items.map(itemBox))
          if (box) app.camera.animateTo(app.camera.fitState(box, 80, Math.min(2, MAX_ZOOM)), 420)
          if (msg.select && items.length) app.state.select(items.map((i) => i.id))
        }
        reply({ ok: true })
      } else if (msg.t === 'snapshot') {
        reply(await this.snapshot(msg))
      } else if (msg.t === 'buddy') {
        // It can arrive before the companion exists; it picks this up when it starts.
        this.buddyState = msg.state
        this.app.buddy?.update(msg.state)
      } else if (msg.t === 'app') {
        if (!this.app.commands) throw new Error('This view has no companion.')
        reply(await this.app.commands.run(String(msg.name), msg.args ?? {}))
      } else if (msg.t === 'point') {
        if (!this.app.commands) throw new Error('This view has no companion.')
        reply(await this.app.commands.pointAt(msg))
      } else if (msg.t === 'screen') {
        if (!this.app.commands) throw new Error('This view has no companion.')
        reply({ screen: this.app.commands.screen() })
      }
    } catch (e) {
      reply({ error: (e as Error).message })
    }
  }

  private async snapshot(msg: { ids?: string[]; region?: Box; maxSize?: number }) {
    const { board, camera, renderer } = this.app
    let box: Box
    let items: Item[]
    if (msg.ids?.length) {
      items = board.withDescendants(msg.ids).map((id) => board.get(id)).filter(Boolean) as Item[]
      const b = boxUnion(items.map(itemBox))
      if (!b) throw new Error('None of those items exist.')
      box = { x: b.x - 24, y: b.y - 24, w: b.w + 48, h: b.h + 48 }
    } else {
      box = msg.region ?? camera.viewportWorld()
      items = [...renderer.index.query(box)].map((id) => board.get(id)).filter(Boolean) as Item[]
    }
    const max = msg.maxSize ?? 1200
    const { svg, width, height } = exportSvg(board, items, { box })
    const scale = max / Math.max(width, height)
    const png = await svgToPng(svg, width, height, scale)
    const bytes = new Uint8Array(await png.arrayBuffer())
    let bin = ''
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return { png: btoa(bin), info: { region: box, items: items.length, pixels: [Math.round(width * Math.min(scale, 8192 / width)), Math.round(height * Math.min(scale, 8192 / height))] } }
  }

  private setStatus(state: string, text: string) {
    this.status.dataset.state = state
    this.status.textContent = text
  }

  private flash(text: string) {
    this.setStatus('agent', text)
    clearTimeout(this.statusTimer)
    this.statusTimer = window.setTimeout(() => this.setStatus('live', 'Live'), 2500)
  }
}
