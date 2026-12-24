/**
 * The page's side of what apps on the board can do beyond their own state:
 * see and change the things on this board, read other boards once the person
 * allows it, and pass values along arrows. The app's side is the `riff`
 * object in render/items/app.ts.
 */
import type { App } from '../app'
import { applyOps, type BoardOp } from '../agent/boardTools'
import { freeSpot } from '../agent/copyItems'
import { LOCAL_ORIGIN, itemBox, type AppItem } from '../core/board'
import type { AppMessage, AppServices, AppView } from '../render/items/app'
import { checkQuery, inputsOf, onceEach, queryThings, type ThingQuery, type ThingRow } from './things'

/** An app's output is worked out from its state and inputs: saved and synced, but not a step to undo. */
const OUTPUT = 'riff-app-output'
const OUTPUT_MAX = 100_000
const ALLOWED = 'riff:apps-all-boards'

interface Watch {
  query: ThingQuery
  sent: string
}
interface Running {
  watches: Map<number, Watch>
  /** What it was last told its arrows bring, or null when it hasn't asked. */
  inputs: string | null
  output?: { value: unknown; timer: number }
  putOut: number
}

const SIZE: Record<string, { w: number; h: number }> = { note: { w: 200, h: 200 }, doc: { w: 440, h: 320 }, shape: { w: 160, h: 90 }, text: { w: 200, h: 40 } }

export class AppHost implements AppServices {
  private running = new Map<AppView, Running>()
  private timer = 0

  constructor(private app: App) {
    app.board.onContent(() => this.soon())
    if (app.live) app.live.onLibraryChanged.add(() => void this.readOthers())
  }

  // ---- What the person allows

  private key(a: AppItem) {
    return a.thing ?? a.id
  }

  private allowed(a: AppItem): boolean {
    try {
      return (JSON.parse(localStorage.getItem(ALLOWED) ?? '[]') as string[]).includes(this.key(a))
    } catch {
      return false
    }
  }

  private allow(view: AppView) {
    const a = view.item
    if (!a) return
    try {
      const all = JSON.parse(localStorage.getItem(ALLOWED) ?? '[]') as string[]
      localStorage.setItem(ALLOWED, JSON.stringify([...new Set([...all, this.key(a)])].slice(-500)))
    } catch {
      return this.app.nav.toast("This browser won't remember that, so it isn't allowed")
    }
    view.ask(null)
    void this.readOthers()
  }

  // ---- Telling apps

  private of(view: AppView) {
    let r = this.running.get(view)
    if (!r) this.running.set(view, (r = { watches: new Map(), inputs: null, putOut: 0 }))
    return r
  }

  stopped(view: AppView) {
    clearTimeout(this.running.get(view)?.output?.timer)
    this.running.delete(view)
  }

  /** Something on the board changed: tell apps, a few times a second at most. */
  private soon() {
    if (this.running.size) this.timer ||= window.setTimeout(() => ((this.timer = 0), this.tellAll()), 60)
  }

  private tellAll() {
    for (const [view, r] of this.running) this.tell(view, r)
  }

  /** What other boards had, by query. */
  private others = new Map<string, ThingRow[]>()

  private tell(view: AppView, r: Running) {
    const { board, boardName } = this.app
    const a = view.item
    if (!a || !board.has(a.id)) return
    for (const [id, w] of r.watches) {
      const here = queryThings(board, boardName, w.query, a.id)
      const all = w.query.boards === 'all' && this.allowed(a)
      const list = all ? onceEach([...here, ...(this.others.get(JSON.stringify(w.query)) ?? [])]) : here
      const msg = { rows: id, list, allBoards: all }
      const json = JSON.stringify(msg)
      if (json === w.sent) continue
      w.sent = json
      view.post(msg)
    }
    if (r.inputs !== null) {
      const inputs = inputsOf(board, boardName, a.id)
      const json = JSON.stringify(inputs)
      if (json !== r.inputs) {
        r.inputs = json
        view.post({ inputs })
      }
    }
  }

  private reading = false
  private readAgain = false

  /** Ask Riff's server what the other boards have for the apps that may see them. */
  private async readOthers() {
    if (this.reading) return void (this.readAgain = true)
    this.reading = true
    try {
      const wanted = new Map<string, ThingQuery>()
      for (const [view, r] of this.running) if (view.item && this.allowed(view.item)) for (const w of r.watches.values()) if (w.query.boards === 'all') wanted.set(JSON.stringify(w.query), w.query)
      const next = new Map<string, ThingRow[]>()
      await Promise.all([...wanted].map(async ([key, q]) => next.set(key, (await this.app.boards?.things(q, this.app.boardName).catch(() => null)) ?? this.others.get(key) ?? [])))
      this.others = next
      this.tellAll()
    } finally {
      this.reading = false
      if (this.readAgain) {
        this.readAgain = false
        void this.readOthers()
      }
    }
  }

  // ---- What apps ask for

  message(view: AppView, m: AppMessage) {
    const a = view.item
    if (!a) return
    const r = this.of(view)
    try {
      if (typeof m.watch === 'number') {
        const query = checkQuery(m.query)
        if (r.watches.size >= 20) throw new Error('An app can watch at most 20 queries')
        r.watches.set(m.watch, { query, sent: '' })
        this.tell(view, r)
        if (query.boards === 'all' && this.app.canShare) this.allowed(a) ? void this.readOthers() : view.ask(() => this.allow(view))
      } else if (typeof m.unwatch === 'number') r.watches.delete(m.unwatch)
      else if (m.wantInputs) {
        r.inputs ??= ''
        this.tell(view, r)
      } else if ('output' in m) this.output(view, r, m.output)
      else if (typeof m.call === 'number') view.post({ reply: m.call, value: this.call(a, String(m.do), (m.args ?? {}) as Record<string, unknown>) })
    } catch (e) {
      const error = (e as Error).message.replace(/^ops\[0\] \(\w+\): /, '')
      if (typeof m.call === 'number') view.post({ reply: m.call, error })
      else view.error(error)
    }
  }

  private call(a: AppItem, what: string, args: Record<string, unknown>): unknown {
    const { board, boardName } = this.app
    const id = String(args.id ?? '')
    if (what === 'show') {
      const on = String(args.board ?? boardName)
      if (on === boardName) {
        if (!this.app.nav.goToItem(id)) throw new Error('That is not on this board any more')
      } else this.app.nav.goToBoard(on, id)
      return true
    }
    // Only these: an app can't reach past what a thing says to where it is or what it is.
    const said = Object.fromEntries(['text', 'markdown', 'title', 'color', 'fields'].flatMap((k) => (args[k] === undefined ? [] : [[k, args[k]]])))
    let op: BoardOp
    let inside: string | null = null
    if (what === 'update') {
      const it = board.get(id)
      if (!it) throw new Error('That is not on this board. Things on other boards can be read but not changed from here')
      if (it.type === 'ink' || it.type === 'arrow') throw new Error("Apps can't change drawings")
      if (it.locked) throw new Error('That is locked')
      op = { op: 'update', id, ...said }
    } else if (what === 'add') {
      const type = String(args.type ?? 'note')
      const size = SIZE[type]
      if (!size) throw new Error(`Apps can add ${Object.keys(SIZE).join(', ')}`)
      const into = args.inside === undefined ? null : board.get(String(args.inside))
      if (args.inside !== undefined && into?.type !== 'board') throw new Error('inside must be a nested board on this board')
      inside = into?.id ?? a.parentId ?? null
      const near = itemBox(into ?? a)
      const from = into ? { x: near.x + near.w / 2, y: near.y + near.h / 2 } : { x: near.x + near.w + size.w * 0.75, y: near.y + size.h / 2 }
      const taken = board.all().filter((i) => (i.parentId ?? null) === inside && i.type !== 'ink' && i.type !== 'arrow').map(itemBox)
      const at = freeSpot(from, size.w, size.h, taken, into ? near : undefined) ?? from
      op = { op: 'create', ref: 'new', type: type as 'note', x: Math.round(at.x - size.w / 2), y: Math.round(at.y - size.h / 2), ...size, ...said }
      if (type !== 'doc' && op.text === undefined && op.markdown === undefined) throw new Error('It needs text')
    } else throw new Error(`Unknown call "${what}"`)
    // Each thing an app does is a step the person can take back.
    board.stopCapturing()
    const r = applyOps(board, [op], LOCAL_ORIGIN, { inside })
    board.stopCapturing()
    return r.created.new ?? id
  }

  /** What an app puts out for the apps its arrows point to. Kept on the board, so they have it even when it isn't running. */
  private output(view: AppView, r: Running, value: unknown) {
    if ((JSON.stringify(value ?? null)?.length ?? 0) > OUTPUT_MAX) throw new Error('output is limited to 100,000 characters')
    const put = () => {
      const a = view.item
      const v = r.output?.value
      r.output = undefined
      const cur = a && this.app.board.get(a.id)
      if (cur?.type !== 'app' || JSON.stringify(cur.output ?? null) === JSON.stringify(v ?? null)) return
      r.putOut = performance.now()
      this.app.board.transact(() => this.app.board.update(cur.id, { output: v ?? null } as Partial<AppItem>), OUTPUT)
    }
    if (r.output) r.output.value = value
    // Two apps wired in a circle go round ten times a second, not as fast as they can.
    else r.output = { value, timer: window.setTimeout(put, Math.max(0, r.putOut + 100 - performance.now())) }
  }
}
