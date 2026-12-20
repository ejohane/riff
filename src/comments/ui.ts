import { effect } from '@preact/signals-core'
import './comments.css'
import type { App } from '../app'
import { itemBox } from '../core/board'
import type { Box, Vec } from '../core/geom'
import { itemTitle } from '../nav/search'
import { CommentStore, type CommentAnchor, type CommentThread } from './model'
import { formatReply } from './format'

const ICON = {
  bubble: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 016.5 3h11A2.5 2.5 0 0120 5.5v8a2.5 2.5 0 01-2.5 2.5H10l-4.5 4v-4h0A1.5 1.5 0 014 14.5z"/><path d="M8.5 8.5h7M8.5 11.5h4.5"/></svg>`,
  send: `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>`,
  check: `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
  trash: `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg>`,
  close: `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`,
}
export const COMMENT_ICON = ICON.bubble

interface Draft {
  anchor: CommentAnchor
  x: number
  y: number
  itemId?: string
  area: Box
  parentId: string | null
}

interface AgentChoice {
  current: string
  agents: { id: string; name: string; available: boolean }[]
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}

const ago = (at: number) => {
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  return new Date(at).toLocaleDateString()
}

/**
 * Comments on the board: the pins, the thread you have open, and the list of
 * every comment. Pins sit in screen space above everything, so they stay the
 * same size at any zoom and can be clicked over live websites and documents.
 */
export class CommentLayer {
  readonly store: CommentStore
  readonly el: HTMLDivElement
  private pins = new Map<string, HTMLButtonElement>()
  private areaEl: HTMLDivElement
  readonly panel: HTMLDivElement
  private listBtn: HTMLButtonElement
  private listEl: HTMLDivElement
  /** The thread that is open, or 'draft' while writing a new comment. */
  openId: string | null = null
  private draft: Draft | null = null
  private raf = 0
  private tick = 0
  private agentChoice: AgentChoice | null = null
  /** Text typed into each thread's reply box, kept while it re-renders. */
  private typed = new Map<string, string>()

  constructor(private app: App, container: HTMLElement) {
    this.store = new CommentStore(app.board)
    this.el = el('div', 'riff-comments')
    this.areaEl = el('div', 'riff-carea')
    this.areaEl.hidden = true
    this.panel = el('div', 'riff-cpanel')
    this.panel.hidden = true
    this.panel.dataset.testid = 'comment-panel'
    for (const ev of ['pointerdown', 'wheel', 'dblclick', 'contextmenu'] as const) this.panel.addEventListener(ev, (e) => e.stopPropagation(), { passive: ev !== 'contextmenu' } as any)
    this.panel.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Escape') {
        e.preventDefault()
        this.close()
      }
    })
    this.el.append(this.areaEl)
    app.renderer.root.append(this.el)
    container.append(this.panel)

    // The list of all comments, from the top bar.
    this.listBtn = el('button', 'riff-btn riff-clist-btn')
    this.listBtn.dataset.testid = 'comments-list'
    this.listBtn.title = 'Comments (C to add one)'
    this.listBtn.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.listBtn.addEventListener('click', () => this.toggleList())
    this.listEl = el('div', 'riff-clist')
    this.listEl.hidden = true
    this.listEl.addEventListener('pointerdown', (e) => e.stopPropagation())
    container.querySelector('.riff-topbar')?.prepend(this.listBtn)
    container.append(this.listEl)

    this.store.onChange((ids) => {
      for (const id of ids) this.renderPin(id)
      if (this.openId && ids.has(this.openId)) this.renderPanel()
      if (this.openId && this.openId !== 'draft' && !this.store.get(this.openId)) this.close()
      this.renderListButton()
      if (!this.listEl.hidden) this.renderList()
      this.schedule()
    })
    app.board.onChange(() => this.schedule())
    effect(() => {
      void app.camera.state.value
      void app.camera.viewport.value
      void app.state.focus.value
      void app.state.fullscreen.value
      this.schedule()
    })
    // Leaving the comment tool lets go of an unsent draft.
    effect(() => {
      if (app.state.tool.value !== 'comment' && this.openId === 'draft' && !this.draftText()) this.close()
    })
    for (const t of this.store.all()) this.renderPin(t.id)
    this.renderListButton()
    // The "is looking at this" timer.
    this.tick = window.setInterval(() => {
      const t = this.openId && this.openId !== 'draft' ? this.store.get(this.openId) : null
      if (t && (t.status === 'thinking' || t.status === 'waiting')) this.renderStatus(t)
    }, 1000)
    if (app.live) void this.loadAgents()
  }

  // ------------------------------------------------------------ agents

  private async loadAgents() {
    try {
      const r = await fetch('/riff/agents', { cache: 'no-store' })
      if (r.ok) this.agentChoice = await r.json()
    } catch {
      /* an older Riff server: no picker */
    }
    if (this.openId) this.renderPanel()
  }

  private async chooseAgent(id: string) {
    const r = await fetch('/riff/agents', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agent: id }) })
    const body = await r.json()
    if (r.ok) this.agentChoice = body
    else this.app.nav.toast(body.error ?? 'Could not switch agents')
    this.renderPanel()
    // Threads that were waiting for an attached agent can now be answered by this one.
    if (r.ok && id !== 'none') for (const t of this.store.all()) if (t.status === 'waiting') this.store.ask(t.id)
  }

  private agentName() {
    const c = this.agentChoice
    return c?.agents.find((a) => a.id === c.current)?.name ?? 'the agent'
  }

  // ------------------------------------------------------------ where things are

  /** Whether a thread's pin belongs on screen now (inside nested boards, only once you can see them). */
  private visible(t: CommentThread) {
    if (t.resolved && this.openId !== t.id) return false
    const { board, state, camera } = this.app
    const f = state.focus.peek()
    if (state.fullscreen.peek() && f) {
      const inside = t.parentId === f || t.itemId === f || (!!t.parentId && board.ancestors(t.parentId).some((a) => a.id === f))
      if (!inside) return false
    }
    const p = t.parentId ? board.get(t.parentId) : undefined
    if (p && p.w * camera.z < 140) return false
    return true
  }

  private screen(p: Vec) {
    return this.app.camera.worldToScreen(p)
  }

  schedule() {
    if (this.raf) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.layout()
    })
  }

  private layout() {
    const { w, h } = this.app.camera.viewport.peek()
    for (const [id, pin] of this.pins) {
      const t = this.store.get(id)
      if (!t) continue
      const s = this.screen(this.store.pin(t))
      const on = this.visible(t) && s.x > -40 && s.y > -40 && s.x < w + 40 && s.y < h + 40
      pin.hidden = !on
      if (on) pin.style.translate = `${Math.round(s.x)}px ${Math.round(s.y)}px`
    }
    // The open comment: its area, and the panel beside its pin.
    const t = this.openId && this.openId !== 'draft' ? this.store.get(this.openId) : null
    const area = this.openId === 'draft' ? this.draft?.area : t ? this.store.area(t) : null
    const pinAt = this.openId === 'draft' && this.draft ? { x: this.draft.x, y: this.draft.y } : t ? this.store.pin(t) : null
    if (area && pinAt && (this.openId === 'draft' || (t && this.visible(t)))) {
      const a = this.screen(area)
      const z = this.app.camera.z
      Object.assign(this.areaEl.style, { transform: `translate(${a.x}px, ${a.y}px)`, width: `${area.w * z}px`, height: `${area.h * z}px` })
      this.areaEl.hidden = this.draft?.anchor === 'spot' || t?.anchor === 'spot'
      const s = this.screen(pinAt)
      const pw = this.panel.offsetWidth || 340
      const ph = this.panel.offsetHeight || 200
      let x = s.x + 42
      if (x + pw > w - 12) x = Math.max(12, s.x - pw - 14)
      const y = Math.min(Math.max(12, s.y - 24), Math.max(12, h - ph - 12))
      this.panel.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
      this.panel.style.visibility = ''
    } else {
      this.areaEl.hidden = true
      if (this.openId) this.panel.style.visibility = 'hidden'
    }
  }

  // ------------------------------------------------------------ pins

  private renderPin(id: string) {
    const t = this.store.get(id)
    let pin = this.pins.get(id)
    if (!t) {
      pin?.remove()
      this.pins.delete(id)
      return
    }
    if (!pin) {
      pin = el('button', 'riff-cpin')
      pin.dataset.id = id
      pin.dataset.testid = 'comment-pin'
      pin.addEventListener('pointerdown', (e) => e.stopPropagation())
      pin.addEventListener('click', () => (this.openId === id ? this.close() : this.open(id)))
      this.pins.set(id, pin)
      this.el.append(pin)
    }
    const last = t.messages[t.messages.length - 1]
    const state = t.status === 'thinking' || t.status === 'waiting' ? t.status : t.status === 'error' ? 'error' : last?.who === 'agent' ? 'agent' : 'person'
    pin.dataset.state = state
    pin.classList.toggle('open', this.openId === id)
    pin.classList.toggle('resolved', !!t.resolved)
    pin.title = `${last?.who === 'agent' ? (last.by ?? 'Agent') : 'You'}: ${last?.text.slice(0, 120) ?? ''}`
    pin.innerHTML = ''
    const face = el('span', 'riff-cpin-face')
    if (state === 'thinking' || state === 'waiting') face.append(el('i'), el('i'), el('i'))
    else if (state === 'error') face.textContent = '!'
    else face.textContent = String(t.messages.length)
    pin.append(face)
  }

  // ------------------------------------------------------------ opening

  /** Start a new comment: the pin goes down and the reply box opens. */
  startDraft(d: Draft) {
    this.close()
    this.draft = d
    this.openId = 'draft'
    this.renderPanel()
    if (this.app.live) void this.loadAgents()
    this.schedule()
    requestAnimationFrame(() => this.panel.querySelector('textarea')?.focus())
  }

  open(id: string, opts: { fly?: boolean } = {}) {
    const t = this.store.get(id)
    if (!t) return
    const prev = this.openId
    this.draft = null
    this.openId = id
    if (!prev && this.app.live) void this.loadAgents()
    if (prev && prev !== 'draft') this.renderPin(prev)
    this.renderPin(id)
    if (opts.fly) this.app.nav.goToArea(this.store.area(t), t.parentId)
    this.renderPanel()
    this.schedule()
    requestAnimationFrame(() => this.panel.querySelector<HTMLTextAreaElement>('textarea:not([disabled])')?.focus({ preventScroll: true }))
  }

  close() {
    const prev = this.openId
    this.openId = null
    this.draft = null
    this.panel.hidden = true
    this.areaEl.hidden = true
    if (prev && prev !== 'draft') this.renderPin(prev)
    this.app.renderer.root.focus({ preventScroll: true })
  }

  get isOpen() {
    return !!this.openId
  }

  private draftText() {
    return this.panel.querySelector('textarea')?.value.trim() ?? ''
  }

  // ------------------------------------------------------------ the thread

  private where(anchor: CommentAnchor, itemId?: string, parentId?: string | null) {
    const it = itemId ? this.app.board.get(itemId) : undefined
    const inside = parentId ? this.app.board.get(parentId) : undefined
    const base = anchor === 'item' && it ? itemTitle(this.app.board, it) : anchor === 'region' ? 'This area' : 'This spot'
    return inside && !(anchor === 'item' && it?.id === inside.id) ? `${base} · in ${itemTitle(this.app.board, inside)}` : base
  }

  private renderPanel() {
    const id = this.openId
    if (!id) return
    const t = id === 'draft' ? null : this.store.get(id)
    if (id !== 'draft' && !t) return this.close()
    // Keep what was being typed across re-renders.
    const box = this.panel.querySelector('textarea')
    if (box && this.panel.dataset.for) this.typed.set(this.panel.dataset.for, box.value)
    const hadFocus = !!box && document.activeElement === box
    this.panel.dataset.for = id
    this.panel.innerHTML = ''
    this.panel.hidden = false

    const head = el('div', 'riff-chead')
    const d = this.draft
    head.append(el('span', 'riff-cwhere', t ? this.where(t.anchor, t.itemId, t.parentId) : d ? this.where(d.anchor, d.itemId, d.parentId) : ''))
    const tools = el('span', 'riff-ctools')
    const tb = (icon: string, title: string, fn: () => void, testid: string) => {
      const b = el('button', 'riff-cbtn')
      b.innerHTML = icon
      b.title = title
      b.setAttribute('aria-label', title)
      b.dataset.testid = testid
      b.addEventListener('click', fn)
      tools.append(b)
      return b
    }
    if (t) {
      const r = tb(ICON.check, t.resolved ? 'Reopen' : 'Resolve', () => {
        this.store.set(t.id, { resolved: !t.resolved })
        if (!t.resolved) this.close()
      }, 'comment-resolve')
      r.classList.toggle('active', !!t.resolved)
      tb(ICON.trash, 'Delete comment', () => {
        this.store.delete(t.id)
        this.close()
      }, 'comment-delete')
    }
    tb(ICON.close, 'Close (Esc)', () => this.close(), 'comment-close')
    head.append(tools)
    this.panel.append(head)

    if (t) {
      const msgs = el('div', 'riff-cmsgs')
      for (const m of t.messages) {
        const row = el('div', `riff-cmsg riff-cmsg-${m.who}`)
        row.dataset.who = m.who
        const top = el('div', 'riff-cmsg-top')
        top.append(el('span', 'riff-cavatar'), el('b', '', m.who === 'person' ? 'You' : (m.by ?? 'Agent')), el('span', 'riff-ctime', ago(m.at)))
        const body = el('div', 'riff-cmsg-body')
        if (m.who === 'agent') body.append(formatReply(m.text))
        else body.textContent = m.text
        row.append(top, body)
        msgs.append(row)
      }
      msgs.append(el('div', 'riff-cstatus'))
      this.panel.append(msgs)
      this.renderStatus(t)
      requestAnimationFrame(() => (msgs.scrollTop = msgs.scrollHeight))
    }

    const busy = !!t && (t.status === 'thinking' || t.status === 'waiting')
    const form = el('form', 'riff-ccompose')
    const ta = el('textarea')
    ta.rows = 1
    ta.placeholder = busy ? `${t?.agent ?? 'The agent'} is answering…` : t ? 'Reply' : `Ask ${this.app.live ? this.agentName() : 'the agent'} about this`
    ta.value = this.typed.get(id) ?? ''
    ta.dataset.testid = 'comment-input'
    const send = el('button', 'riff-csend')
    send.type = 'submit'
    send.innerHTML = ICON.send
    send.title = 'Send (Enter)'
    send.dataset.testid = 'comment-send'
    const fit = () => {
      ta.style.height = 'auto'
      ta.style.height = Math.min(160, ta.scrollHeight) + 'px'
      send.disabled = busy || !ta.value.trim()
    }
    ta.addEventListener('input', fit)
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault()
        form.requestSubmit()
      }
    })
    form.addEventListener('submit', (e) => {
      e.preventDefault()
      const text = ta.value.trim()
      if (!text || busy) return
      ta.value = ''
      this.typed.delete(id)
      this.send(text)
    })
    form.append(ta, send)
    this.panel.append(form)
    requestAnimationFrame(fit)
    if (hadFocus || id === 'draft') requestAnimationFrame(() => ta.focus({ preventScroll: true }))

    const foot = el('div', 'riff-cfoot')
    if (!this.app.live) foot.textContent = "Answers come from your agent when Riff's local server is running (npm run dev)."
    else if (this.agentChoice) {
      foot.append('Answered by ')
      const sel = el('select')
      sel.dataset.testid = 'comment-agent'
      for (const a of this.agentChoice.agents) {
        const o = el('option', '', a.available ? a.name : `${a.name} (not installed)`)
        o.value = a.id
        o.disabled = !a.available
        sel.append(o)
      }
      sel.value = this.agentChoice.current
      sel.addEventListener('change', () => void this.chooseAgent(sel.value))
      foot.append(sel)
    }
    this.panel.append(foot)
    this.schedule()
  }

  private renderStatus(t: CommentThread) {
    const s = this.panel.querySelector<HTMLDivElement>('.riff-cstatus')
    if (!s) return
    s.innerHTML = ''
    s.dataset.state = t.status
    const lastPerson = [...t.messages].reverse().find((m) => m.who === 'person')
    const secs = lastPerson ? Math.max(0, Math.round((Date.now() - lastPerson.at) / 1000)) : 0
    if (t.status === 'thinking' || t.status === 'waiting') {
      const dots = el('span', 'riff-cdots')
      dots.append(el('i'), el('i'), el('i'))
      const text =
        t.status === 'thinking'
          ? `${t.agent ?? 'The agent'} is looking at this area`
          : this.agentChoice?.current === 'none'
            ? 'Waiting for your agent. Ask it to answer the Riff comments.'
            : 'Waiting for an agent'
      s.append(dots, el('span', '', `${text} · ${secs}s`))
      const stop = el('button', 'riff-clink', 'Stop')
      stop.dataset.testid = 'comment-stop'
      stop.addEventListener('click', () => this.store.set(t.id, { status: 'idle', error: undefined }))
      s.append(stop)
    } else if (t.status === 'error') {
      s.append(el('span', '', t.error ?? 'The agent could not answer.'))
      const again = el('button', 'riff-clink', 'Try again')
      again.dataset.testid = 'comment-retry'
      again.addEventListener('click', () => this.store.ask(t.id))
      s.append(again)
    }
  }

  private send(text: string) {
    if (this.openId === 'draft' && this.draft) {
      const id = this.store.create({ ...this.draft, text })
      this.draft = null
      this.app.state.tool.value = 'select'
      this.open(id)
    } else if (this.openId) {
      this.store.add(this.openId, 'person', text)
    }
  }

  // ------------------------------------------------------------ the list

  private renderListButton() {
    const open = this.store.all().filter((t) => !t.resolved)
    const waiting = open.some((t) => t.status === 'thinking' || t.status === 'waiting')
    this.listBtn.innerHTML = ICON.bubble + (open.length ? `<span class="riff-ccount">${open.length}</span>` : '')
    this.listBtn.classList.toggle('busy', waiting)
  }

  private toggleList() {
    this.listEl.hidden = !this.listEl.hidden
    if (!this.listEl.hidden) this.renderList()
  }

  private renderList() {
    this.listEl.innerHTML = ''
    const all = this.store.all().reverse()
    const head = el('div', 'riff-clist-head', all.length ? 'Comments' : 'No comments yet')
    this.listEl.append(head)
    if (!all.length) this.listEl.append(el('p', 'riff-clist-empty', 'Pick the comment tool (C), then click an item or drag around an area, and ask.'))
    for (const t of all) {
      const row = el('button', 'riff-clist-row')
      row.dataset.testid = 'comment-row'
      row.classList.toggle('resolved', !!t.resolved)
      const last = t.messages[t.messages.length - 1]
      row.append(el('b', '', this.where(t.anchor, t.itemId, t.parentId)), el('span', '', t.messages[0]?.text ?? ''))
      row.append(el('small', '', t.status === 'thinking' ? `${t.agent ?? 'Agent'} is answering…` : t.status === 'error' ? 'Could not answer' : t.resolved ? 'Resolved' : `${last?.who === 'agent' ? (last.by ?? 'Agent') : 'You'} · ${ago(last?.at ?? t.createdAt)}`))
      row.addEventListener('click', () => {
        this.listEl.hidden = true
        this.open(t.id, { fly: true })
      })
      this.listEl.append(row)
    }
  }

  /** Comment on the selected items (Shift+C or the context menu). */
  commentOnSelection() {
    const items = [...this.app.state.selection.peek()].map((id) => this.app.board.get(id)).filter(Boolean)
    if (!items.length) return false
    const boxes = items.map((i) => itemBox(i!))
    const x0 = Math.min(...boxes.map((b) => b.x))
    const y0 = Math.min(...boxes.map((b) => b.y))
    const x1 = Math.max(...boxes.map((b) => b.x + b.w))
    const y1 = Math.max(...boxes.map((b) => b.y + b.h))
    const one = items.length === 1 ? items[0]! : null
    this.startDraft({
      anchor: one ? 'item' : 'region',
      itemId: one?.id,
      x: x1,
      y: y0,
      area: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 },
      parentId: this.app.state.focus.peek(),
    })
    return true
  }

  dispose() {
    clearInterval(this.tick)
  }
}
