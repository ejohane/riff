import './travel.css'
import type { App } from '../app'
import { itemBox } from '../core/board'
import type { Vec } from '../core/geom'
import { TYPE_LABEL } from '../nav/search'
import { CARD, K, RING, fitCam, fromScreen, inward, outward, ringShape, ringSpots, spoke, toScreen, type Cam } from './dive'
import { reasonText, refKey, type Around, type Neighbour, type Ref, type Thing } from './graph'
import { Pictures } from './pictures'

/** A thing as drawn: its card, and the ring of what it connects to. */
interface Node {
  thing: Thing
  /** The thing whose ring this one sits in: where you came from. */
  parent: Node | null
  /** Where it sits, in its parent's units. */
  at: Vec
  why: Neighbour['why']
  /** Which part of a long list of connections the ring shows. */
  from: number
  total: number
  kids: Node[] | null
  el: HTMLDivElement
  card: HTMLDivElement
  lines: SVGSVGElement
}

/** In units of the zoom that fits a whole ring: how close before a thing takes over, and how far before you're back out. */
const TAKE_OVER = 0.62
const BACK_OUT = 0.5
/** Zooming on the thing in the middle stops here: closer than this there is only the thing itself, on its board. */
const CLOSEST = 1.85

const GLYPH: Partial<Record<Thing['type'], string>> = { board: '▦', doc: '¶', note: '◪', shape: '◇', text: 'T', image: '▣', pdf: '▤', media: '▶', file: '⎙', link: '↗', embed: '◉', app: '⚙', custom: '✦' }

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = '') => Object.assign(document.createElement(tag), { className: cls, textContent: text })
const svgEl = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  return e
}
/** Played from code, not CSS: a card that only changes place in the page must not fade in again. */
const fade = (e: Element, from: number, to: number, ms = 300) => {
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) e.animate([{ opacity: from }, { opacity: to }], { duration: ms, easing: 'ease-out' })
}
const dim = (e: Element, o: number) => {
  const st = (e as HTMLElement).style
  st.opacity = o >= 1 ? '' : String(o)
  // Gone means gone: nothing left there to click.
  st.visibility = o > 0 ? '' : 'hidden'
}
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

/**
 * Following connections. One thing in the middle, everything it connects to
 * (on any board) around it, and around each of those what it connects to.
 * Zoom towards one and it becomes the middle; there is no last step in either
 * direction. Nothing on your boards changes.
 */
export class Travel {
  readonly root: HTMLDivElement
  private world: HTMLDivElement
  private trail: HTMLElement
  private more: HTMLButtonElement
  private openBtn: HTMLButtonElement
  private note: HTMLDivElement
  isOpen = false
  /** The thing in the middle. */
  focus: Node | null = null
  cam: Cam = { x: 0, y: 0, z: 1 }
  private picked: Node | null = null
  private around = new Map<string, Around | null>()
  private pictures: Pictures | null = null
  private raf = 0
  private anim: { from: Cam; to: Cam; t0: number; ms: number; kid: Node | null } | null = null
  /** Goes up whenever a trip starts or ends, so late answers for an old one are dropped. */
  private trip = 0
  private stopBoard: (() => void) | null = null
  private pointers = new Map<number, Vec>()
  private moved = 0
  private busyOut = false
  /** Set when a zoom by hand changed the middle: it glides to rest once the hand stops. */
  private restTimer = 0
  private crossed = false
  /** Where the hand was when it went into something: the same push goes no further until it aims elsewhere or stops. */
  private arrivedAt: Vec | null = null
  /** Until when a zoom that closed this view is kept from zooming the board under it. */
  private spent = 0

  constructor(
    private container: HTMLElement,
    private app: App,
  ) {
    const root = (this.root = el('div', 'riff-travel'))
    root.dataset.testid = 'travel'
    root.setAttribute('role', 'dialog')
    root.setAttribute('aria-label', 'Connections')
    root.tabIndex = -1
    root.hidden = true
    this.world = el('div', 'riff-travel-world')
    const bar = el('div', 'riff-travel-bar')
    this.trail = el('nav', 'riff-travel-trail')
    this.trail.dataset.testid = 'travel-trail'
    this.openBtn = el('button', 'riff-travel-open', 'Open on its board')
    this.openBtn.dataset.testid = 'travel-open'
    this.openBtn.title = 'Go to it on its board (O)'
    this.openBtn.addEventListener('click', () => this.goThere())
    const close = el('button', 'riff-travel-close', '✕')
    close.dataset.testid = 'travel-close'
    close.title = 'Back to your board (Esc)'
    close.setAttribute('aria-label', 'Back to your board')
    close.addEventListener('click', () => this.close())
    bar.append(this.trail, this.openBtn, close)
    this.more = el('button', 'riff-travel-more')
    this.more.dataset.testid = 'travel-more'
    this.more.addEventListener('click', () => this.nextRing())
    this.note = el('div', 'riff-travel-note')
    root.append(this.world, bar, this.more, this.note)
    container.append(root)
    for (const b of [bar, this.more]) b.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.bindPointer()
    this.bindKeys()
    new ResizeObserver(() => {
      if (!this.isOpen || !this.focus) return
      // A turned phone gets a ring of the other shape.
      this.rebuild()
      this.cam = this.fit()
      this.anim = null
      this.draw()
    }).observe(root)
  }

  private size() {
    return { w: this.root.clientWidth || this.container.clientWidth, h: this.root.clientHeight || this.container.clientHeight }
  }
  private shape() {
    const { w, h } = this.size()
    return ringShape(w, h)
  }
  private fit() {
    const { w, h } = this.size()
    return fitCam(w, h)
  }

  // ---------------------------------------------------------------- opening and closing

  /** What to start from: the selected item, the item you are in, or the board itself. */
  private start(): Ref {
    const sel = [...this.app.state.selection.peek()]
    return { board: this.app.boardName, id: (sel.length === 1 ? sel[0] : this.app.state.focus.peek()) ?? '' }
  }

  async open(ref: Ref = this.start()): Promise<boolean> {
    const trip = ++this.trip
    this.around.clear()
    // The first time, every board has to be read: say so when there are many.
    const slow = window.setTimeout(() => this.app.nav.toast('Reading your boards…'), 350)
    const [first] = await this.fetch([ref]).finally(() => clearTimeout(slow))
    if (trip !== this.trip) return false
    if (!first) {
      this.app.nav.toast(ref.id ? 'Drawings have no connections. Pick a note, a document or a labelled shape' : 'Nothing to follow here yet')
      return false
    }
    this.pictures ??= new Pictures({ name: this.app.boardName, board: this.app.board }, (n) => this.app.boards?.bytes(n) ?? Promise.resolve(null))
    this.app.state.editing.value = null
    this.root.hidden = false
    this.isOpen = true
    this.world.replaceChildren()
    this.picked = null
    this.focus = this.node(first.thing, null, { x: 0, y: 0 }, [])
    this.world.append(this.focus.el)
    // Starts exactly over the item on your board, then draws back to show what is around it.
    const it = ref.board === this.app.boardName && ref.id ? this.app.board.get(ref.id) : undefined
    const fit = this.fit()
    if (it) {
      const b = itemBox(it)
      const c = this.app.camera.worldToScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
      const z = Math.min(CLOSEST * fit.z, Math.max(0.2 * fit.z, (b.h * this.app.camera.z) / CARD.h))
      this.cam = { x: c.x / z, y: c.y / z, z }
    } else {
      const { w, h } = this.size()
      const z = fit.z * CLOSEST
      this.cam = { x: w / 2 / z, y: h / 2 / z, z }
    }
    this.root.focus({ preventScroll: true })
    // Something changed on the board meanwhile (your agent, another tab): read the connections again.
    let timer = 0
    this.stopBoard = this.app.board.onChange(() => {
      clearTimeout(timer)
      timer = window.setTimeout(() => void this.refresh(), 500)
    })
    this.settle()
    this.fly(fit, 620)
    return true
  }

  close() {
    if (!this.isOpen) return
    clearTimeout(this.restTimer)
    this.crossed = false
    this.arrivedAt = null
    this.trip++
    this.isOpen = false
    this.anim = null
    cancelAnimationFrame(this.raf)
    this.raf = 0
    this.stopBoard?.()
    this.stopBoard = null
    this.root.hidden = true
    this.world.replaceChildren()
    this.focus = this.picked = null
    this.pointers.clear()
    void this.pictures?.clear()
    this.pictures = null
    this.app.renderer.root.focus({ preventScroll: true })
  }

  /** Go to the thing in the middle (or another), where it really is. */
  goThere(t: Thing | undefined = this.focus?.thing) {
    if (!t) return
    this.close()
    if (t.board !== this.app.boardName) return this.app.nav.goToBoard(t.board, t.id || undefined)
    if (t.id) this.app.nav.goToItem(t.id)
    else this.app.exitTo(null)
  }

  // ---------------------------------------------------------------- what connects to what

  private async fetch(refs: Ref[]): Promise<(Around | null)[]> {
    const missing = refs.filter((r) => !this.around.has(refKey(r)))
    if (missing.length) {
      const got = await (this.app.boards?.around(missing, { name: this.app.boardName, board: this.app.board }, RING) ?? Promise.resolve([]))
      missing.forEach((r, i) => this.around.set(refKey(r), got[i] ?? null))
    }
    return refs.map((r) => this.around.get(refKey(r)) ?? null)
  }

  /** Fill in the ring around the middle, then the rings around those. */
  private async load() {
    const trip = this.trip
    const f = this.focus
    if (!f) return
    if (!f.kids) {
      const [a] = await this.fetch([f.thing])
      if (trip !== this.trip) return
      if (a && !f.kids) this.fill(f, a)
    }
    const kids = f.kids ?? []
    const all = await this.fetch(kids.map((k) => k.thing))
    if (trip !== this.trip) return
    kids.forEach((k, i) => {
      if (!k.kids && all[i] && k.parent === f && f.kids === kids) this.fill(k, all[i]!)
    })
    if (this.focus === f) this.draw()
  }

  private async refresh() {
    if (!this.isOpen || !this.focus) return
    const trip = ++this.trip
    this.around.clear()
    const f = this.focus
    const [a] = await this.fetch([f.thing])
    if (trip !== this.trip || !this.isOpen) return
    // The thing itself was deleted.
    if (!a) return this.close()
    f.thing = a.thing
    this.paint(f)
    this.rebuild()
    this.draw()
  }

  /** Lay the rings out afresh around the middle. */
  private rebuild() {
    const f = this.focus
    if (!f) return
    f.kids?.forEach((k) => k.el.remove())
    f.kids = null
    f.lines.replaceChildren()
    this.picked = null
    void this.load()
  }

  /** The rest of a long list of connections. */
  private async nextRing() {
    const f = this.focus
    if (!f || !f.kids) return
    const trip = this.trip
    const from = f.from + RING >= f.total ? 0 : f.from + RING
    const [a] = (await this.app.boards?.around([f.thing], { name: this.app.boardName, board: this.app.board }, RING, from)) ?? []
    if (!a || trip !== this.trip || this.focus !== f) return
    f.from = from
    f.kids.forEach((k) => k.el.remove())
    f.kids = null
    f.lines.replaceChildren()
    this.picked = null
    this.fill(f, a)
    void this.load()
    this.draw()
  }

  // ---------------------------------------------------------------- drawing

  private node(thing: Thing, parent: Node | null, at: Vec, why: Neighbour['why']): Node {
    const g = el('div', 'riff-travel-node')
    const lines = svgEl('svg', { class: 'riff-travel-lines', width: 1, height: 1 })
    const card = el('div', 'riff-travel-card')
    card.dataset.testid = 'travel-card'
    g.append(lines, card)
    const n: Node = { thing, parent, at, why, from: 0, total: 0, kids: null, el: g, card, lines }
    this.paint(n)
    ;(card as any).__node = n
    return n
  }

  private paint(n: Node) {
    const { card, thing: t } = n
    card.dataset.type = t.type
    card.dataset.board = t.board
    card.dataset.id = t.id
    card.replaceChildren()
    const tinted = (t.type === 'note' || t.type === 'shape') && t.color && /^#[0-9a-f]{6}$/i.test(t.color)
    card.style.setProperty('--tone', tinted ? t.color! : '')
    const head = el('div', 'riff-travel-head')
    head.append(el('i', '', GLYPH[t.type] ?? '•'), el('span', '', t.board === this.app.boardName && t.id ? TYPE_LABEL[t.type] : t.id ? t.board : 'Board'))
    card.append(head, el('div', 'riff-travel-title', t.title || TYPE_LABEL[t.type]))
    if (t.text) card.append(el('div', 'riff-travel-text', t.text))
  }

  private async picture(n: Node) {
    if (n.card.dataset.pic) return
    n.card.dataset.pic = 'asked'
    const url = await this.pictures?.of(n.thing)
    if (!url || !n.el.isConnected) return
    n.card.dataset.pic = 'yes'
    const pic = el('div', 'riff-travel-pic')
    pic.style.backgroundImage = `url("${url}")`
    n.card.append(pic)
  }

  /** Put a thing's connections in a ring around it. */
  private fill(n: Node, a: Around) {
    n.total = a.total
    let near = a.near
    const back = n.parent
    if (back) {
      // The way you came is always in the ring, on the side you came from.
      const k = refKey(back.thing)
      const way = near.find((x) => refKey(x.thing) === k) ?? { thing: back.thing, why: n.why.map((w) => ({ ...w, dir: w.dir === 'in' ? 'out' : w.dir === 'out' ? 'in' : 'both' }) as const) }
      near = [way, ...near.filter((x) => x !== way)].slice(0, RING)
    }
    const spots = ringSpots(near.length, this.shape(), back ? { x: -n.at.x, y: -n.at.y } : undefined)
    // Two steps out, or a ring that came late: it appears, rather than pops.
    fade(n.lines, 0, 1)
    n.kids = near.map((x, i) => this.node(x.thing, n, spots[i], x.why))
    if (back) n.kids[0].el.classList.add('way-back')
    this.connect(n)
    for (const k of n.kids) if (!k.el.classList.contains('way-back')) fade(k.el, 0, 1)
  }

  /** Draw the lines from a thing to its ring, and place the ring. */
  private connect(n: Node) {
    n.lines.replaceChildren()
    for (const k of n.kids ?? []) {
      k.el.style.transform = `translate(${k.at.x}px, ${k.at.y}px) scale(${K})`
      if (k.el.parentElement !== n.el) n.el.append(k.el)
      const w = k.why[0]
      const { a, b } = spoke(k.at)
      const g = svgEl('g', { 'data-kind': w?.kind ?? 'on' })
      g.append(svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y }))
      // An arrowhead at whichever end the connection points to.
      const head = (tip: Vec, tail: Vec) => {
        const d = Math.hypot(tip.x - tail.x, tip.y - tail.y) || 1
        const u = { x: (tip.x - tail.x) / d, y: (tip.y - tail.y) / d }
        const p = (s: number) => `${tip.x - u.x * 9 - u.y * 4.5 * s},${tip.y - u.y * 9 + u.x * 4.5 * s}`
        g.append(svgEl('polygon', { points: `${tip.x},${tip.y} ${p(1)} ${p(-1)}` }))
      }
      if (w && w.kind !== 'on' && w.dir === 'out') head(b, a)
      if (w && w.kind !== 'on' && w.dir === 'in') head(a, b)
      const words = w ? reasonText(w) : ''
      if (words) {
        const t = svgEl('text', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 + 4 })
        t.textContent = words
        g.append(t)
      }
      if (k.el.classList.contains('way-back')) g.classList.add('way-back')
      n.lines.append(g)
    }
  }

  /** The outermost thing drawn: where you came from, so it stays in sight as you leave it. */
  private topNode() {
    return this.focus!.parent ?? this.focus!
  }

  /** The middle changed: keep only what can be seen, mark how deep everything is, and fetch the next rings. */
  private settle() {
    const f = this.focus!
    const outer = this.topNode()
    if (outer.el.parentElement !== this.world || this.world.childElementCount !== 1) {
      outer.el.style.transform = ''
      this.world.replaceChildren(outer.el)
    }
    if (f.parent) {
      f.el.style.transform = `translate(${f.at.x}px, ${f.at.y}px) scale(${K})`
      if (f.el.parentElement !== f.parent.el) f.parent.el.append(f.el)
    }
    const mark = (n: Node, depth: number) => {
      n.el.dataset.depth = String(depth)
      if (Math.abs(depth) <= 1) void this.picture(n)
      n.kids?.forEach((k) => {
        if (k === f) return
        mark(k, depth < 0 ? 2 : depth + 1)
      })
    }
    // Two steps from the middle is as far as anything is drawn.
    const prune = (n: Node, left: number) => {
      if (left) return n.kids?.forEach((k) => k !== f && prune(k, left - 1))
      n.kids?.forEach((k) => k !== f && k.el.remove())
      if (n.kids && !n.kids.includes(f)) {
        n.kids = null
        n.lines.replaceChildren()
      }
    }
    if (f.parent) prune(f.parent, 1)
    prune(f, 2)
    if (f.parent) mark(f.parent, -1)
    for (const x of f.el.children) dim(x, 1)
    if (f.el.dataset.depth && f.el.dataset.depth !== '0') for (const t of f.lines.querySelectorAll('text')) fade(t, 0, 1)
    for (const k of f.kids ?? [])
      if (k.el.dataset.depth === '0') {
        for (const x of [...k.el.children, ...k.lines.children]) if (x.classList.contains('way-back')) dim(x, 1)
        for (const t of k.lines.querySelectorAll('text')) fade(t, 1, 0)
      }
    mark(f, 0)
    this.drawTrail()
    void this.load()
  }

  private drawTrail() {
    const chain: Node[] = []
    for (let n = this.focus; n; n = n.parent) chain.unshift(n)
    this.trail.replaceChildren()
    const shown = chain.slice(-5)
    if (shown.length < chain.length) this.trail.append(el('i', '', '…'))
    shown.forEach((n, i) => {
      if (i || shown.length < chain.length) this.trail.append(el('i', '', '›'))
      const b = el('button', '', n.thing.title)
      b.title = n.thing.title
      if (n === this.focus) b.setAttribute('aria-current', 'true')
      b.addEventListener('click', () => this.backTo(n))
      this.trail.append(b)
    })
  }

  /** Depth marks for rings that arrived after the middle settled. */
  private draw() {
    const f = this.focus
    if (!f) return
    for (const k of f.kids ?? []) {
      k.el.dataset.depth = '1'
      void this.picture(k)
      k.kids?.forEach((g) => (g.el.dataset.depth = '2'))
    }
    if (f.parent) {
      // As you arrive, the thing you came from gives way to its small card in the ring, the way back.
      const fz = this.fit().z
      const inn = Math.min(1, Math.max(0, (this.cam.z / fz - TAKE_OVER) / (0.92 - TAKE_OVER)))
      for (const x of f.parent.el.children) if (x !== f.el) dim(x, 1 - inn)
      for (const x of [...f.el.children, ...f.lines.children]) if (x.classList.contains('way-back')) dim(x, inn)
    }
    const outer = f.parent ? outward(this.cam, f.at) : this.cam
    this.world.style.transform = `scale(${outer.z}) translate(${outer.x}px, ${outer.y}px)`
    const rest = f.total - Math.min(f.total, RING)
    this.more.hidden = rest <= 0
    if (rest > 0) this.more.textContent = `${f.from + 1} to ${Math.min(f.total, f.from + RING)} of ${f.total} connections · Show ${f.from + RING >= f.total ? 'the first' : 'more'}`
    this.note.hidden = !(f.kids && !f.kids.length)
    if (!this.note.hidden) this.note.textContent = 'Nothing connects to this yet.'
    this.root.dataset.focus = refKey(f.thing).replace('\u0000', '/')
  }

  // ---------------------------------------------------------------- moving

  /** The ring card nearest a point on screen, unless the middle card is nearer. */
  private nearest(p: Vec): Node | null {
    let best: Node | null = null
    const centre = toScreen(this.cam, { x: 0, y: 0 })
    // The middle card is big: being on it counts as near it.
    const z = this.cam.z
    if (Math.abs(p.x - centre.x) < (CARD.w / 2) * z && Math.abs(p.y - centre.y) < (CARD.h / 2) * z) return null
    let d = Infinity
    for (const k of this.focus?.kids ?? []) {
      const s = toScreen(this.cam, k.at)
      const e = Math.hypot(s.x - p.x, s.y - p.y)
      if (e < d) (d = e), (best = k)
    }
    return best
  }

  /** After any camera change: does another thing take over the middle? Not a pixel moves when it does. */
  private turnOver(kid: Node | null) {
    for (let guard = 0; guard < 8; guard++) {
      const f = this.focus!
      const fz = this.fit().z
      if (kid && f.kids?.includes(kid) && this.cam.z * K >= TAKE_OVER * fz) {
        this.rebase((c) => inward(c, kid!.at))
        this.focus = kid
        kid = null
        this.picked = null
        this.settle()
        continue
      }
      if (f.parent && this.cam.z < BACK_OUT * fz) {
        const at = f.at
        this.rebase((c) => outward(c, at))
        this.focus = f.parent
        this.picked = null
        this.settle()
        continue
      }
      break
    }
  }

  /** Rewrite the camera, and any flight under way, in another thing's units. */
  private rebase(f: (c: Cam) => Cam) {
    this.cam = f(this.cam)
    if (this.anim) {
      this.anim.from = f(this.anim.from)
      this.anim.to = f(this.anim.to)
    }
  }

  /** Zoom at a point on screen, by hand. What you zoom towards drifts to the middle. */
  zoomBy(factor: number, p: Vec) {
    if (!this.isOpen || !this.focus) return
    this.anim = null
    const was = this.focus
    const { w, h } = this.size()
    const fz = this.fit().z
    if (this.arrivedAt && Math.hypot(p.x - this.arrivedAt.x, p.y - this.arrivedAt.y) > 24) this.arrivedAt = null
    const held = !!this.arrivedAt
    const kid = factor > 1 && !held ? this.nearest(p) : null
    let z = this.cam.z * factor
    if (factor > 1 && !kid) z = Math.max(this.cam.z, Math.min(z, held ? fz : CLOSEST * fz))
    const under = fromScreen(this.cam, p)
    this.cam = { x: p.x / z - under.x, y: p.y / z - under.y, z }
    const target = toScreen(this.cam, kid ? kid.at : { x: 0, y: 0 })
    const pull = 1 - Math.min(factor, 1 / factor) ** 1.6
    this.cam.x += ((w / 2 - target.x) * pull) / z
    this.cam.y += (((h + 56) / 2 - target.y) * pull) / z
    this.turnOver(kid)
    if (factor < 1 && !this.focus.parent && this.cam.z < BACK_OUT * fz) {
      this.cam.z = Math.max(this.cam.z, 0.4 * fz)
      void this.stepOut()
      if (!this.isOpen) return void (this.spent = performance.now() + 300)
    }
    if (this.focus !== was) {
      this.crossed = true
      if (kid && this.focus === kid) this.arrivedAt = p
    }
    clearTimeout(this.restTimer)
    this.restTimer = window.setTimeout(() => {
      if (this.crossed && this.isOpen && !this.anim && !this.pointers.size) this.fly(this.fit(), 420)
      this.crossed = false
      this.arrivedAt = null
    }, 220)
    this.draw()
  }

  /**
   * Zoomed out past where you started: the board (or document) it sits on
   * comes in around it. Past a root board there is only your desk: close.
   */
  private async stepOut() {
    if (this.busyOut) return
    const f = this.focus!
    const up = this.around.get(refKey(f.thing))?.near.find((n) => n.why.some((w) => w.kind === 'on' && w.dir === 'out'))
    if (!up) {
      if (!f.thing.id) this.close()
      return
    }
    this.busyOut = true
    const trip = this.trip
    try {
      const [a] = await this.fetch([up.thing])
      if (!a || trip !== this.trip || this.focus !== f || f.parent) return
      const k = refKey(f.thing)
      const outer = this.node(a.thing, null, { x: 0, y: 0 }, [])
      const mine = a.near.some((n) => refKey(n.thing) === k) ? a.near : [{ thing: f.thing, why: [{ kind: 'on', dir: 'in' } as const] }, ...a.near].slice(0, RING)
      this.fill(outer, { ...a, near: mine })
      const i = outer.kids!.findIndex((n) => refKey(n.thing) === k)
      const stand = outer.kids![i]
      f.parent = outer
      f.at = stand.at
      f.why = stand.why
      outer.kids![i] = f
      stand.el.remove()
      this.settle()
      this.turnOver(null)
      this.draw()
      // Carry on the way you were going, to see all of it.
      if (!this.anim) this.fly(this.fit(), 420)
    } finally {
      this.busyOut = false
    }
  }

  /** Glide to a camera (in the middle's units). `kid` is the thing being flown to. */
  private fly(to: Cam, ms: number, kid: Node | null = null) {
    this.anim = { from: { ...this.cam }, to, t0: performance.now(), ms, kid }
    if (!this.raf) this.raf = requestAnimationFrame(() => this.tick())
  }

  private tick() {
    this.raf = 0
    const a = this.anim
    if (!a || !this.isOpen) return
    const t = Math.min(1, (performance.now() - a.t0) / a.ms)
    const e = ease(t)
    const { w, h } = this.size()
    const mid = (c: Cam): Vec => ({ x: w / 2 / c.z - c.x, y: h / 2 / c.z - c.y })
    const z = a.from.z * (a.to.z / a.from.z) ** e
    // A pure zoom about one point on screen, so the path is a straight glide and not a swoop.
    const inv = 1 / a.from.z - 1 / a.to.z
    const k = Math.abs(a.to.z / a.from.z - 1) < 1e-3 ? 1 - e : (1 / z - 1 / a.to.z) / inv
    const m0 = mid(a.from)
    const m1 = mid(a.to)
    const m = { x: m1.x + (m0.x - m1.x) * k, y: m1.y + (m0.y - m1.y) * k }
    this.cam = t >= 1 ? { ...a.to } : { x: w / 2 / z - m.x, y: h / 2 / z - m.y, z }
    this.turnOver(a.kid)
    if (t >= 1) this.anim = null
    this.draw()
    if (this.anim) this.raf = requestAnimationFrame(() => this.tick())
  }

  get moving() {
    return !!this.anim
  }

  /** Dive to something in the ring: it becomes the middle. */
  goTo(kid: Node) {
    if (!this.focus?.kids?.includes(kid)) return
    this.fly(outward(this.fit(), kid.at), 760, kid)
  }

  /** Back out to something on the trail (or just centre the middle again). */
  private backTo(n: Node) {
    let to = this.fit()
    let steps = 0
    const down: Node[] = []
    for (let x = this.focus; x && x !== n; x = x.parent) down.push(x)
    if (down.length && !down[down.length - 1].parent) return
    // The far end's own view, written step by step in the units of the thing in the middle now.
    for (const x of down.reverse()) {
      to = inward(to, x.at)
      steps++
    }
    this.fly(to, 420 + Math.min(4, steps) * 260)
  }

  back() {
    const p = this.focus?.parent
    if (!p) return false
    this.backTo(p)
    return true
  }

  // ---------------------------------------------------------------- hands

  private point(e: { clientX: number; clientY: number }): Vec {
    const r = this.root.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  private bindPointer() {
    const root = this.root
    window.addEventListener(
      'wheel',
      (e) => {
        if (this.isOpen || performance.now() > this.spent) return
        this.spent = performance.now() + 200
        e.preventDefault()
        e.stopImmediatePropagation()
      },
      { passive: false, capture: true },
    )
    root.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        const unit = e.deltaMode === 1 ? 16 : 1
        // Same as on a board: pinch (or Ctrl/Cmd and the wheel) zooms, two fingers pan.
        if (e.ctrlKey || e.metaKey) return this.zoomBy(Math.exp(Math.max(-60, Math.min(60, -e.deltaY * unit)) * 0.01), this.point(e))
        this.pan(-e.deltaX * unit, -e.deltaY * unit)
      },
      { passive: false },
    )
    let last = 1
    root.addEventListener('gesturestart', (e) => {
      e.preventDefault()
      last = 1
    })
    root.addEventListener('gesturechange', (e: any) => {
      e.preventDefault()
      if (this.pointers.size) return
      this.zoomBy(e.scale / last, this.point(e))
      last = e.scale
    })
    root.addEventListener('contextmenu', (e) => e.preventDefault())
    root.addEventListener('pointerdown', (e) => {
      if (e.button > 1) return
      if (!this.pointers.size) this.moved = 0
      this.pointers.set(e.pointerId, this.point(e))
      root.setPointerCapture(e.pointerId)
    })
    root.addEventListener('pointermove', (e) => {
      const was = this.pointers.get(e.pointerId)
      if (!was) return
      const now = this.point(e)
      const pts = [...this.pointers.entries()]
      if (pts.length === 2) {
        const other = pts.find(([id]) => id !== e.pointerId)![1]
        const mid = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 }
        const d0 = Math.hypot(was.x - other.x, was.y - other.y)
        const d1 = Math.hypot(now.x - other.x, now.y - other.y)
        this.moved = 99
        this.pan((now.x - was.x) / 2, (now.y - was.y) / 2)
        if (d0 > 8 && d1 > 8 && d0 !== d1) this.zoomBy(d1 / d0, mid)
      } else if (pts.length === 1) {
        this.moved += Math.hypot(now.x - was.x, now.y - was.y)
        if (this.moved > 4) this.pan(now.x - was.x, now.y - was.y)
      }
      this.pointers.set(e.pointerId, now)
    })
    const up = (e: PointerEvent) => {
      if (!this.pointers.delete(e.pointerId) || e.type === 'pointercancel' || this.moved > 4 || this.pointers.size) return
      const card = (document.elementsFromPoint(e.clientX, e.clientY).find((x) => (x as any).__node) as any)?.__node as Node | undefined
      if (!card) return
      // Something further out was clicked: head for the ring card it belongs to.
      let n: Node | null = card
      while (n && n !== this.focus && n.parent !== this.focus) n = n.parent
      if (n && n !== this.focus) this.goTo(n)
      else if (card === this.focus?.parent) this.back()
    }
    root.addEventListener('pointerup', up)
    root.addEventListener('pointercancel', up)
    root.addEventListener('dblclick', (e) => {
      const card = (document.elementsFromPoint(e.clientX, e.clientY).find((x) => (x as any).__node) as any)?.__node as Node | undefined
      if (card && card === this.focus && !this.moving) this.goThere()
    })
  }

  private pan(dx: number, dy: number) {
    if (!this.focus) return
    this.anim = null
    this.crossed = false
    this.cam.x += dx / this.cam.z
    this.cam.y += dy / this.cam.z
    // The middle never gets lost off screen.
    const { w, h } = this.size()
    const c = toScreen(this.cam, { x: 0, y: 0 })
    const reach = { x: this.shape().rx * this.cam.z + w * 0.2, y: this.shape().ry * this.cam.z + h * 0.2 }
    this.cam.x += (Math.max(w / 2 - reach.x, Math.min(w / 2 + reach.x, c.x)) - c.x) / this.cam.z
    this.cam.y += (Math.max(h / 2 - reach.y, Math.min(h / 2 + reach.y, c.y)) - c.y) / this.cam.z
    this.draw()
  }

  private pick(n: Node | null) {
    this.picked?.card.classList.remove('picked')
    this.picked = n
    n?.card.classList.add('picked')
  }

  /** The ring card in a direction from the picked one (or from the middle). */
  private toward(d: Vec) {
    const from = this.picked?.at ?? { x: 0, y: 0 }
    let best: Node | null = null
    let score = Infinity
    for (const k of this.focus?.kids ?? []) {
      if (k === this.picked) continue
      const v = { x: k.at.x - from.x, y: k.at.y - from.y }
      const along = v.x * d.x + v.y * d.y
      if (along <= 1) continue
      const s = along + 2 * Math.abs(v.x * d.y - v.y * d.x)
      if (s < score) (score = s), (best = k)
    }
    if (best) this.pick(best)
  }

  private bindKeys() {
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.isOpen) return
        const a = document.activeElement as HTMLElement | null
        if (a && !this.root.contains(a) && (a.isContentEditable || a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')) return
        const mod = e.metaKey || e.ctrlKey
        // Search takes you somewhere on a board: go back there first.
        if (mod && (e.code === 'KeyK' || e.code === 'KeyF')) return this.close()
        const dirs: Record<string, Vec> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } }
        const { w, h } = this.size()
        const middle = { x: w / 2, y: (h + 56) / 2 }
        let used = true
        if (e.key === 'Escape' || (e.code === 'KeyX' && !mod)) this.close()
        else if (e.key === 'Backspace' || (e.altKey && e.key === 'ArrowLeft')) this.back()
        else if (dirs[e.key]) this.toward(dirs[e.key])
        else if (e.key === 'Enter' && a instanceof HTMLButtonElement) used = false
        else if (e.key === 'Enter' && this.picked && !mod) this.goTo(this.picked)
        else if (e.key === 'Enter' || (e.code === 'KeyO' && !mod)) this.goThere(this.picked?.thing)
        else if (mod && (e.key === '=' || e.key === '+')) this.zoomBy(1.25, this.picked ? toScreen(this.cam, this.picked.at) : middle)
        else if (mod && e.key === '-') this.zoomBy(0.8, middle)
        else if (mod && e.key === '0') this.fly(this.fit(), 300)
        else used = e.key !== 'Tab' && !(mod && ['c', 'r', 'v'].includes(e.key.toLowerCase())) && e.key !== ' '
        // The board underneath must not act on keys meant for this.
        if (used) e.preventDefault()
        e.stopImmediatePropagation()
      },
      true,
    )
  }
}
