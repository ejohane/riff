import './buddy.css'
import type { App } from '../app'
import { itemBox } from '../core/board'
import { boxUnion, type Box, type Vec } from '../core/geom'
import { formatReply } from '../comments/format'

/**
 * Your companion: a glowing cursor that follows you everywhere in Riff, on
 * the board, inside nested boards and documents, in the library. Click it (or
 * press Cmd+J) and talk to it. Your words go to your agent (Claude Code,
 * Copilot, pi or any other, whichever answers comments) through Riff's local
 * server, together with what you are looking at.
 *
 * The agent can use the whole app the way you do. Whatever it does happens
 * under this cursor: it flies to the spot, says what it is doing, does it, and
 * comes back to you. It never acts unless you asked.
 *
 * Moving it is cheap on purpose: one transform per frame while it moves, and
 * nothing at all once it has caught up. The glow breathes on the compositor.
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

/** Where it rests relative to your pointer: just below and to the right, like a friend at your shoulder. */
const REST = { x: 20, y: 22 }
/** How quickly it catches up (time constant, ms). */
const LAG_MS = 85
/** Within this distance of it, it waits for you to click. */
const NEAR_PX = 22
const HIDDEN_KEY = 'riff:buddy-hidden'

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const CURSOR_SVG = `<svg width="22" height="24" viewBox="0 0 22 24"><defs><linearGradient id="riffBuddyFill" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff8a5c"/><stop offset="1" stop-color="#ec4f22"/></linearGradient></defs><path d="M2 2 L2 19.5 L7 15 L10.4 22 L13.6 20.5 L10.3 13.7 L17 13.4 Z" fill="url(#riffBuddyFill)" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>`
const SEND_SVG = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>`

/** Is a control (button, menu, card, field, panel) under this point? The companion never covers one. */
const CONTROLS = 'button, a, input, textarea, select, [role=option], [role=menuitem], [contenteditable=true], .riff-menu, .riff-lib-menu, .riff-lib-card, .riff-toolbar, .riff-topbar, .riff-style, .riff-docbar, .riff-cpanel, .riff-buddy-chat, .riff-expand, .riff-crumbs'
const overControl = (p: Vec) => document.elementsFromPoint(p.x, p.y).some((e) => !e.closest('.riff-buddy') && !!e.closest(CONTROLS))

type Mode = 'follow' | 'near' | 'parked' | 'flying' | 'working'

export class Buddy {
  readonly el: HTMLDivElement
  private body: HTMLDivElement
  private sayEl: HTMLDivElement
  readonly chat: HTMLDivElement
  private logEl: HTMLDivElement
  private input: HTMLTextAreaElement
  private sendBtn: HTMLButtonElement
  private whoEl: HTMLSpanElement
  private pickEl: HTMLSelectElement
  private callBtn: HTMLButtonElement
  private offEl: HTMLDivElement

  /** Where it is and where it is heading, in window pixels. */
  pos: Vec
  private target: Vec
  /** Your pointer, in window pixels (null until it moves). */
  pointer: Vec | null = null
  private lastPointer: { x: number; y: number; t: number } | null = null
  mode: Mode = 'follow'
  private raf = 0
  private lastT = 0
  private flight: { from: Vec; to: Vec; t0: number; ms: number; done: () => void } | null = null
  private workTimer = 0
  private sayTimer = 0
  state: BuddyState = { messages: [], status: 'idle' }
  /** How to reach Riff's server; null when this page isn't connected to one. */
  send: ((msg: Record<string, unknown>) => void) | null = null
  private seen = 0
  /** Where the conversation opened: it stays there while the cursor flies off to work. */
  private chatAt: Vec | null = null
  /** Frames it moved, for the speed test. */
  frames = 0

  constructor(
    private app: App,
    container: HTMLElement,
  ) {
    const w = window.innerWidth
    const h = window.innerHeight
    this.pos = { x: Math.max(40, w - 120), y: Math.max(40, h - 170) }
    this.target = { ...this.pos }

    this.el = el('div', 'riff-buddy')
    this.el.dataset.testid = 'buddy'
    const glow = el('div', 'riff-buddy-glow')
    this.body = el('div', 'riff-buddy-body')
    this.body.innerHTML = CURSOR_SVG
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
    this.el.append(glow, this.body, hit, this.sayEl)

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

    // It follows your pointer anywhere in the window, over the library and menus too.
    window.addEventListener('pointermove', (e) => e.isTrusted && this.onPointer(e), { capture: true, passive: true })
    window.addEventListener('pointerdown', (e) => {
      if (!e.isTrusted) return
      // Touch has no hovering: a tap on it talks to it.
      if (e.pointerType !== 'mouse' && !this.hidden && Math.hypot(e.clientX - this.pos.x, e.clientY - this.pos.y) < 24 && this.chat.hidden) {
        e.preventDefault()
        e.stopPropagation()
        this.openChat()
        return
      }
      this.onPointer(e)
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
    window.addEventListener('resize', () => this.placeChat())
    if (localStorage.getItem(HIDDEN_KEY) === '1') this.setHidden(true)
  }

  // ------------------------------------------------------------ moving

  private get hidden() {
    return this.el.hidden
  }

  setHidden(on: boolean) {
    this.el.hidden = on
    this.callBtn.hidden = !on
    if (on) this.closeChat()
    try {
      localStorage.setItem(HIDDEN_KEY, on ? '1' : '0')
    } catch {
      /* private mode */
    }
  }

  private onPointer(e: PointerEvent) {
    const p = { x: e.clientX, y: e.clientY, t: e.timeStamp }
    const prev = this.lastPointer
    this.lastPointer = p
    this.pointer = { x: p.x, y: p.y }
    if (this.mode === 'parked' || this.mode === 'flying' || this.mode === 'working') return
    const d = Math.hypot(this.pos.x - p.x, this.pos.y - p.y)
    // Coming towards it at a reaching pace (not sweeping past): it waits, so you can click it.
    let reaching = false
    if (prev && d < 90) {
      const mx = p.x - prev.x
      const my = p.y - prev.y
      const m = Math.hypot(mx, my)
      const speed = m / Math.max(1, p.t - prev.t)
      if (m > 0.5 && speed < 0.9) reaching = (mx * (this.pos.x - p.x) + my * (this.pos.y - p.y)) / (m * d) > 0.6
    }
    // Never in the way of a button, a menu or a card: there it just keeps following.
    // (Checked only when it would wait, so plain following never asks the page for layout.)
    if ((d < NEAR_PX || (this.mode === 'near' && d < 46) || reaching) && !overControl(this.pos)) {
      this.setMode('near')
      // Resting on it for a moment makes it clickable; passing over it never catches a click.
      if (d < NEAR_PX && !this.clickTimer && this.el.dataset.clickable !== '1') this.clickTimer = window.setTimeout(() => this.makeClickable(), 110)
      return
    }
    this.setMode('follow')
    this.target = { x: p.x + REST.x, y: p.y + REST.y }
    this.kick()
  }

  private clickTimer = 0

  private makeClickable() {
    this.clickTimer = 0
    const p = this.pointer
    if (this.mode === 'near' && p && Math.hypot(this.pos.x - p.x, this.pos.y - p.y) < NEAR_PX + 6) this.el.dataset.clickable = '1'
  }

  private setMode(m: Mode) {
    if (this.mode === m) return
    this.mode = m
    if (m !== 'near') {
      clearTimeout(this.clickTimer)
      this.clickTimer = 0
      this.el.dataset.clickable = '0'
    }
    // While it works somewhere else, the conversation fades so you can see the board.
    this.chat.dataset.dim = m === 'working' ? '1' : '0'
    this.el.dataset.near = m === 'near' ? '1' : '0'
  }

  private kick() {
    if (!this.raf) {
      this.lastT = performance.now()
      this.raf = requestAnimationFrame((t) => this.step(t))
    }
  }

  private step(t: number) {
    this.raf = 0
    const dt = Math.min(64, t - this.lastT)
    this.lastT = t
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
    } else if (this.mode === 'follow') {
      const a = 1 - Math.exp(-dt / LAG_MS)
      const dx = this.target.x - this.pos.x
      const dy = this.target.y - this.pos.y
      if (Math.hypot(dx, dy) < 0.3) this.pos = { ...this.target }
      else {
        this.pos = { x: this.pos.x + dx * a, y: this.pos.y + dy * a }
        moving = true
      }
    }
    this.place()
    this.el.dataset.moving = moving ? '1' : '0'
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
    const dur = ms ?? Math.max(160, Math.min(620, 140 + dist * 0.45))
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
   * The agent is doing something: fly there, say what, then do it. It stays
   * at the last place it worked until the agent is done, then comes back.
   */
  async act<T>(where: Vec | null, caption: string, fn: () => T | Promise<T>): Promise<T> {
    clearTimeout(this.workTimer)
    this.setMode('working')
    this.el.dataset.state = 'working'
    if (caption) this.say(caption, 'action', 2600)
    if (where) await this.flyTo(where)
    try {
      return await fn()
    } finally {
      this.workTimer = window.setTimeout(() => this.doneWorking(), this.state.status === 'thinking' ? 4000 : 1400)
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

  private doneWorking() {
    if (this.mode !== 'working') return
    this.el.dataset.state = this.state.status === 'thinking' ? 'thinking' : 'idle'
    if (!this.chat.hidden) {
      this.setMode('parked')
      void this.flyTo(this.chatAnchor())
      // Using the board took the keyboard; give it back so you can keep talking
      // (unless the agent left you writing somewhere on purpose).
      const a = document.activeElement
      if (!a || a === document.body || a === this.app.renderer.root) this.input.focus({ preventScroll: true })
      return
    }
    this.setMode('follow')
    if (this.pointer) this.target = { x: this.pointer.x + REST.x, y: this.pointer.y + REST.y }
    this.kick()
  }

  say(text: string, kind: 'action' | 'reply' | 'hint' = 'action', ms = 2600) {
    clearTimeout(this.sayTimer)
    this.sayEl.dataset.kind = kind
    if (kind === 'reply') this.sayEl.replaceChildren(formatReply(text.length > 220 ? text.slice(0, 217).trimEnd() + '…' : text))
    else this.sayEl.textContent = text
    this.sayEl.hidden = false
    // Keep the bubble on screen.
    const flipX = this.pos.x > window.innerWidth - 300
    this.sayEl.style.left = flipX ? 'auto' : ''
    this.sayEl.style.right = flipX ? '14px' : ''
    this.sayEl.style.top = this.pos.y > window.innerHeight - 120 ? '-56px' : ''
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
    this.chatAt = { ...this.pos }
    this.setMode('parked')
    this.placeChat()
    this.render()
    this.input.focus({ preventScroll: true })
    this.seen = this.state.messages.length
  }

  closeChat() {
    if (this.chat.hidden) return
    this.chat.hidden = true
    if (this.mode === 'parked') this.setMode('follow')
    if (document.activeElement === this.input) this.app.renderer.root.focus({ preventScroll: true })
  }

  /** Where it sits while you talk: just above the conversation's top-left corner. */
  private chatAnchor(): Vec {
    const r = this.chat.getBoundingClientRect()
    return { x: r.left - 6, y: r.top - 8 }
  }

  private placeChat() {
    if (this.chat.hidden) return
    const W = window.innerWidth
    const H = window.innerHeight
    const cw = Math.min(360, W - 20)
    const ch = Math.min(this.chat.offsetHeight || 260, H - 40)
    const at = this.chatAt ?? this.pos
    let x = at.x + 14
    let y = at.y + 16
    if (x + cw > W - 10) x = Math.max(10, at.x - cw - 10)
    if (y + ch > H - 10) y = Math.max(10, H - ch - 10)
    this.chat.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
  }

  private autosize() {
    this.input.style.height = 'auto'
    this.input.style.height = Math.min(140, this.input.scrollHeight) + 'px'
  }

  /** What you are looking at and pointing at, sent with what you say. */
  context() {
    const app = this.app
    const near = this.pointer && this.mode !== 'working' ? this.pointer : null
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
    this.send({ t: 'buddy-ask', text, ctx: this.context() })
    this.input.value = ''
    this.autosize()
    // Show it at once; the server's copy replaces it.
    this.state = { ...this.state, status: 'thinking', messages: [...this.state.messages, { id: 'local', who: 'person', text, at: Date.now() }] }
    this.render()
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
    if (this.mode !== 'working') this.el.dataset.state = s.status === 'thinking' ? 'thinking' : 'idle'
    // An answer while the conversation is put away: show it next to the cursor.
    if (isNew && before.messages.length && this.chat.hidden && lastAgent.who === 'agent') this.say(lastAgent.text, 'reply', 9000)
    if (s.status !== 'thinking' && this.mode === 'working') {
      clearTimeout(this.workTimer)
      this.workTimer = window.setTimeout(() => this.doneWorking(), 700)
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
      parts.push(el('div', 'riff-buddy-empty', "Hi! I go where you go. Ask me about what you're looking at, or tell me what to do: I can use everything in Riff that you can."))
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
