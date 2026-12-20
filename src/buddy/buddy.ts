import './buddy.css'
import type { App } from '../app'
import { itemBox } from '../core/board'
import { boxUnion, type Box, type Vec } from '../core/geom'
import { formatReply } from '../comments/format'

/**
 * Your companion: a small coral blob that lives in the bottom-right corner,
 * just above the map. It breathes, blinks and looks your way. Click it (or
 * press Cmd+J) and talk to it. Your words go to your agent (Claude Code,
 * Copilot, pi or any other, whichever answers comments) through Riff's local
 * server, together with what you are looking at.
 *
 * The agent can use the whole app the way you do. Whatever it does, you see:
 * the blob turns into a cursor, flies out to the spot, says what it is doing,
 * does it, and goes back home. It never acts unless you asked.
 *
 * It costs nothing while it sits: its life is CSS animation on the compositor,
 * and it only runs frames while it travels.
 */

export type BuddyWho = 'person' | 'agent' | 'action' | 'error'
export interface BuddyMessage {
  id: string
  who: BuddyWho
  text: string
  at: number
  by?: string
}
export interface BuddyState {
  messages: BuddyMessage[]
  status: 'idle' | 'thinking' | 'waiting'
  /** Who answers, e.g. "Claude Code". */
  agent?: string
  /** Whether that agent can use the app (has the Riff tools). */
  tools?: boolean
  /** Who can answer, for the picker (from a Riff server that has one). */
  agents?: { current: string; agents: { id: string; name: string; available: boolean }[] }
}

/** Its size at home, in px (the blob's width). */
const BLOB = 34
/** Pause this long over the board and that is "what you are pointing at". */
const DWELL_MS = 220
const HIDDEN_KEY = 'riff:buddy-hidden'
/** Things it never sits on. The map it sits on top of; bars along the bottom it sits above. */
const OBSTACLES = '.riff-toolbar, .riff-style, .riff-docbar, .riff-pagebar'

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const SEND_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>`

/** home: sitting in its corner. away: out on the board, doing something, as a cursor. */
type Mode = 'home' | 'away'

export class Buddy {
  readonly el: HTMLDivElement
  private squish: HTMLDivElement
  private eyes: HTMLDivElement
  private sayEl: HTMLDivElement
  readonly chat: HTMLDivElement
  private logEl: HTMLDivElement
  private input: HTMLTextAreaElement
  private sendBtn: HTMLButtonElement
  private whoEl: HTMLSpanElement
  private pickEl: HTMLSelectElement
  private callBtn: HTMLButtonElement
  private offEl: HTMLDivElement

  /** Where it is, in window pixels: the middle of the blob at home, the tip of its cursor when away. */
  pos: Vec
  /** Where it lives: above the map, bottom right. */
  home: Vec
  /** Your pointer, in window pixels (null until it moves). */
  pointer: Vec | null = null
  /** Where you last paused on the board (or clicked it): what "this" means when you ask. */
  boardPointer: Vec | null = null
  mode: Mode = 'home'
  private raf = 0
  private lastT = 0
  private flight: { from: Vec; to: Vec; t0: number; ms: number; done: () => void } | null = null
  private workTimer = 0
  private sayTimer = 0
  private dwellTimer = 0
  private look = ''
  state: BuddyState = { messages: [], status: 'idle' }
  /** How to reach Riff's server; null when this page isn't connected to one. */
  send: ((msg: Record<string, unknown>) => void) | null = null
  private seen = 0
  /** Frames it moved, for the speed test. */
  frames = 0

  constructor(
    private app: App,
    private container: HTMLElement,
  ) {
    this.home = this.findHome()
    this.pos = { ...this.home }

    this.el = el('div', 'riff-buddy')
    this.el.dataset.testid = 'buddy'
    this.el.dataset.mode = 'home'
    const glow = el('div', 'riff-buddy-glow')
    // squish: stretches along its path while it travels. blob: the soft body.
    this.squish = el('div', 'riff-buddy-squish')
    const blob = el('div', 'riff-buddy-blob')
    this.eyes = el('div', 'riff-buddy-eyes')
    this.eyes.append(el('i'), el('i'))
    blob.append(this.eyes)
    this.squish.append(blob)
    const hit = el('button', 'riff-buddy-hit')
    hit.dataset.testid = 'buddy-hit'
    hit.title = 'Talk to your companion (Cmd+J)'
    hit.setAttribute('aria-label', 'Talk to your companion')
    hit.addEventListener('pointerdown', (e) => e.stopPropagation())
    hit.addEventListener('click', (e) => {
      e.stopPropagation()
      this.toggleChat()
    })
    this.sayEl = el('div', 'riff-buddy-say')
    this.sayEl.hidden = true
    this.sayEl.dataset.testid = 'buddy-say'
    this.sayEl.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.sayEl.addEventListener('click', () => this.sayEl.dataset.kind === 'reply' && this.openChat())
    this.el.append(glow, this.squish, hit, this.sayEl)

    // The conversation.
    this.chat = el('div', 'riff-buddy-chat')
    this.chat.hidden = true
    this.chat.dataset.testid = 'buddy-chat'
    const head = el('div', 'riff-buddy-head')
    const dot = el('span', 'riff-buddy-dot')
    const title = el('b', '', 'Buddy')
    this.whoEl = el('span', 'who')
    // Which agent answers: the same choice as comments, kept in ~/.riff/agent.json.
    this.pickEl = el('select', 'riff-buddy-agent')
    this.pickEl.dataset.testid = 'buddy-agent'
    this.pickEl.title = 'Which agent answers'
    this.pickEl.hidden = true
    this.pickEl.addEventListener('change', () => void this.chooseAgent(this.pickEl.value))
    this.whoEl.append(this.pickEl)
    const fresh = el('button', '', 'New chat')
    fresh.title = 'Start a new conversation'
    fresh.addEventListener('click', () => this.send?.({ t: 'buddy-new' }))
    const hide = el('button', '', 'Hide')
    hide.title = 'Send your companion away (Cmd+J brings it back)'
    hide.addEventListener('click', () => this.setHidden(true))
    head.append(dot, title, this.whoEl, fresh, hide)
    this.logEl = el('div', 'riff-buddy-log')
    this.logEl.dataset.testid = 'buddy-log'
    const form = el('form', 'riff-buddy-form')
    this.input = el('textarea')
    this.input.rows = 1
    this.input.placeholder = 'Ask me anything, or tell me what to do…'
    this.input.dataset.testid = 'buddy-input'
    this.sendBtn = el('button')
    this.sendBtn.type = 'submit'
    this.sendBtn.innerHTML = SEND_SVG
    this.sendBtn.title = 'Send (Enter)'
    this.sendBtn.dataset.testid = 'buddy-send'
    form.append(this.input, this.sendBtn)
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      this.submit()
    })
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        this.submit()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        this.closeChat()
      } else if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ' && !this.input.value) {
        // Nothing typed: Cmd+Z takes back what it did on the board.
        e.preventDefault()
        if (e.shiftKey) this.app.redo()
        else this.app.undo()
      }
    })
    this.input.addEventListener('input', () => this.autosize())
    this.offEl = el('div', 'riff-buddy-off')
    this.offEl.hidden = true
    this.chat.append(head, this.logEl, form, this.offEl)
    for (const ev of ['pointerdown', 'wheel', 'dblclick', 'contextmenu', 'keydown'] as const) this.chat.addEventListener(ev, (e) => e.stopPropagation(), { passive: ev !== 'contextmenu' } as any)

    this.callBtn = el('button', 'riff-buddy-call')
    this.callBtn.title = 'Bring your companion back (Cmd+J)'
    this.callBtn.dataset.testid = 'buddy-call'
    this.callBtn.hidden = true
    this.callBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.callBtn.addEventListener('click', () => this.setHidden(false))

    container.append(this.el, this.chat, this.callBtn)
    this.place()
    this.render()

    // It stays home, but it notices you: its eyes follow your pointer, and it
    // remembers where on the board you last paused, so "this" means something.
    window.addEventListener('pointermove', (e) => e.isTrusted && this.onPointer(e, false), { capture: true, passive: true })
    window.addEventListener('pointerdown', (e) => {
      if (!e.isTrusted) return
      this.onPointer(e, true)
      // Clicking elsewhere puts the conversation away; it carries on in the background.
      if (!this.chat.hidden && !this.chat.contains(e.target as Node) && !this.el.contains(e.target as Node)) this.closeChat()
    }, { capture: true, passive: true })
    window.addEventListener('keydown', (e) => {
      // Esc puts the conversation away first, wherever the keyboard is.
      if (e.key === 'Escape' && e.isTrusted && this.chatOpen) {
        e.preventDefault()
        e.stopImmediatePropagation()
        this.closeChat()
        return
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.code === 'KeyJ') {
        e.preventDefault()
        e.stopImmediatePropagation()
        if (this.hidden) this.setHidden(false)
        this.toggleChat()
      }
    }, true)

    // Its home moves when the window, the map or the bars along the bottom do.
    const rehome = () => this.rehome()
    window.addEventListener('resize', rehome)
    const ro = new ResizeObserver(rehome)
    const watch = () => {
      ro.disconnect()
      for (const e of container.querySelectorAll<HTMLElement>(`.riff-minimap, ${OBSTACLES}`)) ro.observe(e)
    }
    // Some bars are made later than the companion; look again once the app has settled.
    requestAnimationFrame(() => {
      watch()
      rehome()
    })
    setTimeout(watch, 1500)
    if (localStorage.getItem(HIDDEN_KEY) === '1') this.setHidden(true)
  }

  // ------------------------------------------------------------ where it lives

  private get hidden() {
    return this.el.hidden
  }

  setHidden(on: boolean) {
    this.el.hidden = on
    this.callBtn.hidden = !on
    if (on) this.closeChat()
    this.placeCall()
    try {
      localStorage.setItem(HIDDEN_KEY, on ? '1' : '0')
    } catch {
      /* private mode */
    }
  }

  /** Bottom right, just above the map; above the bars along the bottom when they reach the corner. */
  private findHome(): Vec {
    const W = window.innerWidth
    const H = window.innerHeight
    const r = BLOB / 2 + 6
    const visible = (e: Element | null) => {
      if (!e) return null
      const b = e.getBoundingClientRect()
      return b.width > 0 && b.height > 0 ? b : null
    }
    const map = visible(this.container.querySelector('.riff-minimap'))
    const p = map ? { x: map.right - r + 4, y: map.top - r } : { x: W - 14 - r, y: H - 16 - r }
    // Out of the way of the toolbar, the style bar and the doc bar (on a phone they span the width).
    for (let i = 0; i < 4; i++) {
      let moved = false
      for (const e of this.container.querySelectorAll(OBSTACLES)) {
        const b = visible(e)
        if (!b || p.x + r < b.left || p.x - r > b.right || p.y + r < b.top || p.y - r > b.bottom) continue
        // A tall bar on the right (the page's pens): sit beside it. Anything else: sit above it.
        if (b.height > b.width && b.right > W - 80) p.x = b.left - r
        else p.y = b.top - r
        moved = true
      }
      if (!moved) break
    }
    return { x: Math.round(Math.max(r, p.x)), y: Math.round(Math.max(r, p.y)) }
  }

  private rehome() {
    const h = this.findHome()
    if (h.x === this.home.x && h.y === this.home.y) return
    this.home = h
    this.placeCall()
    if (this.mode === 'home' && !this.flight) {
      this.pos = { ...h }
      this.place()
    }
    this.placeChat()
  }

  private placeCall() {
    this.callBtn.style.left = this.home.x - 9 + 'px'
    this.callBtn.style.top = this.home.y - 9 + 'px'
  }

  private onPointer(e: PointerEvent, down: boolean) {
    const p = { x: e.clientX, y: e.clientY }
    this.pointer = p
    const t = e.target as Element | null
    const onBoard = !!t && this.app.renderer.root.contains(t) && !t.closest('.riff-buddy')
    clearTimeout(this.dwellTimer)
    if (onBoard) {
      if (down) this.boardPointer = p
      else this.dwellTimer = window.setTimeout(() => (this.boardPointer = p), DWELL_MS)
    }
    if (this.mode === 'home') this.glance(p)
  }

  /** Its eyes turn a little towards your pointer. One style write, and only when the look changes. */
  private glance(p: Vec) {
    const dx = p.x - this.pos.x
    const dy = p.y - this.pos.y
    const d = Math.hypot(dx, dy) || 1
    const k = Math.min(1, d / 160) * 2.2
    const look = `${Math.round((dx / d) * k * 2) / 2}px ${Math.round((dy / d) * k * 2) / 2}px`
    if (look === this.look) return
    this.look = look
    this.eyes.style.translate = look
  }

  private setMode(m: Mode) {
    if (this.mode === m) return
    this.mode = m
    this.el.dataset.mode = m
    // While it works somewhere else, the conversation fades so you can see the board.
    this.chat.dataset.dim = m === 'away' ? '1' : '0'
    if (m === 'away') {
      this.look = ''
      this.eyes.style.translate = ''
    }
  }

  // ------------------------------------------------------------ moving

  private kick() {
    if (!this.raf) {
      this.lastT = performance.now()
      this.raf = requestAnimationFrame((t) => this.step(t))
    }
  }

  private step(t: number) {
    this.raf = 0
    const dt = Math.max(1, Math.min(64, t - this.lastT))
    this.lastT = t
    const before = this.pos
    let moving = false
    if (this.flight) {
      const f = this.flight
      const k = Math.min(1, (t - f.t0) / f.ms)
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2
      this.pos = { x: f.from.x + (f.to.x - f.from.x) * e, y: f.from.y + (f.to.y - f.from.y) * e }
      moving = k < 1
      if (k >= 1) {
        this.flight = null
        f.done()
      }
    }
    this.place()
    this.stretch((this.pos.x - before.x) / dt, (this.pos.y - before.y) / dt)
    if (moving) {
      this.frames++
      this.raf = requestAnimationFrame((t2) => this.step(t2))
    }
  }

  /** Stretch a little along the way it is going (px per ms), like something soft moving fast. */
  private stretch(vx: number, vy: number) {
    const v = Math.hypot(vx, vy)
    if (v < 0.05) {
      if (this.squish.style.transform) this.squish.style.transform = ''
      return
    }
    const a = (Math.atan2(vy, vx) * 180) / Math.PI
    const s = Math.min(0.22, v * 0.09)
    this.squish.style.transform = `rotate(${a.toFixed(1)}deg) scale(${(1 + s).toFixed(3)}, ${(1 - s * 0.6).toFixed(3)}) rotate(${(-a).toFixed(1)}deg)`
  }

  private place() {
    this.el.style.transform = `translate3d(${this.pos.x}px, ${this.pos.y}px, 0)`
  }

  /** Glide to a spot in the window. Resolves when it is there. */
  flyTo(p: Vec, ms?: number): Promise<void> {
    if (this.hidden) return Promise.resolve()
    const to = { x: Math.max(8, Math.min(window.innerWidth - 8, p.x)), y: Math.max(8, Math.min(window.innerHeight - 8, p.y)) }
    const dist = Math.hypot(to.x - this.pos.x, to.y - this.pos.y)
    const dur = ms ?? Math.max(180, Math.min(680, 160 + dist * 0.45))
    this.flight?.done()
    return new Promise((resolve) => {
      this.flight = { from: { ...this.pos }, to, t0: performance.now(), ms: dur, done: resolve }
      this.kick()
    })
  }

  /** Jump straight to a spot (used while it drags along a path, one point per frame). */
  moveTo(p: Vec) {
    this.flight = null
    const before = this.pos
    this.pos = { ...p }
    this.place()
    this.stretch((p.x - before.x) / 16, (p.y - before.y) / 16)
    this.frames++
  }

  /** Window pixels for a point on the board (top-level coordinates). */
  toClient(world: Vec): Vec {
    const r = this.app.renderer.root.getBoundingClientRect()
    const s = this.app.camera.worldToScreen(world)
    return { x: s.x + r.left, y: s.y + r.top }
  }

  toWorld(client: Vec): Vec {
    const r = this.app.renderer.root.getBoundingClientRect()
    return this.app.camera.screenToWorld({ x: client.x - r.left, y: client.y - r.top })
  }

  /** Where to point at a box on the board: its top-left corner area, kept on screen. */
  pointFor(box: Box): Vec {
    const a = this.toClient({ x: box.x, y: box.y })
    const b = this.toClient({ x: box.x + box.w, y: box.y + box.h })
    const w = b.x - a.x
    const h = b.y - a.y
    // Big things: point a little way in from the corner. Small things: at the middle.
    const p = w < 120 && h < 120 ? { x: a.x + w / 2, y: a.y + h / 2 } : { x: a.x + Math.min(40, w / 4), y: a.y + Math.min(40, h / 4) }
    return { x: Math.max(16, Math.min(window.innerWidth - 16, p.x)), y: Math.max(16, Math.min(window.innerHeight - 16, p.y)) }
  }

  itemsBox(ids: string[]): Box | null {
    return boxUnion(ids.map((id) => this.app.board.get(id)).filter(Boolean).map((it) => itemBox(it!)))
  }

  /**
   * The agent is doing something: it leaves home as a cursor, flies there,
   * says what, and does it. It stays at the last place it worked while the
   * agent carries on, then goes home.
   */
  async act<T>(where: Vec | null, caption: string, fn: () => T | Promise<T>): Promise<T> {
    clearTimeout(this.workTimer)
    this.setMode('away')
    this.el.dataset.state = 'working'
    if (caption) this.say(caption, 'action', 2600)
    if (where) await this.flyTo(where)
    try {
      return await fn()
    } finally {
      this.workTimer = window.setTimeout(() => this.goHome(), this.state.status === 'thinking' ? 4000 : 1400)
    }
  }

  /** The agent changed the board directly (apply_ops): go and show where. */
  agentChanged(ids: string[], added: number) {
    if (this.hidden) return
    const live = ids.filter((id) => this.app.board.has(id))
    const box = this.itemsBox(live)
    if (!box) return
    const v = this.app.camera.viewportWorld()
    const onScreen = box.x < v.x + v.w && box.x + box.w > v.x && box.y < v.y + v.h && box.y + box.h > v.y
    const what = added ? `Added ${added === 1 ? 'an item' : added + ' items'}` : `Changed ${live.length === 1 ? 'an item' : live.length + ' items'}`
    void this.act(onScreen ? this.pointFor(box) : null, onScreen ? what : `${what} out of view`, () => {})
  }

  private async goHome() {
    if (this.mode !== 'away') return
    this.el.dataset.state = this.state.status === 'thinking' ? 'thinking' : 'idle'
    this.home = this.findHome()
    this.placeCall()
    // Using the board took the keyboard; give it back so you can keep talking
    // (unless the agent left you writing somewhere on purpose).
    if (!this.chat.hidden) {
      const a = document.activeElement
      if (!a || a === document.body || a === this.app.renderer.root) this.input.focus({ preventScroll: true })
    }
    await this.flyTo(this.home)
    // Called away again on the way back: stay a cursor.
    if (this.flight || this.el.dataset.state === 'working') return
    this.setMode('home')
    if (this.pointer) this.glance(this.pointer)
  }

  say(text: string, kind: 'action' | 'reply' | 'hint' = 'action', ms = 2600) {
    clearTimeout(this.sayTimer)
    this.sayEl.dataset.kind = kind
    if (kind === 'reply') this.sayEl.replaceChildren(formatReply(text.length > 220 ? text.slice(0, 217).trimEnd() + '…' : text))
    else this.sayEl.textContent = text
    this.sayEl.hidden = false
    // Keep the bubble on screen: to the left near the right edge, above near the bottom.
    const flipX = this.pos.x > window.innerWidth - 300
    const flipY = this.pos.y > window.innerHeight - 140
    this.sayEl.style.left = flipX ? 'auto' : ''
    this.sayEl.style.right = flipX ? '18px' : ''
    this.sayEl.style.top = flipY ? 'auto' : ''
    this.sayEl.style.bottom = flipY ? '22px' : ''
    if (ms > 0) this.sayTimer = window.setTimeout(() => (this.sayEl.hidden = true), ms)
  }

  // ------------------------------------------------------------ talking

  get chatOpen() {
    return !this.chat.hidden
  }

  toggleChat() {
    if (this.chatOpen) this.closeChat()
    else this.openChat()
  }

  openChat() {
    if (this.hidden) this.setHidden(false)
    this.sayEl.hidden = true
    this.chat.hidden = false
    this.el.dataset.open = '1'
    this.placeChat()
    this.render()
    this.input.focus({ preventScroll: true })
    this.seen = this.state.messages.length
  }

  closeChat() {
    if (this.chat.hidden) return
    this.chat.hidden = true
    this.el.dataset.open = '0'
    if (document.activeElement === this.input) this.app.renderer.root.focus({ preventScroll: true })
  }

  /** The conversation opens just above and to the left of home, like a speech bubble. */
  private placeChat() {
    if (this.chat.hidden) return
    const W = window.innerWidth
    const H = window.innerHeight
    const cw = Math.min(360, W - 20)
    const ch = Math.min(this.chat.offsetHeight || 260, H - 40)
    const h = this.home
    const x = Math.max(10, Math.min(W - cw - 10, h.x + BLOB / 2 - cw))
    const y = Math.max(10, h.y - BLOB / 2 - 12 - ch)
    this.chat.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
  }

  private autosize() {
    this.input.style.height = 'auto'
    this.input.style.height = Math.min(140, this.input.scrollHeight) + 'px'
  }

  /** What you are looking at and pointing at, sent with what you say. */
  context() {
    const app = this.app
    const near = this.boardPointer
    const world = near ? this.toWorld(near) : null
    const over = world ? app.renderer.hitTest(world, 6, { includeLocked: true }) : undefined
    return {
      pointer: world ? { x: Math.round(world.x), y: Math.round(world.y) } : null,
      over: over?.id ?? null,
      library: !!app.library?.isOpen,
      page: app.state.page.peek(),
      fullscreen: app.state.fullscreen.peek(),
      tool: app.state.tool.peek(),
    }
  }

  private submit() {
    const text = this.input.value.trim()
    if (!text || !this.send) return
    this.input.value = ''
    this.autosize()
    this.ask(text)
  }

  /**
   * Ask it something. From elsewhere in the app (the Cmd+K palette), pass
   * where the words were: they float down into the companion, and the
   * conversation opens in its corner with your question in it.
   */
  ask(text: string, from?: DOMRect) {
    text = text.trim()
    if (!text) return
    if (this.hidden) this.setHidden(false)
    if (!this.send) {
      // Not connected: keep the words in the box so nothing is lost.
      this.openChat()
      this.input.value = text
      this.autosize()
      return
    }
    this.send({ t: 'buddy-ask', text, ctx: this.context() })
    // Show it at once; the server's copy replaces it.
    this.state = { ...this.state, status: 'thinking', messages: [...this.state.messages, { id: 'local', who: 'person', text, at: Date.now() }] }
    this.el.dataset.state = this.mode === 'away' ? 'working' : 'thinking'
    if (from && !matchMedia('(prefers-reduced-motion: reduce)').matches) this.handOff(text, from)
    else this.openChat()
    this.render()
  }

  /** The words travel from where you typed them into the companion, which gulps them up, then the chat opens. */
  private handOff(text: string, from: DOMRect) {
    const pill = el('div', 'riff-buddy-handoff', text.length > 60 ? text.slice(0, 57).trimEnd() + '…' : text)
    pill.dataset.testid = 'buddy-handoff'
    pill.style.left = from.left + 'px'
    pill.style.top = from.top + 'px'
    this.container.append(pill)
    const r = pill.getBoundingClientRect()
    const dx = this.home.x - (r.left + r.width / 2)
    const dy = this.home.y - (r.top + r.height / 2)
    const anim = pill.animate(
      [
        { transform: 'translate(0, 0) scale(1)', opacity: 1 },
        { transform: `translate(${dx * 0.55}px, ${dy * 0.4}px) scale(0.75)`, opacity: 1, offset: 0.55 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.12)`, opacity: 0.2 },
      ],
      { duration: 460, easing: 'cubic-bezier(.4,0,.6,1)' },
    )
    const done = () => {
      pill.remove()
      // A little gulp, then the conversation.
      this.el.dataset.gulp = '1'
      setTimeout(() => (this.el.dataset.gulp = '0'), 320)
      this.openChat()
    }
    anim.onfinish = done
    anim.oncancel = done
  }

  stop() {
    this.send?.({ t: 'buddy-stop' })
  }

  /** The conversation, as the server has it. */
  update(s: BuddyState) {
    const before = this.state
    this.state = s
    const lastAgent = [...s.messages].reverse().find((m) => m.who === 'agent' || m.who === 'error')
    const isNew = lastAgent && !before.messages.some((m) => m.id === lastAgent.id)
    if (this.mode !== 'away') this.el.dataset.state = s.status === 'thinking' ? 'thinking' : 'idle'
    // An answer while the conversation is put away: show it next to the cursor.
    if (isNew && before.messages.length && this.chat.hidden && lastAgent.who === 'agent') this.say(lastAgent.text, 'reply', 9000)
    if (s.status !== 'thinking' && this.mode === 'away') {
      clearTimeout(this.workTimer)
      this.workTimer = window.setTimeout(() => this.goHome(), 700)
    }
    this.render()
  }

  setConnected(on: boolean) {
    this.offEl.hidden = on
    this.offEl.textContent = on ? '' : "Riff's server isn't connected, so your companion can't hear you. Start Riff with npm run dev (or npm start) and reload."
    this.sendBtn.disabled = !on
  }

  private async chooseAgent(id: string) {
    const was = this.state.agents?.current
    try {
      const r = await fetch('/riff/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: id }) })
      const body = await r.json()
      if (!r.ok) throw new Error(body.error ?? 'Could not switch agents')
      // The server tells every tab (this one too) who answers now.
    } catch (e) {
      if (was) this.pickEl.value = was
      this.say((e as Error).message, 'hint', 5000)
    }
  }

  private renderWho() {
    const s = this.state
    const note = s.tools === false ? ' (can talk, not use the app)' : ''
    const c = s.agents
    if (c && c.agents.length) {
      // Rebuild the options only when the list changes, so an open menu isn't pulled away.
      const key = JSON.stringify(c.agents)
      if (this.pickEl.dataset.key !== key) {
        this.pickEl.dataset.key = key
        this.pickEl.replaceChildren(
          ...c.agents.map((a) => {
            const o = el('option', '', a.available ? a.name : `${a.name} (not installed)`)
            o.value = a.id
            o.disabled = !a.available
            return o
          }),
        )
      }
      this.pickEl.value = c.current
      this.pickEl.hidden = false
      this.whoEl.replaceChildren('· ', this.pickEl, note)
      this.whoEl.title = s.agent ? `Answered by ${s.agent}${note}` : ''
    } else {
      this.pickEl.hidden = true
      this.whoEl.replaceChildren(s.agent ? `· ${s.agent}${note}` : '')
    }
  }

  private render() {
    const s = this.state
    this.renderWho()
    if (this.chat.hidden) return
    const atBottom = this.logEl.scrollHeight - this.logEl.scrollTop - this.logEl.clientHeight < 40
    const parts: HTMLElement[] = []
    if (!s.messages.length)
      parts.push(el('div', 'riff-buddy-empty', "Hi! Ask me about what you're looking at (point at it first), or tell me what to do: I can use everything in Riff that you can, and you'll see me do it."))
    for (const m of s.messages.slice(-80)) {
      const d = el('div', 'riff-buddy-msg')
      d.dataset.who = m.who
      if (m.who === 'agent') d.append(formatReply(m.text))
      else d.textContent = m.text
      parts.push(d)
    }
    if (s.status === 'thinking' || s.status === 'waiting') {
      const t = el('div', 'riff-buddy-thinking')
      t.dataset.testid = 'buddy-thinking'
      const dots = el('span', 'dots')
      dots.append(el('i'), el('i'), el('i'))
      const stop = el('button', '', 'Stop')
      stop.addEventListener('click', () => this.stop())
      t.append(dots, el('span', '', s.status === 'waiting' ? 'Waiting for an agent with the Riff tools…' : 'Thinking…'), stop)
      parts.push(t)
    }
    this.logEl.replaceChildren(...parts)
    if (atBottom || this.seen !== s.messages.length) this.logEl.scrollTop = this.logEl.scrollHeight
    this.seen = s.messages.length
    this.placeChat()
  }
}
