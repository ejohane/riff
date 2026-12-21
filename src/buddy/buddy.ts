import './buddy.css'
import type { App } from '../app'
import { itemBox } from '../core/board'
import { boxUnion, type Box, type Vec } from '../core/geom'
import { formatReply } from '../comments/format'
import { ModelPicker, type AgentEntry } from '../ui/modelPicker'

/**
 * Your agent in the app. Between jobs it rests as a small button in the
 * bottom-right corner, just above the map, marked with the coral line from
 * Riff's logo. Click it (or press Cmd+J, or ask from the Cmd+K palette) and
 * talk to it. Your words go to your agent (Claude Code, Copilot, pi or any
 * other) through Riff's local server, together with what you are looking at.
 *
 * The agent can use the whole app the way you do. Whatever it does, you see:
 * its coral cursor comes out of the button, goes to the spot, says what it is
 * doing, does it, and goes back. It never acts unless you asked.
 *
 * It costs nothing while it rests, and only runs frames while its cursor moves.
 * (Code names say "buddy"; the app says "agent".)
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
  agents?: { current: string; agents: AgentEntry[] }
}

/** The button's size, in px. */
const DOCK = 40
/** Pause this long over the board and that is "what you are pointing at". */
const DWELL_MS = 220
const HIDDEN_KEY = 'riff:buddy-hidden'
/** Things it never sits on. The map it sits on top of; bars along the bottom it sits above. */
const OBSTACLES = '.riff-toolbar, .riff-style, .riff-docbar, .riff-pagebar'
/** Bars the open conversation never covers, top and bottom, plus the map and its own button. */
const CHAT_AVOIDS = `${OBSTACLES}, .riff-topbar, .riff-boardchip, .riff-crumbs, .riff-live, .riff-minimap, .riff-buddy-dock`
/** Space kept between the conversation and a bar. */
const GAP = 8
/** Less free height than this above the button and the conversation tries beside the map. */
const ROOMY = 300
/** Shorter than this and the conversation is hardly usable; it never goes below it. */
const MIN_CHAT = 160

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

/** The agent's pointer: a plain cursor in the agent's coral. */
const CURSOR_SVG = `<svg class="riff-buddy-cursor" width="22" height="24" viewBox="0 0 22 24"><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="#ff6a3d" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>`
/** The dock's mark: the coral scribble from Riff's logo, the agent's line on the board. */
export const MARK_SVG = `<svg width="22" height="22" viewBox="20 26 60 34"><path d="M26 52C32 36 40 34 44 46C48 58 56 58 62 40C64 34 70 30 74 34" fill="none" stroke="#ff6a3d" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" pathLength="100"/></svg>`
const SEND_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>`

/** home: sitting in its corner. away: out on the board, doing something, as a cursor. */
type Mode = 'home' | 'away'

export class Buddy {
  readonly el: HTMLDivElement
  /** Where it rests between jobs: a small button in the corner. */
  readonly dock: HTMLButtonElement
  private sayEl: HTMLDivElement
  readonly chat: HTMLDivElement
  private logEl: HTMLDivElement
  private input: HTMLTextAreaElement
  private sendBtn: HTMLButtonElement
  private whoEl: HTMLSpanElement
  private pickEl: HTMLSelectElement
  private modelPick!: ModelPicker
  private callBtn: HTMLButtonElement
  private offEl: HTMLDivElement

  /** Where it is, in window pixels: the middle of the button at rest, the tip of its cursor when away. */
  pos: Vec
  /** Where it lives: above the map, bottom right. */
  home: Vec
  /** Your pointer, in window pixels (null until it moves). */
  pointer: Vec | null = null
  /** Where you last paused on the board (or clicked it): what "this" means when you ask. */
  boardPointer: Vec | null = null
  mode: Mode = 'home'
  private raf = 0
  private flight: { from: Vec; to: Vec; t0: number; ms: number; done: () => void } | null = null
  private workTimer = 0
  private sayTimer = 0
  private dwellTimer = 0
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
    this.el.innerHTML = CURSOR_SVG
    this.dock = el('button', 'riff-buddy-dock')
    this.dock.dataset.testid = 'buddy-hit'
    this.dock.innerHTML = MARK_SVG
    this.dock.title = 'Ask your agent (Cmd+J)'
    this.dock.setAttribute('aria-label', 'Ask your agent')
    this.dock.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.dock.addEventListener('click', (e) => {
      e.stopPropagation()
      this.toggleChat()
    })
    this.sayEl = el('div', 'riff-buddy-say')
    this.sayEl.hidden = true
    this.sayEl.dataset.testid = 'buddy-say'
    this.sayEl.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.sayEl.addEventListener('click', () => this.sayEl.dataset.kind === 'reply' && this.openChat())
    this.el.append(this.sayEl)

    // The conversation.
    this.chat = el('div', 'riff-buddy-chat')
    this.chat.hidden = true
    this.chat.dataset.testid = 'buddy-chat'
    const head = el('div', 'riff-buddy-head')
    const dot = el('span', 'riff-buddy-dot')
    const title = el('b', '', 'Agent')
    this.whoEl = el('span', 'who')
    // Which agent answers: the same choice as comments, kept in ~/.riff/agent.json.
    this.pickEl = el('select', 'riff-buddy-agent')
    this.pickEl.dataset.testid = 'buddy-agent'
    this.pickEl.title = 'Which agent answers'
    this.pickEl.hidden = true
    this.pickEl.addEventListener('change', () => void this.chooseAgent(this.pickEl.value))
    this.whoEl.append(this.pickEl)
    // And which model it uses (same file).
    this.modelPick = new ModelPicker(
      'buddy-model',
      () => {
        /* the server tells every tab (this one too) */
      },
      (m) => this.say(m, 'hint', 5000),
    )
    const fresh = el('button', '', 'New chat')
    fresh.title = 'Start a new conversation'
    fresh.addEventListener('click', () => this.send?.({ t: 'buddy-new' }))
    const hide = el('button', '', 'Hide')
    hide.title = 'Hide the agent button (Cmd+J brings it back)'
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
    this.callBtn.title = 'Show the agent button (Cmd+J)'
    this.callBtn.dataset.testid = 'buddy-call'
    this.callBtn.hidden = true
    this.callBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.callBtn.addEventListener('click', () => this.setHidden(false))

    container.append(this.dock, this.el, this.chat, this.callBtn)
    this.place()
    this.placeCall()
    this.render()

    // It remembers where on the board you last paused, so "this" means something.
    window.addEventListener('pointermove', (e) => e.isTrusted && this.onPointer(e, false), { capture: true, passive: true })
    window.addEventListener('pointerdown', (e) => {
      if (!e.isTrusted) return
      this.onPointer(e, true)
      // Clicking elsewhere puts the conversation away; it carries on in the background.
      if (!this.chat.hidden && !this.chat.contains(e.target as Node) && !this.el.contains(e.target as Node) && !this.dock.contains(e.target as Node)) this.closeChat()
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
    this.dock.hidden = on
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
    const r = DOCK / 2 + 6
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
    this.dock.style.transform = `translate(${this.home.x - DOCK / 2}px, ${this.home.y - DOCK / 2}px)`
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
  }

  private setState(st: string) {
    this.el.dataset.state = st
    this.dock.dataset.state = st
  }

  private setMode(m: Mode) {
    if (this.mode === m) return
    this.mode = m
    this.el.dataset.mode = m
    // While it works somewhere else, the conversation fades so you can see the board.
    this.chat.dataset.dim = m === 'away' ? '1' : '0'
  }

  // ------------------------------------------------------------ moving

  private kick() {
    if (!this.raf) {
      this.raf = requestAnimationFrame((t) => this.step(t))
    }
  }

  private step(t: number) {
    this.raf = 0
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
    if (moving) {
      this.frames++
      this.raf = requestAnimationFrame((t2) => this.step(t2))
    }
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
    this.pos = { ...p }
    this.place()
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
    this.setState('working')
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
    this.setState(this.state.status === 'thinking' ? 'thinking' : 'idle')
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
  }

  say(text: string, kind: 'action' | 'reply' | 'hint' = 'action', ms = 2600) {
    clearTimeout(this.sayTimer)
    this.sayEl.dataset.kind = kind
    if (kind === 'reply') this.sayEl.replaceChildren(formatReply(text.length > 220 ? text.slice(0, 217).trimEnd() + '…' : text))
    else this.sayEl.textContent = text
    this.sayEl.hidden = false
    // Keep the bubble on screen: to the left near the right edge, above near the bottom.
    // At rest it speaks from above the button.
    const home = this.mode === 'home'
    const flipX = home || this.pos.x > window.innerWidth - 300
    const flipY = home || this.pos.y > window.innerHeight - 140
    this.sayEl.style.left = flipX ? 'auto' : ''
    this.sayEl.style.right = flipX ? (home ? `${-DOCK / 2}px` : '18px') : ''
    this.sayEl.style.top = flipY ? 'auto' : ''
    this.sayEl.style.bottom = flipY ? (home ? `${DOCK / 2 + 8}px` : '22px') : ''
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
    this.dock.dataset.open = '1'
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
    this.dock.dataset.open = '0'
    if (document.activeElement === this.input) this.app.renderer.root.focus({ preventScroll: true })
  }

  /**
   * The conversation opens just above and to the left of home, like a speech
   * bubble. It never covers Riff's bars: it fits in the free space between them
   * and gets shorter (its messages scroll) when space is tight. When a tall map
   * or a short window leaves too little room above home, it opens to the left
   * of the map instead.
   */
  private placeChat() {
    if (this.chat.hidden) return
    const W = window.innerWidth
    const H = window.innerHeight
    const cw = Math.min(360, W - 20)
    const h = this.home
    const bars: DOMRect[] = []
    for (const e of this.container.querySelectorAll(CHAT_AVOIDS)) {
      if (e === this.chat) continue
      const b = e.getBoundingClientRect()
      if (b.width > 0 && b.height > 0) bars.push(b)
    }
    /** The free stretch of a column that ends at or above `bottom`. */
    const space = (x: number, bottom: number) => {
      const across = bars.filter((b) => b.left < x + cw && b.right > x)
      let bot = Math.min(bottom, H - 10)
      for (let i = 0; i < 6; i++) {
        const cut = across.find((b) => b.top - GAP < bot && b.bottom + GAP > bot)
        if (!cut) break
        bot = cut.top - GAP
      }
      let top = 10
      for (const b of across) if (b.bottom <= bot) top = Math.max(top, b.bottom + GAP)
      return { x, top, bottom: bot, room: bot - top }
    }
    const above = space(Math.max(10, Math.min(W - cw - 10, h.x + DOCK / 2 - cw)), h.y - DOCK / 2 - 12)
    let pick = above
    if (above.room < ROOMY) {
      const map = this.container.querySelector('.riff-minimap')?.getBoundingClientRect()
      const right = Math.min(h.x - DOCK / 2, map && map.width ? map.left : Infinity) - 12
      if (right - cw >= 10) {
        const beside = space(right - cw, H - 10)
        if (beside.room > above.room) pick = beside
      }
    }
    const room = Math.max(MIN_CHAT, pick.room)
    this.chat.style.maxHeight = Math.min(520, room) + 'px'
    const ch = Math.min(this.chat.offsetHeight || 260, room)
    const y = Math.max(10, pick.bottom - ch)
    this.chat.style.transform = `translate(${Math.round(pick.x)}px, ${Math.round(y)}px)`
  }

  /**
   * The box you type in grows with what you write (up to 140px, then it
   * scrolls). The chat grows upward from where it sits, so its bottom, the box
   * and the send button stay on screen; the messages above give up room first.
   */
  private autosize() {
    const log = this.logEl
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40
    const before = this.input.offsetHeight
    this.input.style.height = 'auto'
    this.input.style.height = Math.min(140, this.input.scrollHeight) + 'px'
    if (this.input.offsetHeight === before) return
    this.placeChat()
    if (atBottom) log.scrollTop = log.scrollHeight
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
    this.setState(this.mode === 'away' ? 'working' : 'thinking')
    if (from && !matchMedia('(prefers-reduced-motion: reduce)').matches) this.handOff(text, from)
    else this.openChat()
    this.render()
  }

  /** The words travel from where you typed them into the button in the corner, then the chat opens there. */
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
      this.dock.dataset.took = '1'
      setTimeout(() => (this.dock.dataset.took = '0'), 260)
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
    if (this.mode !== 'away') this.setState(s.status === 'thinking' ? 'thinking' : 'idle')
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
    this.offEl.textContent = on ? '' : "Riff's server isn't connected, so your agent can't hear you. Start Riff with npm run dev (or npm start) and reload."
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
      this.modelPick.update(c.agents.find((a) => a.id === c.current))
      this.whoEl.replaceChildren('· ', this.pickEl, this.modelPick.el, el('span', 'riff-buddy-note', note))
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
      parts.push(el('div', 'riff-buddy-empty', "Ask about what you're looking at (point at it first), or say what to do. The agent can use everything in Riff that you can, and you'll see its cursor do it."))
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
