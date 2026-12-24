/**
 * The part of a running Riff that shares its boards. It attaches to whatever
 * HTTP server is serving the app (the dev server, `npm start`, or the one
 * riff-mcp brings up when nothing is running) and offers:
 *
 * - /riff/sync?board=name  a WebSocket that keeps a browser tab and the board in step
 * - /riff/info             which boards are open here, and where
 * - /riff/tools            Riff's tools (tools.ts) as JSON, for any program that wants to offer them
 * - /riff/tool             runs one of them
 * - /riff/session          attaches a chat Riff is shown in (sessions.ts)
 * - /riff/library          lists, creates, renames and deletes boards (for Riff's own pages)
 * - /riff/unfurl?url=      a link card's title, summary and picture, for the page
 * - /riff/agents           which agent answers comments, and with which model (for Riff's own pages)
 * - /riff/agents/models    the models an agent offers (?agent=claude)
 * - /riff/home             your ~/.riff settings and extensions, live, and their history
 *
 * Boards are files in one folder (~/boards unless RIFF_BOARDS says otherwise).
 * A small note in ~/.riff/hosts tells agents where each running Riff is.
 */
import { randomBytes } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Duplex } from 'node:stream'
import { spawn } from 'node:child_process'
import { WebSocketServer, type WebSocket } from 'ws'
import * as Y from 'yjs'
import { AGENT_ORIGIN, applyOps, findItems, readBoard, summarize, type BoardOp } from '../src/agent/boardTools'
import { BoardFile } from './boardFile'
import { ThingFiles } from './things'
import { MSG_AGENT_UPDATE, MSG_PLACED, MSG_THING, MSG_UPDATE, frame, readThingFrame } from '../src/sync/frames'
import { canShare, isThingId } from '../src/core/things'
import { checkQuery, queryThings } from '../src/apps/things'
import { itemPath, itemTitle } from '../src/nav/search'
import { LibraryError, boardPath, createBoardFile, listSaved, renameBoardFile, restoreBoardFile, trashBoardFile } from './library'
import { allowsFraming, bareUnfurl, parseUnfurl, type Unfurl } from '../src/core/unfurl'
import { CommentRunner } from './comments'
import { agentById, agentList, agentModels, chooseAgent, chooseModel, toolsReady } from './agents'
import { commentContext } from '../src/comments/prompt'
import { CommentStore } from '../src/comments/model'
import { BuddyRunner } from './buddy'
import { RiffHome } from './riffHome'
import { Sessions } from './sessions'
import { checkToolInput, toolManifest } from './tools'
import { Board, itemBox } from '../src/core/board'
import { boxUnion } from '../src/core/geom'
import { copyItems } from '../src/agent/copyItems'
import { itemLink, outlineBoard, searchLibrary, type LibraryBoard } from '../src/agent/libraryTools'
import type { SearchCache } from '../src/nav/search'
import { searchOtherBoards } from '../src/nav/everywhere'
import { rememberName } from '../src/core/names'
import { Graph, describeWalk, type Kind } from '../src/graph/graph'

export const boardsDir = () => resolve(process.env.RIFF_BOARDS ?? join(homedir(), 'boards'))
export const hostsDir = () => join(process.env.RIFF_HOME ?? join(homedir(), '.riff'), 'hosts')
export const DEFAULT_BOARD = 'default'

/** `app`: a Riff the person started. `agent`: one brought up by riff-mcp because none was running. */
export type HostKind = 'app' | 'agent'
export interface HostInfo {
  riff: 1
  kind: HostKind
  dir: string
  pid: number
  boards: { name: string; openViews: number; lastActive: number }[]
}

/** What a connected view last reported: where its camera is and what is selected. */
interface ViewState {
  visible: { x: number; y: number; w: number; h: number }
  /** The part of the view not covered by the agent's chat, when it is open. */
  open?: { x: number; y: number; w: number; h: number }
  zoom: number
  focus: string | null
  selection: string[]
  at: number
}

type ToolResult = { isError?: boolean; content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[] }

/** Origin of marking an item as shared. Not something to undo: the other board has it by now. */
const SHARED = 'riff-shared'
/** Origin of what the person put on a board from another one, through the server. */
const PLACED = 'riff-placed'

/** The panel the tool call being answered was made for, if any: its board and view are the ones meant. */
const calledFrom = new AsyncLocalStorage<string>()

/** One open board: its file, and the browser tabs showing it. */
class Room {
  readonly file: BoardFile
  readonly views = new Map<WebSocket, ViewState | null>()
  /** Tabs that are a panel in another app's chat, and which one. */
  readonly panels = new Map<WebSocket, string>()
  lastView: ViewState | null = null
  /** Answers comments on this board with the chosen agent. */
  comments?: CommentRunner
  /** Messages for the companion (buddy-ask, buddy-stop, buddy-new), and a hello for each tab that joins. */
  buddy?: { message: (msg: any, room: Room, ws: WebSocket) => void; hello: (ws: WebSocket) => void }
  /** Send every tab here something. */
  say(msg: object) {
    for (const ws of this.views.keys()) if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg))
  }
  private pending = new Map<string, { ws: WebSocket; resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>()
  private seq = 0

  constructor(
    readonly name: string,
    path: string,
    log: (msg: string) => void,
    private things: ThingFiles,
    placed: () => void,
    changed: (room: Room) => void,
  ) {
    this.file = new BoardFile(path, log)
    this.board.resolveThing = things.get
    this.board.doc.on('update', (update: Uint8Array, origin: unknown) => {
      const kind = origin === AGENT_ORIGIN ? MSG_AGENT_UPDATE : origin === PLACED ? MSG_PLACED : MSG_UPDATE
      for (const ws of this.views.keys()) if (ws !== origin && ws.readyState === ws.OPEN) ws.send(frame(kind, update))
    })
    // Shared things put on this board or taken off it: every tab says how many boards a thing is on.
    const now = () => [...this.board.all()].flatMap((i) => (i.thing ? [`${i.id} ${i.thing}`] : [])).sort().join()
    let had = now()
    let telling: NodeJS.Timeout | undefined
    this.board.onContent(() => {
      telling ??= setTimeout(() => {
        telling = undefined
        changed(this)
      }, 300).unref()
    })
    let timer: NodeJS.Timeout | undefined
    this.board.onChange(() => {
      timer ??= setTimeout(() => {
        timer = undefined
        const has = now()
        if (has !== had) placed()
        had = has
      }, 200).unref()
    })
  }

  get board() {
    return this.file.board
  }

  get lastActive() {
    return Math.max(0, ...[...this.views.values()].map((v) => v?.at ?? 0))
  }

  join(ws: WebSocket, panel: string | null = null) {
    this.views.set(ws, null)
    if (panel) this.panels.set(ws, panel)
    // Things that are on other boards too go first, so nothing is ever shown out of date.
    this.things.show(ws, this.board.thingIds())
    ws.send(frame(MSG_UPDATE, Y.encodeStateAsUpdate(this.board.doc)))
    this.buddy?.hello(ws)
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        const buf = new Uint8Array(data as Buffer)
        if (buf[0] === MSG_UPDATE) Y.applyUpdate(this.board.doc, buf.subarray(1), ws)
        else if (buf[0] === MSG_THING) {
          const { id, update } = readThingFrame(buf)
          this.things.receive(ws, id, update)
        }
        return
      }
      let msg: any
      try {
        msg = JSON.parse(String(data))
      } catch {
        return
      }
      if (msg.t === 'things') {
        if (Array.isArray(msg.ids)) this.things.show(ws, msg.ids.map(String))
      } else if (msg.t === 'view') {
        this.lastView = { visible: msg.visible, ...(msg.open ? { open: msg.open } : {}), zoom: msg.zoom, focus: msg.focus ?? null, selection: msg.selection ?? [], at: Date.now() }
        this.views.set(ws, this.lastView)
      } else if (typeof msg.t === 'string' && msg.t.startsWith('buddy-')) {
        // Speaking counts as using this tab: it is the one the agent works in.
        const v = this.views.get(ws)
        if (v) v.at = Date.now()
        this.buddy?.message(msg, this, ws)
      } else if (msg.t === 'reply' && this.pending.has(msg.req)) {
        const p = this.pending.get(msg.req)!
        this.pending.delete(msg.req)
        clearTimeout(p.timer)
        if (msg.error) p.reject(new Error(msg.error))
        else p.resolve(msg)
      }
    })
    ws.on('error', () => ws.terminate())
    ws.on('close', () => {
      this.views.delete(ws)
      this.panels.delete(ws)
      this.things.left(ws)
      for (const [req, p] of this.pending)
        if (p.ws === ws) {
          this.pending.delete(req)
          clearTimeout(p.timer)
          p.reject(new Error('The board view was closed.'))
        }
    })
  }

  /** The tab that is this panel. */
  panelView(panel: string | undefined): WebSocket | null {
    if (panel) for (const [ws, p] of this.panels) if (p === panel && ws.readyState === ws.OPEN) return ws
    return null
  }

  /** The view a tool call means: its own panel, else the one the person most recently used. */
  activeView(): WebSocket | null {
    const own = this.panelView(calledFrom.getStore())
    if (own) return own
    let best: WebSocket | null = null
    let at = -1
    for (const [ws, v] of this.views) if (ws.readyState === ws.OPEN && (v?.at ?? 0) > at) (best = ws), (at = v?.at ?? 0)
    return best
  }

  ask(cmd: Record<string, unknown>, url: string, timeoutMs = 15000): Promise<any> {
    const ws = this.activeView()
    if (!ws) return Promise.reject(new Error(`The board "${this.name}" isn't open in a browser. Open ${url} first.`))
    const req = String(++this.seq)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(req)
        reject(new Error('The board view did not answer in time.'))
      }, timeoutMs)
      this.pending.set(req, { ws, resolve, reject, timer })
      ws.send(JSON.stringify({ ...cmd, req }))
    })
  }
}

const isLoopbackAddress = (a = '') => a === '::1' || a.startsWith('127.') || a.startsWith('::ffff:127.')
const hostname = (host = '') => {
  try {
    return new URL(`http://${host}`).hostname
  } catch {
    return ''
  }
}
const isLocalName = (h: string) => h === 'localhost' || h.endsWith('.localhost') || h === '[::1]' || h.startsWith('127.')
/** Names that can't be pointed at this machine by someone else's DNS: localhost and plain IP addresses. */
const isSafeName = (h: string) => isLocalName(h) || h.startsWith('[') || /^\d+(\.\d+){3}$/.test(h)

export class RiffHost {
  private rooms = new Map<string, Room>()
  private wss = new WebSocketServer({ noServer: true })
  private note = ''
  private url = ''
  private closed = false
  private onExit = () => this.close()
  /** Your companion's conversation: one for this Riff, whichever board you are on. */
  readonly buddy: BuddyRunner
  /** Chats that have Riff open in a panel. */
  readonly sessions = new Sessions(() => this.buddy.agentChanged())
  private lastUsed = Date.now()
  /** ~/.riff: settings and extensions, watched, with a history. */
  readonly home: RiffHome
  /** Things that are on more than one board. */
  private things: ThingFiles

  constructor(
    readonly kind: HostKind,
    readonly dir = boardsDir(),
    private log: (msg: string) => void = () => {},
  ) {
    this.buddy = new BuddyRunner({
      url: () => this.url,
      log: (m) => this.log(m),
      broadcast: (state) => {
        const msg = JSON.stringify({ t: 'buddy', state })
        for (const r of this.rooms.values())
          for (const ws of r.views.keys()) {
            if (ws.readyState !== ws.OPEN) continue
            const chat = this.sessions.agent(r.panels.get(ws))
            ws.send(chat ? JSON.stringify({ t: 'buddy', state: this.buddy.snapshotFor(chat) }) : msg)
          }
      },
    })
    this.things = new ThingFiles(dir, log)
    this.home = new RiffHome(log)
    void this.home.start().catch((e) => log(`can't use ${this.home.dir}: ${(e as Error).message}`))
  }

  /** Start answering on an HTTP server. Requests that aren't ours are left for others. */
  attach(http: Server) {
    http.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const u = new URL(req.url ?? '/', 'http://x')
      if (u.pathname !== '/riff/sync') return
      // Only pages served by this process may connect: no other site can drive the board.
      const { origin, host } = req.headers
      const ok = isSafeName(hostname(host)) && (!origin || origin === `http://${host}` || origin === `https://${host}`)
      if (this.closed || !ok) return void socket.destroy()
      let room: Room
      try {
        room = this.room(u.searchParams.get('board') || DEFAULT_BOARD)
      } catch (e) {
        this.log((e as Error).message)
        return void socket.destroy()
      }
      const panel = u.searchParams.get('via')
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        room.join(ws, panel)
        const chat = this.sessions.get(panel)
        if (chat) chat.board = room.name
      })
    })
  }

  /** Let agents on this computer find this Riff. Call once the server is listening. */
  announce(url: string) {
    this.url = url.replace(/\/$/, '')
    mkdirSync(hostsDir(), { recursive: true })
    this.note = join(hostsDir(), `${process.pid}-${new URL(this.url).port || 80}.json`)
    writeFileSync(this.note, JSON.stringify({ url: this.url, pid: process.pid }))
    process.on('exit', this.onExit)
  }

  close() {
    if (this.closed) return
    this.closed = true
    process.off('exit', this.onExit)
    if (this.note) rmSync(this.note, { force: true })
    this.buddy.stop()
    this.sessions.close()
    this.home.close()
    for (const r of this.rooms.values()) {
      r.comments?.close()
      r.file.close()
      for (const ws of r.views.keys()) ws.terminate()
    }
    this.things.close()
  }

  /** Handles /riff/info, /riff/tool, /riff/library and /riff/unfurl. Returns false when the request isn't ours. */
  handle(req: IncomingMessage, res: ServerResponse): boolean {
    const path = (req.url ?? '').split('?')[0]
    if (path === '/riff/library' || path === '/riff/library/board' || path === '/riff/library/search' || path === '/riff/library/graph' || path === '/riff/library/links' || path === '/riff/library/places' || path === '/riff/library/things') return this.library(req, res, path), true
    if (path === '/riff/agents' || path === '/riff/agents/models') return this.agents(req, res, path), true
    if (path === '/riff/home' || path.startsWith('/riff/home/')) return this.home.handle(req, res, path, isSafeName, hostname), true
    if (path === '/riff/unfurl') {
      this.unfurlRequest(req, res)
      return true
    }
    if (!['/riff/info', '/riff/tool', '/riff/tools', '/riff/session'].includes(path)) return false
    const send = (code: number, body: unknown) => void res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    // For programs on this computer only. Browsers always say where a cross-site
    // request comes from, so anything with an Origin is turned away.
    if (req.headers.origin || !isLoopbackAddress(req.socket.remoteAddress) || !isLocalName(hostname(req.headers.host))) {
      send(403, { error: 'Only for agents on this computer.' })
      return true
    }
    if (path === '/riff/info') {
      send(200, this.info())
      return true
    }
    this.lastUsed = Date.now()
    if (path === '/riff/tools') {
      send(200, { tools: toolManifest() })
      return true
    }
    if (path === '/riff/session' && req.method === 'GET') {
      const q = new URL(req.url ?? '/', 'http://x').searchParams
      const id = q.get('id')
      if (!id || id.length > 400) return send(400, { error: 'Needs an id.' }), true
      this.sessions.attach(res, { id, name: (q.get('name') || 'The chat').slice(0, 40), board: this.boardName(q.get('board') || DEFAULT_BOARD) })
      return true
    }
    if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) {
      send(405, { error: 'POST JSON.' })
      return true
    }
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      let msg: any
      try {
        msg = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return send(400, { error: 'Bad JSON.' })
      }
      if (path === '/riff/session') return send(200, { ok: this.sessions.answer(msg) })
      // riff-mcp, started for one agent run, saying the agent has the tools.
      if (msg.name === 'tools_ready') return send(200, { ok: toolsReady(String(msg.args?.run ?? '')) })
      void this.tool(msg.name, msg.args ?? {}, msg.via).then((r) => send(200, r))
    })
    return true
  }

  /** Whether anyone is using this Riff: a tab, a chat's panel, an agent at work, or a tool call in the last `ms`. */
  inUse(ms: number): boolean {
    if (this.sessions.size || this.buddy.busy || Date.now() - this.lastUsed < ms) return true
    for (const r of this.rooms.values()) if (r.views.size) return (this.lastUsed = Date.now()), true
    return false
  }

  private unfurls = new Map<string, { at: number; value: Promise<Unfurl> }>()

  /**
   * Link previews for the board page. Only the page this server serves may
   * ask: it must send the x-riff header, which another site can't add
   * without a preflight this server never answers.
   */
  private unfurlRequest(req: IncomingMessage, res: ServerResponse) {
    const send = (code: number, body: unknown) => void res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
    const site = req.headers['sec-fetch-site']
    if (req.headers['x-riff'] !== '1' || (site && site !== 'same-origin') || !isSafeName(hostname(req.headers.host))) return send(403, { error: 'Only for the Riff page.' })
    const raw = new URL(req.url ?? '/', 'http://x').searchParams.get('url') ?? ''
    let url: URL
    try {
      url = new URL(raw)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error()
    } catch {
      return send(400, { error: 'Need an http(s) url.' })
    }
    const key = url.href
    const hit = this.unfurls.get(key)
    if (!hit || Date.now() - hit.at > 10 * 60_000) this.unfurls.set(key, { at: Date.now(), value: unfurl(key) })
    void this.unfurls.get(key)!.value.then((u) => send(200, u))
  }

  info(): HostInfo {
    return {
      riff: 1,
      kind: this.kind,
      dir: this.dir,
      pid: process.pid,
      boards: [...this.rooms.values()].map((r) => ({ name: r.name, openViews: r.views.size, lastActive: r.lastActive })),
    }
  }

  private boardUrl(name: string) {
    return `${this.url}/?board=${encodeURIComponent(name)}&live=1`
  }

  private room(name: string): Room {
    let r = this.rooms.get(name)
    if (!r) {
      if (name.length > 120) throw new Error('That board name is too long.')
      // Encoded, so a name can never reach outside the boards folder.
      r = new Room(name, boardPath(this.dir, name), this.log, this.things, () => this.placed(), (room) => this.changed(room))
      this.rooms.set(name, r)
      const room = r
      room.comments = new CommentRunner(room.board, {
        boardName: () => room.name,
        url: () => this.url,
        snapshot: (region) => room.ask({ t: 'snapshot', region, maxSize: 1200 }, this.boardUrl(room.name), 10_000).then((x) => x.png as string),
        log: this.log,
        session: (via) => this.sessions.agent(via),
      })
      room.buddy = {
        hello: (ws) => {
          const chat = this.sessions.agent(room.panels.get(ws))
          ws.send(JSON.stringify({ t: 'buddy', state: chat ? this.buddy.snapshotFor(chat) : this.buddy.snapshot() }))
        },
        message: (msg, at, ws) => {
          if (msg.t === 'buddy-stop') return this.buddy.stop()
          if (msg.t === 'buddy-new') return this.buddy.reset()
          if (msg.t !== 'buddy-ask') return
          const text = String(msg.text ?? '').trim().slice(0, 8000)
          if (!text) return
          const chat = this.sessions.agent(at.panels.get(ws))
          const v = at.activeView()
          const view = (v && at.views.get(v)) ?? at.lastView
          void this.buddy.ask(text, msg.ctx ?? {}, {
            boardName: at.name,
            board: at.board,
            view,
            agent: chat,
            picture: () => at.ask({ t: 'snapshot', maxSize: 1200 }, this.boardUrl(at.name), 10_000).then((x) => x.png as string),
          })
        },
      }
    }
    return r
  }

  private saved() {
    return listSaved(this.dir)
  }

  /**
   * The library screen's requests. Unlike /riff/tool these come from Riff's
   * own pages, so a browser may call them, but only from a page this server
   * served (same origin, on a name only this computer answers to).
   */
  private library(req: IncomingMessage, res: ServerResponse, path: string) {
    const send = (code: number, body: unknown) => void res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
    const { origin, host } = req.headers
    const site = req.headers['sec-fetch-site']
    const ok = isSafeName(hostname(host)) && (!origin || origin === `http://${host}` || origin === `https://${host}`) && (!site || site === 'same-origin' || site === 'none')
    if (!ok || this.closed) return send(403, { error: 'Only for Riff itself.' })
    const u = new URL(req.url ?? '/', 'http://x')
    if (req.method === 'GET' && path === '/riff/library') {
      const boards = new Map(this.saved().map((b) => [b.name, { name: b.name, modified: b.modified, bytes: b.bytes, openViews: 0 }]))
      for (const r of this.rooms.values()) {
        const b = boards.get(r.name) ?? { name: r.name, modified: 0, bytes: 0, openViews: 0 }
        b.openViews = r.views.size
        boards.set(r.name, b)
      }
      return send(200, { dir: this.dir, boards: [...boards.values()] })
    }
    // The person's own search (Cmd+K): every board but the one they are on, which their tab searches itself.
    if (req.method === 'GET' && path === '/riff/library/search') {
      const except = u.searchParams.get('except')
      const boards = this.libraryBoards(except)
      return send(200, { boards: boards.map((b) => b.name), hits: searchOtherBoards(boards, u.searchParams.get('q') ?? '') })
    }
    // What things connect to, on any board, for following connections: refs=[[board, id], …].
    if (req.method === 'GET' && path === '/riff/library/graph') {
      try {
        const refs = JSON.parse(u.searchParams.get('refs') ?? '[]') as unknown
        if (!Array.isArray(refs) || refs.length > 60) throw new Error('refs must be a list of at most 60 [board, id] pairs.')
        const limit = Math.min(60, Math.max(1, Number(u.searchParams.get('limit')) || 14))
        const from = Math.max(0, Number(u.searchParams.get('from')) || 0)
        const g = this.connections()
        return send(200, { around: refs.map((r) => g.around({ board: String(r?.[0] ?? ''), id: String(r?.[1] ?? '') }, { limit, from })) })
      } catch (e) {
        return send(400, { error: (e as Error).message })
      }
    }
    // What links to one thing (id, empty for the board itself), or how many link to each item on a board (no id).
    if (req.method === 'GET' && path === '/riff/library/links') {
      const g = this.connections()
      const board = u.searchParams.get('board') ?? ''
      const id = u.searchParams.get('id')
      return send(200, id === null ? { counts: g.linkedOn(board) } : g.backlinks({ board, id }))
    }
    // What apps the person allowed read from their other boards.
    if (req.method === 'GET' && path === '/riff/library/things') {
      try {
        const q = checkQuery(JSON.parse(u.searchParams.get('q') ?? '{}'))
        return send(200, { things: this.libraryBoards(u.searchParams.get('except')).flatMap(({ name, board }) => (q.inside && !board.has(q.inside) ? [] : queryThings(board, name, q))).slice(0, 5000) })
      } catch (e) {
        return send(400, { error: (e as Error).message })
      }
    }
    // Where shared things are: things=id,id,…
    if (req.method === 'GET' && path === '/riff/library/places') return send(200, { places: this.places((u.searchParams.get('things') ?? '').split(',').slice(0, 2000)) })
    if (req.method === 'GET' && path === '/riff/library/board') {
      const name = u.searchParams.get('name') ?? ''
      const room = this.rooms.get(name)
      let bytes: Uint8Array | null = room ? room.board.encodeAlone() : null
      if (!bytes) {
        try {
          bytes = this.fromFile(name).board.encodeAlone()
        } catch {
          return send(404, { error: 'No such board.' })
        }
      }
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' }).end(Buffer.from(bytes))
      return
    }
    if (req.method !== 'POST' || path !== '/riff/library' || !req.headers['content-type']?.startsWith('application/json')) return send(405, { error: 'POST JSON.' })
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      try {
        const msg = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        const open = [...this.rooms.keys()]
        switch (msg.op) {
          case 'create':
            return send(200, { name: createBoardFile(this.dir, msg.name, open) })
          case 'rename': {
            const from = String(msg.name ?? '')
            // The open board is written out and let go of before its file moves.
            let views: WebSocket[] = []
            const r = renameBoardFile(this.dir, from, msg.to, open, () => {
              // Links written with the old name keep leading here.
              if (existsSync(boardPath(this.dir, from)) || this.rooms.has(from)) rememberName(this.room(from).board.doc, from)
              views = this.closeRoom(from)
            })
            this.tell(views, { t: 'library', event: 'renamed', to: r.name })
            this.log(`renamed board "${from}" to "${r.name}"`)
            return send(200, r)
          }
          case 'delete': {
            const name = String(msg.name ?? '')
            let views: WebSocket[] = []
            const trashId = trashBoardFile(this.dir, name, () => (views = this.closeRoom(name)))
            this.tell(views, { t: 'library', event: 'deleted' })
            this.log(`moved board "${name}" to the trash`)
            return send(200, { trashId })
          }
          case 'restore':
            return send(200, { name: restoreBoardFile(this.dir, msg.trashId, msg.name, open) })
          // The person puts things on another board, or brings them here from one: the same things, not copies.
          case 'place': {
            const ids = Array.isArray(msg.ids) ? msg.ids.map(String) : []
            const r = this.place({ from: String(msg.from ?? ''), to: String(msg.to ?? ''), ids, shared: true, onlyShared: true, seen: true, origin: PLACED })
            return send(200, { top: r.top, already: r.already })
          }
          default:
            return send(400, { error: 'Unknown library request.' })
        }
      } catch (e) {
        send(e instanceof LibraryError ? e.status : 400, { error: (e as Error).message })
      }
    })
  }

  /** Which agent answers comments. Like the library, only for pages this server served. */
  private agents(req: IncomingMessage, res: ServerResponse, path: string) {
    const send = (code: number, body: unknown) => void res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body))
    const { origin, host } = req.headers
    const site = req.headers['sec-fetch-site']
    const ok = isSafeName(hostname(host)) && (!origin || origin === `http://${host}` || origin === `https://${host}`) && (!site || site === 'same-origin' || site === 'none')
    if (!ok || this.closed) return send(403, { error: 'Only for Riff itself.' })
    if (path === '/riff/agents/models') {
      const a = agentById(new URL(req.url ?? '', 'http://x').searchParams.get('agent') ?? '')
      if (!a) return send(404, { error: 'Unknown agent.' })
      return void agentModels(a).then((models) => send(200, { agent: a.id, models }))
    }
    if (req.method === 'GET') {
      const chat = this.sessions.get(new URL(req.url ?? '', 'http://x').searchParams.get('via'))
      return send(200, { ...agentList(), ...(chat ? { session: { name: chat.name } } : {}) })
    }
    if (req.method !== 'POST' || !req.headers['content-type']?.startsWith('application/json')) return send(405, { error: 'POST JSON.' })
    const chunks: Buffer[] = []
    req.on('data', (c) => chunks.push(c))
    req.on('end', () => {
      try {
        const msg = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        // { agent } picks who answers; { agent, model } picks that agent's model ('' = its default).
        if (typeof msg.model === 'string') {
          const a = chooseModel(msg.agent ?? agentList().current, msg.model)
          this.log(`${a.name} now uses ${msg.model.trim() || 'its default model'}`)
        } else {
          const a = chooseAgent(msg.agent)
          this.log(`comments and your companion are answered by ${a.name}`)
        }
        this.buddy.agentChanged()
        send(200, agentList())
      } catch (e) {
        send(400, { error: (e as Error).message })
      }
    })
  }

  /** Save and let go of an open board, so its file can move. Returns the tabs that were showing it. */
  private closeRoom(name: string): WebSocket[] {
    const r = this.rooms.get(name)
    if (!r) return []
    this.rooms.delete(name)
    r.comments?.close()
    r.file.close()
    r.board.release()
    return [...r.views.keys()]
  }

  /** Tell tabs what happened to their board (renamed, deleted), then disconnect them. */
  private tell(views: WebSocket[], msg: { t: 'library'; event: string; to?: string }) {
    for (const ws of views) {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg))
      ws.close(4000, msg.event)
    }
  }


  // ---------------------------------------------------------------- the whole library, read only

  private readers = new Map<string, { stamp: string; board: Board; cache: SearchCache }>()

  /** A board read from its file, for reading only. Kept until the file changes. */
  private fromFile(name: string) {
    const path = boardPath(this.dir, name)
    const st = statSync(path)
    const stamp = `${st.ino}:${st.mtimeMs}:${st.size}`
    let r = this.readers.get(name)
    if (!r || r.stamp !== stamp) {
      const board = new Board()
      const bytes = readFileSync(path)
      board.resolveThing = this.things.get
      if (bytes.length) board.load(new Uint8Array(bytes))
      r?.board.release()
      const fresh = (r = { stamp, board, cache: new Map() })
      // The words of a shared thing change without this board's file changing.
      board.onContent(() => fresh.cache.clear())
      this.readers.set(name, r)
    }
    return r
  }

  /** Every board in the library (but `except`), open ones as they are right now. */
  libraryBoards(except: string | null = null): LibraryBoard[] {
    const out: LibraryBoard[] = []
    const seen = new Set<string>()
    for (const s of this.saved()) {
      seen.add(s.name)
      if (s.name === except) continue
      const room = this.rooms.get(s.name)
      try {
        if (room) out.push({ name: s.name, board: room.board, modified: s.modified, openViews: room.views.size })
        else {
          const r = this.fromFile(s.name)
          out.push({ name: s.name, board: r.board, modified: s.modified, openViews: 0, cache: r.cache })
        }
      } catch (e) {
        this.log(`can't read board "${s.name}": ${(e as Error).message}`)
      }
    }
    for (const [n, room] of this.rooms) if (n !== except && !seen.has(n) && room.board.size) out.push({ name: n, board: room.board, modified: 0, openViews: room.views.size })
    return out
  }

  private graph = new Graph()

  /** Things and connections across the library, as the boards are right now. */
  private connections() {
    return this.graph.update(this.libraryBoards())
  }

  /** A board's name as the library has it, forgiving case ("q3 plan" finds "Q3 plan"). */
  private boardName(name: string): string {
    if (this.rooms.has(name) || existsSync(boardPath(this.dir, name))) return name
    const lower = name.toLowerCase()
    const all = [...this.rooms.keys(), ...this.saved().map((b) => b.name)]
    return all.find((n) => n.toLowerCase() === lower) ?? name
  }

  /** Boards showing in a browser right now. */
  private looking(): string[] {
    // A chat's panel counts from the moment it opens, before its page has loaded.
    return [...new Set([...[...this.rooms.values()].filter((r) => r.views.size).map((r) => r.name), ...this.sessions.boards()])]
  }

  /**
   * Read only across boards: an agent may change a board the person is
   * looking at, or one whose comment it is answering. When no board is open
   * anywhere the agent is working on its own, and may change the board it was given.
   */
  canChange(name: string): boolean {
    const room = this.rooms.get(name)
    if (room?.views.size || this.sessions.boards().includes(name)) return true
    if (room?.comments?.store.all().some((t) => t.status === 'thinking' || t.status === 'waiting')) return true
    return this.looking().length === 0
  }

  private mustBeAbleToChange(name: string) {
    if (this.canChange(name)) return
    const on = this.looking()
    throw new Error(
      `The board "${name}" is read only for you: the person isn't looking at it${on.length ? ` (they are on "${this.currentBoard()}")` : ''}. ` +
        'You can read every board, but only change the one they are on. To bring things from here onto their board, use copy_items.',
    )
  }

  private readOnlyTool(name: string, tool: string, input: Record<string, any>): ToolResult {
    const { board } = this.fromFile(name)
    const out = (v: object) => json({ board: name, youCanChange: this.canChange(name), ...v, ...LINK_HELP })
    if (tool === 'read_board') return out(readBoard(board, input))
    if (tool === 'find_items') return out(findItems(board, input))
    // list_comments
    const store = new CommentStore(board)
    const all = store.all().filter((t) => (input.include === 'all' ? true : input.include === 'waiting' ? t.status === 'waiting' : !t.resolved))
    return out({ count: all.length, comments: all.map((t) => ({ id: t.id, status: t.status, resolved: !!t.resolved, messages: t.messages.map((m) => ({ who: m.who, text: m.text, at: new Date(m.at).toISOString() })), ...commentContext(store, t, name) })) })
  }

  /** Tell every open tab that things were put on a board or taken off one. */
  private placed() {
    for (const r of this.rooms.values()) r.say({ t: 'placed' })
  }

  /** Tell the tabs on other boards that this one changed: an app there may be showing something from it. */
  private changed(room: Room) {
    for (const r of this.rooms.values()) if (r !== room) r.say({ t: 'library-changed' })
  }

  /** Every place each of these shared things is, across the library. */
  private places(things: string[]) {
    const out: Record<string, { board: string; id: string; path: string[] }[]> = {}
    for (const t of things) if (isThingId(t)) out[t] = []
    for (const { name, board } of this.libraryBoards()) {
      if (!board.thingIds().size) continue
      for (const it of board.all()) if (it.thing && Object.hasOwn(out, it.thing)) out[it.thing].push({ board: name, id: it.id, path: itemPath(board, it.id).map((p) => itemTitle(board, p)) })
    }
    return out
  }

  private boardToRead(name: string): Board {
    const b = this.rooms.get(name)?.board ?? (name && existsSync(boardPath(this.dir, name)) ? this.fromFile(name).board : null)
    if (!b) throw new Error(`There is no board called "${name}". list_boards shows them.`)
    return b
  }

  /**
   * Make items on a board shared things, so they can be on others. What they
   * say goes into a file of its own; on the board they look the same. The
   * only change ever made to a board nobody is on.
   */
  private share(from: string, ids: string[]): Map<string, string> {
    const out = new Map<string, string>()
    for (const id of ids) {
      const it = this.boardToRead(from).get(id)
      if (!it || !canShare(it)) continue
      if (it.thing) {
        out.set(id, it.thing)
        continue
      }
      const room = this.room(from)
      const tid = randomBytes(10).toString('hex')
      const thing = this.things.get(tid)
      if (!thing || !room.board.fillThing(id, thing)) throw new Error("Riff couldn't make a file for that.")
      // The words arrive before the item says that is where they are.
      for (const ws of room.views.keys()) this.things.show(ws, [tid])
      room.board.setThing(id, tid, SHARED)
      out.set(id, tid)
    }
    return out
  }

  /** Put items from one board onto another: copies, or the same things. */
  private place(o: { from: string; to: string; ids: string[]; shared?: boolean; onlyShared?: boolean; seen: boolean; inside?: string; at?: { x: number; y: number }; origin?: unknown }) {
    // Both boards have to be there before anything is changed.
    let src = this.boardToRead(o.from)
    this.boardToRead(o.to)
    const room = this.room(o.to)
    const dst = room.board
    if (o.inside && !dst.has(o.inside)) throw new Error(`No item "${o.inside}" on "${o.to}" to copy into.`)
    let ids = o.ids
    const already: Record<string, string> = {}
    let things: Map<string, string> | undefined
    if (o.shared) {
      if (o.onlyShared) {
        ids = ids.filter((id) => src.has(id) && canShare(src.get(id)!))
        if (!ids.length) throw new Error('Only documents, notes and apps can be on several boards.')
      }
      const there = new Map(dst.all().flatMap((i) => (i.thing ? [[i.thing, i.id] as const] : [])))
      for (const id of ids) {
        const t = src.get(id)?.thing
        if (t && there.has(t)) already[id] = there.get(t)!
      }
      ids = ids.filter((id) => !already[id])
      things = this.share(o.from, ids)
      src = this.boardToRead(o.from)
      if (!ids.length) return { created: {}, top: [], missing: [], scale: 1, already, things, parent: null }
    }
    const v = (() => {
      const ws = room.activeView()
      return (ws && room.views.get(ws)) ?? room.lastView
    })()
    // Into what they are inside, when that is a nested board; else the top level.
    const parent = o.inside ?? (v?.focus && dst.get(v.focus)?.type === 'board' ? v.focus : null)
    const k = parent ? (dst.get(parent)!.s ?? 1) : 1
    const ox = parent ? dst.get(parent)!.x : 0
    const oy = parent ? dst.get(parent)!.y : 0
    let center: { x: number; y: number } | undefined
    let fit: { w: number; h: number } | undefined
    if (o.at) center = { x: ox + o.at.x * k, y: oy + o.at.y * k }
    else if (v && v.at > 0 && (!o.seen || room.views.size)) {
      // Where they can see it: the view, less the chat panel when it is open.
      const area = v.open ?? v.visible
      center = { x: area.x + area.w / 2, y: area.y + area.h / 2 }
      fit = { w: area.w, h: area.h }
    } else {
      // Nobody is looking: beside what is already there.
      const level = dst.all().filter((i) => (i.parentId ?? null) === parent)
      const b = boxUnion(level.map(itemBox))
      if (b) center = { x: b.x + b.w + 400 * k, y: b.y + b.h / 2 }
    }
    // Never under the open chat, wherever the agent asked for it; and where Riff picks, not on top of their work either.
    const covered = v?.open ? coveredByChat(v.visible, v.open) : null
    const avoid = [
      ...(covered ? [covered] : []),
      ...(o.at ? [] : dst.all().filter((i) => (i.parentId ?? null) === parent && i.type !== 'ink').map(itemBox)),
    ]
    return { ...copyItems(src, dst, ids, { parent, center, fit, avoid, things, origin: o.origin, from: o.from }), already, things, parent }
  }

  /** Copy items from any board onto the board the person is on (read from the source, never changed), or put the same things there. */
  private async copy(args: Record<string, any>): Promise<ToolResult> {
    const from = this.boardName(String(args.from ?? ''))
    if (!args.from) throw new Error('copy_items needs from: the board to copy from.')
    const ids: string[] = Array.isArray(args.ids) ? args.ids.map(String) : []
    if (!ids.length) throw new Error('copy_items needs ids: the items to copy (read_board, find_items or search_boards give them).')
    const to = args.board ? this.boardName(String(args.board)) : this.currentBoard()
    this.mustBeAbleToChange(to)
    const shared = args.shared === true
    // A board that isn't there yet is made by writing on it, as with every other tool.
    this.room(to)
    const at = args.at && typeof args.at.x === 'number' && typeof args.at.y === 'number' ? args.at : undefined
    this.room(to).say({ t: 'step' })
    const r = this.place({ from, to, ids, shared, seen: args.board != null, inside: typeof args.inside === 'string' ? args.inside : undefined, at })
    this.room(to).say({ t: 'step' })
    const n = Object.keys(r.created).length
    const items = `${n} item${n === 1 ? '' : 's'}`
    if (n) this.buddy.action(shared ? `Put ${items} from “${from}” here too` : `Copied ${items} from “${from}”`)
    const room = this.room(to)
    const show = [...r.top, ...Object.values(r.already)]
    if (args.show !== false && room.views.size) await room.ask({ t: 'app', name: 'select', args: { ids: show } }, this.boardUrl(to), 20_000).catch(() => {})
    const same = Object.keys(r.created).filter((id) => r.things?.has(id))
    return json({
      board: to,
      from,
      copied: n - same.length,
      ...(shared ? { shared: same.length } : {}),
      created: r.created,
      top: r.top,
      scale: r.scale,
      ...(Object.keys(r.already).length ? { alreadyThere: r.already } : {}),
      ...(r.missing.length ? { missing: r.missing } : {}),
      ...(r.parent ? { inside: r.parent } : {}),
    })
  }

  /** The board an agent means when it doesn't say: the one the person used last. */
  private currentBoard(): string {
    const chat = this.sessions.get(calledFrom.getStore())
    if (chat) return chat.board
    const open = [...this.rooms.values()].filter((r) => r.views.size).sort((a, b) => b.lastActive - a.lastActive)
    return open[0]?.name ?? this.saved()[0]?.name ?? DEFAULT_BOARD
  }

  /** The panel a call was made for may only just have opened: give its page a moment to load. */
  private async panelReady(panel: string) {
    for (let i = 0; i < 100; i++) {
      const chat = this.sessions.get(panel)
      if (!chat) return
      // Its page is up once it has said what it shows.
      const room = this.rooms.get(chat.board)
      const ws = room?.panelView(panel)
      if (ws && room!.views.get(ws)) return
      await new Promise((r) => setTimeout(r, 100))
    }
  }

  /**
   * Run one of Riff's tools (tools.ts). Every way in ends here. `via` is the
   * panel it is for, when the call comes from a chat with Riff open in it.
   */
  async tool(name: string, args: Record<string, any>, via?: string): Promise<ToolResult> {
    if (via) return calledFrom.run(via, () => this.runTool(name, args))
    return this.runTool(name, args)
  }

  private async runTool(name: string, args: Record<string, any>): Promise<ToolResult> {
    try {
      checkToolInput(name, args)
      const panel = calledFrom.getStore()
      if (panel && VIEW_TOOLS.has(name)) await this.panelReady(panel)
      if (name === 'list_boards') {
        const names = new Map(this.saved().map((b) => [b.name, new Date(b.modified).toISOString()] as [string, string | null]))
        for (const n of this.rooms.keys()) if (!names.has(n)) names.set(n, null)
        const outlines = args.outline ? new Map(this.libraryBoards().map((b) => [b.name, outlineBoard(b.board)])) : null
        const current = this.currentBoard()
        return json({
          folder: this.dir,
          personIsOn: this.looking().length ? current : null,
          boards: [...names].map(([n, savedAt]) => ({
            name: n,
            savedAt,
            openViews: this.rooms.get(n)?.views.size ?? 0,
            url: this.boardUrl(n),
            youCanChange: this.canChange(n),
            ...(outlines?.has(n) ? { link: itemLink(n), outline: outlines.get(n) } : {}),
          })),
          ...(outlines ? LINK_HELP : {}),
        })
      }
      // Riff's own folder (~/.riff): settings, style and extensions.
      if (name === 'read_riff_folder') return json(args.path ? { path: args.path, text: this.home.readFile(String(args.path)) } : await this.home.overview())
      if (name === 'write_riff_file') {
        if (typeof args.path !== 'string') throw new Error('write_riff_file needs path.')
        if (!args.remove && typeof args.text !== 'string') throw new Error('write_riff_file needs text (the whole file), or remove: true.')
        return json(await this.home.writeFile(args.path, args.remove ? null : args.text, typeof args.note === 'string' ? args.note : undefined))
      }
      if (name === 'riff_folder_history') {
        if (args.restore) {
          await this.home.restore(String(args.restore))
          return json({ done: `went back to ${String(args.restore).slice(0, 10)}`, history: (await this.home.history(8)).map((h) => ({ id: h.id.slice(0, 10), message: h.message })) })
        }
        return json({ history: (await this.home.history(Math.min(50, Number(args.limit) || 20))).map((h) => ({ id: h.id.slice(0, 10), when: new Date(h.at).toISOString(), message: h.message })) })
      }
      if (name === 'search_boards') {
        const queries = Array.isArray(args.queries) ? args.queries.map(String) : typeof args.query === 'string' ? [args.query] : []
        return json({ ...searchLibrary(this.libraryBoards(), { queries, boards: Array.isArray(args.boards) ? args.boards.map((b: unknown) => this.boardName(String(b))) : undefined, type: args.type, limit: args.limit }), ...LINK_HELP })
      }
      if (name === 'follow_connections') {
        const board = args.board ? this.boardName(String(args.board)) : this.currentBoard()
        const w = this.connections().walk({ board, id: String(args.id ?? '') }, { steps: Number(args.steps) || 1, kinds: args.kinds as Kind[] | undefined, limit: Number(args.limit) || undefined })
        if (!w) throw new Error(args.id ? `No thing with id "${args.id}" on "${board}". Ink, arrows and shapes without text have no connections of their own.` : `There is no board called "${board}". list_boards shows them.`)
        return json({ ...describeWalk(w), ...LINK_HELP })
      }
      if (name === 'copy_items') return await this.copy(args)
      const { board: wanted, ...input } = args
      const target = wanted ? this.boardName(String(wanted)) : this.currentBoard()
      // Reading a board nobody has open doesn't open it: it is read from its file, as it is.
      if (READ_TOOLS.has(name) && !this.rooms.has(target) && existsSync(boardPath(this.dir, target))) return this.readOnlyTool(target, name, input)
      if (READ_TOOLS.has(name) && wanted && !this.rooms.has(target)) throw new Error(`There is no board called "${target}". list_boards shows them.`)
      if (WRITE_TOOLS.has(name)) this.mustBeAbleToChange(target)
      const room = this.room(target)
      return await this.boardTool(room, name, input)
    } catch (e) {
      return { isError: true, content: [{ type: 'text', text: (e as Error).message }] }
    }
  }

  private async boardTool(room: Room, name: string, input: Record<string, any>): Promise<ToolResult> {
    const { board } = room
    const url = this.boardUrl(room.name)
    const out = (v: object) => json({ board: room.name, ...v })
    switch (name) {
      case 'open_board':
        if (input.open) openInBrowser(url)
        return out({ url, file: room.file.path, items: board.size, openViews: room.views.size })
      case 'read_board':
        return out(readBoard(board, input))
      case 'find_items':
        return out(findItems(board, input))
      case 'apply_ops': {
        // Made while the person is inside a nested board: it belongs to that board.
        const ws = room.activeView()
        const view = (ws && room.views.get(ws)) ?? room.lastView
        room.say({ t: 'step' })
        const r = applyOps(board, input.ops as BoardOp[], AGENT_ORIGIN, { inside: view?.focus ?? null })
        room.say({ t: 'step' })
        this.buddy.action(describeOps(input.ops as BoardOp[]))
        const touched = [...Object.values(r.created), ...r.changed]
        if (input.show && touched.length) room.ask({ t: 'show', ids: touched }, url).catch(() => {})
        return out(r)
      }
      case 'get_view': {
        const ws = room.activeView()
        const v = (ws && room.views.get(ws)) ?? room.lastView
        if (!v) throw new Error(`The board "${room.name}" isn't open in a browser. Open ${url} first.`)
        const focus = v.focus ? board.get(v.focus) : undefined
        return out({
          ...v,
          focus: focus ? summarize(board, focus, { docText: false }) : null,
          ...(focus?.type === 'board' ? { note: `They are inside the nested board "${focus.id}": items you create without parent belong to it (x, y in the same top-level coordinates as visible). parent: null puts one on the top level.` } : {}),
          selection: v.selection.map((id) => board.get(id)).filter(Boolean).map((it) => summarize(board, it!)),
          updatedSecondsAgo: Math.round((Date.now() - v.at) / 1000),
        })
      }
      case 'show':
        await room.ask({ ...input, t: 'show' }, url)
        return out({ ok: true })
      case 'list_comments': {
        const store = room.comments!.store
        const all = store.all().filter((t) => (input.include === 'all' ? true : input.include === 'waiting' ? t.status === 'waiting' : !t.resolved))
        return out({
          count: all.length,
          comments: all.map((t) => ({
            id: t.id,
            status: t.status,
            resolved: !!t.resolved,
            ...(t.error ? { error: t.error } : {}),
            messages: t.messages.map((m) => ({ who: m.who, text: m.text, at: new Date(m.at).toISOString(), ...(m.by ? { by: m.by } : {}) })),
            ...(() => {
              const c = commentContext(store, t, room.name)
              if (t.anchor === 'ui' && t.ui) return { where: c.where, onRiff: t.ui, answerWith: 'read_riff_folder and write_riff_file (this comment is about Riff itself, not the board)' }
              return { where: c.where, path: c.path, inside: c.inside, area: c.area, pinnedOn: c.pinnedOn, ...(input.items === false ? {} : { target: c.target, nearby: c.nearby, outline: c.outline }) }
            })(),
          })),
        })
      }
      case 'reply_comment': {
        const store = room.comments!.store
        const t = store.get(String(input.id ?? ''))
        if (!t) throw new Error(`No comment with id "${input.id}". Call list_comments for the ids.`)
        const text = String(input.text ?? '').trim()
        if (!text) throw new Error('The reply is empty.')
        store.add(t.id, 'agent', text, { by: typeof input.by === 'string' && input.by.trim() ? input.by.trim().slice(0, 40) : 'Agent' })
        if (input.resolve) store.set(t.id, { resolved: true })
        return out({ ok: true, comment: t.id })
      }
      case 'use_app': {
        const name = String(input.command ?? '')
        this.buddy.action(describeCommand(name, input.args ?? {}))
        const r = await room.ask({ t: 'app', name, args: input.args ?? {} }, url, 60_000)
        const { req: _r, t: _t, ...rest } = r
        return out(rest)
      }
      case 'point_at': {
        if (input.say) this.buddy.action(`Pointed: ${String(input.say).slice(0, 80)}`)
        const r = await room.ask({ t: 'point', ids: input.ids, at: input.at, say: input.say }, url, 20_000)
        const { req: _r, t: _t, ...rest } = r
        return out(rest)
      }
      case 'get_screen': {
        const r = await room.ask({ t: 'screen' }, url)
        return out(r.screen)
      }
      case 'buddy_messages': {
        const s = this.buddy.snapshot()
        return out({ status: s.status, messages: s.messages.slice(-(Number(input.last) || 20)) })
      }
      case 'buddy_reply': {
        const text = String(input.text ?? '').trim()
        if (!text) throw new Error('The reply is empty.')
        this.buddy.reply(text, typeof input.by === 'string' && input.by.trim() ? input.by.trim().slice(0, 40) : 'Agent')
        return out({ ok: true })
      }
      case 'snapshot': {
        const r = await room.ask({ ...input, t: 'snapshot' }, url)
        return { content: [{ type: 'image', data: r.png, mimeType: 'image/png' }, { type: 'text', text: JSON.stringify({ board: room.name, ...r.info }) }] }
      }
      default:
        throw new Error(`This Riff doesn't know the tool "${name}". Update and restart it.`)
    }
  }
}

/** A few words for the conversation about what the agent just did. */
const describeCommand = (name: string, args: Record<string, any>) => {
  if (name === 'pointer') return args.action === 'drag' ? 'Dragged with the pointer' : `Pointer: ${String(args.action ?? 'click').replace('_', '-')}`
  if (name === 'style') return `Style: ${Object.entries(args).map(([k, v]) => `${k} ${v}`).join(', ').slice(0, 60)}`
  if (name === 'type_text') return `Typed “${String(args.text ?? '').slice(0, 40)}${String(args.text ?? '').length > 40 ? '…' : ''}”`
  if (name === 'keys') return `Pressed ${args.combo}`
  const words = name.replace(/_/g, ' ')
  const detail = args.tool ?? args.combo ?? args.query ?? args.name ?? args.url ?? args.to ?? args.action ?? (Array.isArray(args.ids) ? `${args.ids.length} item${args.ids.length === 1 ? '' : 's'}` : '')
  return (words.charAt(0).toUpperCase() + words.slice(1) + (detail ? `: ${String(detail).slice(0, 60)}` : '')).trim()
}

const describeOps = (ops: BoardOp[]) => {
  const n = (k: string) => ops.filter((o) => o.op === k).length
  const parts = [n('create') && `made ${n('create')} item${n('create') === 1 ? '' : 's'}`, n('update') && `changed ${n('update')}`, n('move') && `moved ${n('move')}`, n('delete') && `deleted ${n('delete')}`].filter(Boolean)
  const s = parts.join(', ') || `${ops.length} change${ops.length === 1 ? '' : 's'}`
  return s.charAt(0).toUpperCase() + s.slice(1) + ' on the board'
}

/** The part of the view the chat covers: the view less its open area (a strip on the right or at the bottom). */
const coveredByChat = (view: { x: number; y: number; w: number; h: number }, open: { x: number; y: number; w: number; h: number }) => {
  if (open.w < view.w - 1) return { x: open.x + open.w, y: view.y, w: view.x + view.w - (open.x + open.w), h: view.h }
  if (open.h < view.h - 1) return { x: view.x, y: open.y + open.h, w: view.w, h: view.y + view.h - (open.y + open.h) }
  return null
}

const READ_TOOLS = new Set(['read_board', 'find_items', 'list_comments'])
const WRITE_TOOLS = new Set(['apply_ops'])
/** Answered by the page itself, or from what it last reported. */
const VIEW_TOOLS = new Set(['get_view', 'show', 'snapshot', 'use_app', 'point_at', 'get_screen', 'copy_items'])
const LINK_HELP = { linkAs: 'In your answer, link anything you used from a board as [short label](riff://<board name>/<item id>), e.g. the cite of a search hit. The person clicks it to fly there.' }

const json = (v: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(v, null, 1) }] })

const openInBrowser = (u: string) => {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open'
  // cmd reads & as "next command", so it has to be escaped there.
  const a = process.platform === 'win32' ? ['/c', 'start', '', u.replace(/&/g, '^&')] : [u]
  const child = spawn(cmd, a, { stdio: 'ignore', detached: true })
  child.on('error', () => {})
  child.unref()
}

// ------------------------------------------------------------------ finding a running Riff

export interface RunningRiff {
  url: string
  info: HostInfo
}

const probe = async (url: string): Promise<RunningRiff | null> => {
  try {
    const r = await fetch(`${url}/riff/info`, { signal: AbortSignal.timeout(1500) })
    const info = (await r.json()) as HostInfo
    return info.riff === 1 ? { url, info } : null
  } catch {
    return null
  }
}

/**
 * Every Riff running on this computer, best first: one with a board open in a
 * browser (most recently used), then one the person started, then one another
 * agent brought up.
 */
export const findRunning = async (opts: { url?: string; dir?: string } = {}): Promise<RunningRiff[]> => {
  let urls: string[] = []
  if (opts.url) urls = [opts.url.replace(/\/$/, '')]
  else if (existsSync(hostsDir())) {
    for (const f of readdirSync(hostsDir())) {
      try {
        const { url, pid } = JSON.parse(readFileSync(join(hostsDir(), f), 'utf8'))
        try {
          process.kill(pid, 0)
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code === 'ESRCH') {
            rmSync(join(hostsDir(), f), { force: true })
            continue
          }
        }
        urls.push(url)
      } catch {
        /* being written or removed right now */
      }
    }
  }
  const found = (await Promise.all(urls.map(probe))).filter((r): r is RunningRiff => !!r && (!opts.dir || r.info.dir === opts.dir))
  const active = (r: RunningRiff) => Math.max(0, ...r.info.boards.filter((b) => b.openViews).map((b) => b.lastActive || 1))
  return found.sort((a, b) => active(b) - active(a) || Number(b.info.kind === 'app') - Number(a.info.kind === 'app') || a.info.pid - b.info.pid)
}

/** Fetch a page's head and read its link card. Never throws: a page we can't read gets a bare card. */
export const unfurl = async (url: string): Promise<Unfurl> => {
  try {
    const r = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(6000),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; RiffLinkPreview/1.0)', accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' },
    })
    const embeddable = allowsFraming(r.headers)
    const type = r.headers.get('content-type') ?? ''
    if (!r.ok || !type.includes('html') || !r.body) {
      void r.body?.cancel().catch(() => {})
      return { ...bareUnfurl(url), embeddable }
    }
    // The head is all we need: stop reading after 512 KB.
    const reader = r.body.getReader()
    const chunks: Uint8Array[] = []
    let n = 0
    while (n < 512 * 1024) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      n += value.length
      if (Buffer.from(value).includes('</head>')) break
    }
    void reader.cancel().catch(() => {})
    return { ...parseUnfurl(Buffer.concat(chunks).toString('utf8'), r.url || url, embeddable), url }
  } catch {
    return bareUnfurl(url)
  }
}

