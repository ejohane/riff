import { effect } from '@preact/signals-core'
import { itemBox } from '../core/board'
import type { Backlink, Backlinks } from '../graph/graph'
import type { Navigator } from './navigator'
import { TYPE_GLYPH } from './finder'
import { itemTitle } from './search'

const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 5v5a4 4 0 0 1-4 4H5"/><path d="M9.5 9.5L5 14l4.5 4.5"/></svg>'

/** A page needs this much free space beside it for the list to stand open there. */
const BESIDE = 350

/**
 * What links to a thing. Every item others link to has a badge on its top
 * left corner that says how many; click it for the list, each with the words
 * around the link. Beside a document open as a page the list is simply there.
 */
export class LinkedFrom {
  readonly el: HTMLDivElement
  readonly panel: HTMLDivElement
  private badges = new Map<string, HTMLButtonElement>()
  private counts: Record<string, number> = {}
  private openFor: string | null = null
  /** The list stands beside this page. */
  private page: string | null = null
  private found: Backlinks | null = null
  private raf = 0
  private timer = 0
  private asking = 0

  constructor(
    container: HTMLElement,
    private nav: Navigator,
  ) {
    this.el = document.createElement('div')
    this.el.className = 'riff-links riff-linkedfrom'
    this.panel = document.createElement('div')
    this.panel.className = 'riff-shared-panel riff-linkedfrom-panel'
    this.panel.dataset.testid = 'linked-from'
    this.panel.hidden = true
    this.panel.addEventListener('pointerdown', (e) => e.stopPropagation())
    // Reading the list doesn't take the caret out of the page.
    this.panel.addEventListener('mousedown', (e) => e.preventDefault())
    this.panel.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true })
    this.panel.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.page) return
      e.stopPropagation()
      this.close()
      this.nav.app.renderer.root.focus({ preventScroll: true })
    })
    container.append(this.el, this.panel)
    const { app } = nav
    app.board.onContent(() => this.soon())
    app.live?.onLibraryChanged.add(() => this.soon())
    window.addEventListener('pointerdown', () => this.close())
    effect(() => {
      void app.camera.state.value
      void app.camera.viewport.value
      void app.state.focus.value
      void app.state.fullscreen.value
      void app.state.editing.value
      this.schedule()
    })
    effect(() => {
      const page = app.state.page.value
      if (page === this.page) return
      this.openFor = null
      this.page = page
      this.found = null
      this.panel.hidden = true
      if (page) void this.list(page)
      this.schedule()
    })
    void this.refresh()
  }

  /** Boards changed: ask again, but not on every letter. */
  private soon() {
    this.timer ||= window.setTimeout(() => {
      this.timer = 0
      void this.refresh()
    }, 600)
  }

  private get here() {
    return { name: this.nav.app.boardName, board: this.nav.app.board }
  }

  private async refresh() {
    const { boards } = this.nav.app
    if (!boards) return
    this.nav.forgetNames()
    const counts = await boards.linkCounts(this.here).catch(() => null)
    if (counts) this.counts = counts
    const id = this.openFor ?? this.page
    if (id) await this.list(id)
    this.schedule()
  }

  private async list(id: string) {
    const n = ++this.asking
    const r = await this.nav.app.boards?.linksTo({ board: this.nav.app.boardName, id }, this.here).catch(() => null)
    if (n !== this.asking || !r || id !== (this.openFor ?? this.page)) return
    this.found = r
    this.fill(id)
    this.schedule()
  }

  open(id: string) {
    this.openFor = id
    this.found = null
    void this.list(id)
  }

  close() {
    if (!this.openFor) return
    this.openFor = null
    this.panel.hidden = true
  }

  private schedule() {
    this.raf ||= requestAnimationFrame(() => {
      this.raf = 0
      this.update()
    })
  }

  /** Room for the list to stand beside the open page. */
  private beside() {
    const { app } = this.nav
    const it = this.page ? app.board.get(this.page) : undefined
    if (!it) return false
    const b = itemBox(it)
    return app.camera.viewport.peek().w - app.camera.worldToScreen({ x: b.x + b.w, y: b.y }).x >= BESIDE
  }

  private update() {
    const { app } = this.nav
    const { w: W, h: H } = app.camera.viewport.peek()
    const z = app.camera.z
    const shown = new Set<string>()
    const docked = !!this.page && this.beside()
    for (const [id, n] of Object.entries(this.counts)) {
      const it = app.board.get(id)
      if (!it) continue
      const at = itemBox(it)
      const p = app.camera.worldToScreen(at)
      if (at.w * z < 60 || p.x + at.w * z < 0 || p.x > W || p.y < -20 || p.y > H) continue
      if (app.renderer.hidden(id) || !app.renderer.showsAt(id, at) || app.renderer.outsideFullscreen(it) || app.renderer.outsidePage(it) || (docked && id === this.page)) continue
      shown.add(id)
      let b = this.badges.get(id)
      if (!b) {
        b = document.createElement('button')
        b.className = 'riff-shared-badge'
        b.dataset.testid = 'linked-badge'
        b.dataset.id = id
        b.innerHTML = ICON + '<span></span>'
        b.addEventListener('pointerdown', (e) => e.stopPropagation())
        b.addEventListener('mousedown', (e) => e.preventDefault())
        b.addEventListener('click', (e) => {
          e.stopPropagation()
          this.openFor === id ? this.close() : this.open(id)
        })
        this.el.append(b)
        this.badges.set(id, b)
      }
      b.querySelector('span')!.textContent = String(n)
      b.title = n === 1 ? '1 thing links here' : `${n} things link here`
      b.setAttribute('aria-label', b.title)
      b.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(12px, -50%)`
    }
    for (const [id, b] of this.badges)
      if (!shown.has(id)) {
        b.remove()
        this.badges.delete(id)
      }
    this.place(docked, shown)
  }

  private place(docked: boolean, shown: Set<string>) {
    const { app } = this.nav
    const any = !!this.found && this.found.links.length + this.found.names.length > 0
    const id = this.openFor ?? (docked ? this.page : null)
    const it = id ? app.board.get(id) : undefined
    this.panel.classList.toggle('docked', !this.openFor)
    if (!it || !any || (this.openFor && !shown.has(this.openFor))) {
      this.panel.hidden = true
      if (this.openFor && this.found) this.openFor = null
      return
    }
    this.panel.hidden = false
    const { w: W, h: H } = app.camera.viewport.peek()
    const b = itemBox(it)
    const p = app.camera.worldToScreen(b)
    const x = this.openFor ? p.x + 12 : p.x + b.w * app.camera.z + 28
    const y = this.openFor ? p.y + 18 : Math.max(p.y, 68)
    this.panel.style.transform = `translate(${Math.round(Math.max(8, Math.min(W - this.panel.offsetWidth - 8, x)))}px, ${Math.round(Math.max(8, Math.min(H - this.panel.offsetHeight - 8, y)))}px)`
  }

  private fill(id: string) {
    const { app } = this.nav
    const { links, names } = this.found!
    const it = app.board.get(id)
    if (it) this.panel.setAttribute('aria-label', `What links to “${itemTitle(app.board, it)}”`)
    const part = (title: string, list: Backlink[], kind: string) =>
      list.length
        ? [
            Object.assign(document.createElement('div'), { className: 'riff-shared-head', textContent: `${title} · ${list.length}` }),
            ...list.map(({ thing: t, says }) => {
              const b = document.createElement('button')
              b.dataset.testid = kind
              b.dataset.board = t.board
              const g = Object.assign(document.createElement('i'), { className: 'riff-finder-glyph', textContent: TYPE_GLYPH[t.type] ?? '•' })
              g.dataset.type = t.type
              const body = document.createElement('div')
              body.append(Object.assign(document.createElement('b'), { textContent: t.title }))
              // A short note's title is all it says: once is enough.
              if (says && says !== t.title) body.append(Object.assign(document.createElement('p'), { textContent: says }))
              body.append(Object.assign(document.createElement('span'), { textContent: [t.board === app.boardName ? 'This board' : t.board, ...t.path].join(' › ') }))
              b.append(g, body)
              b.addEventListener('click', () => {
                this.close()
                void this.nav.goToRef(t)
              })
              return b
            }),
          ]
        : []
    this.panel.replaceChildren(...part('Linked from', links, 'linked-row'), ...part('Also says its name', names, 'named-row'))
  }
}
