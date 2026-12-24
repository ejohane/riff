import './nav.css'
import type { App } from '../app'
import { canDive, itemTypeOf } from '../core/itemTypes'
import { MAX_ZOOM, MIN_ZOOM, type CameraState } from '../core/camera'
import { itemBox, type Item } from '../core/board'
import { boxContainsBox, clamp, type Box } from '../core/geom'
import { RIFF_LINK, parseItemLink } from '../agent/libraryTools'
import type { Ref, Thing } from '../graph/graph'
import { LinkMenu } from './linkMenu'
import { LinkHover } from './linkHover'
import { LinkedFrom } from './linkedFrom'
import { docUi, linkUi } from '../doc/shared'
import { BOOKMARK_LINK, Bookmarks, type Bookmark } from './bookmarks'
import { easeInOut, flight, flightMs, type View } from './flight'
import { itemTitle } from './search'
import { Finder } from './finder'
import { Minimap } from './minimap'
import { LinkBadges } from './links'
import { FieldChips } from './fieldChips'
import { SharedBadges } from './shared'
import { canShare } from '../core/things'
import { writeClipboardText } from '../core/clipboard'
import { boardUrl } from '../library/store'

interface Place {
  focus: string | null
  cam: CameraState
  label: string
  /** Set when the place is on another board. */
  board?: string
  /** `focus` was open as a page. */
  page?: boolean
}

/** Left in the tab's session when a jump opens another board (a page load): where to land, and the way back. */
const ARRIVING = 'riff:arriving'
interface Arriving {
  board: string
  at?: Place
  /** A document to open as a page. */
  page?: string
  history: Place[]
}

const ICON = (d: string) =>
  `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`
export const NAV_ICONS = {
  search: ICON('<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>'),
  bookmark: ICON('<path d="M7 4h10v16l-5-4-5 4z"/>'),
  link: ICON('<path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/>'),
  back: ICON('<path d="M15 5l-7 7 7 7"/>'),
  map: ICON('<path d="M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2z"/><path d="M9 4v14M15 6v14"/>'),
}

/**
 * Finding your way around a board: search across it and every board nested
 * in it, a minimap, links from one item to another, and bookmarks for places
 * you come back to. Every jump flies the camera there (zooming out first if
 * it's far), through as many nested boards as it takes, and Alt+← flies back.
 */
export class Navigator {
  readonly bookmarks: Bookmarks
  readonly finder: Finder
  readonly minimap: Minimap
  readonly links: LinkBadges
  readonly linkedFrom: LinkedFrom
  private history: Place[] = []
  private backEl: HTMLButtonElement
  private backTimer = 0
  readonly shared: SharedBadges
  private toastEl: HTMLDivElement
  private toastTimer = 0

  constructor(
    readonly app: App,
    readonly container: HTMLElement,
  ) {
    this.bookmarks = new Bookmarks(app.board.doc)
    this.finder = new Finder(container, this)
    this.minimap = new Minimap(container, this)
    this.links = new LinkBadges(container, this)
    new FieldChips(container, this)
    this.shared = new SharedBadges(container, this)
    this.linkedFrom = new LinkedFrom(container, this)
    linkUi.menu = new LinkMenu(this)
    new LinkHover(container, this)
    docUi.linkName = async (href) => {
      const ref = parseItemLink(href)
      const t = ref && (await this.find({ board: ref.board, id: ref.id ?? '' }))
      return t ? (t.board === app.boardName || !t.id ? t.title : `${t.title} · ${t.board}`) : null
    }
    docUi.follow = (href) => void this.follow(href)
    app.input.onLink = (href) => void this.follow(href)
    if (app.live) app.live.onPlaced = this.shared.refresh

    this.backEl = document.createElement('button')
    this.backEl.className = 'riff-nav-back'
    this.backEl.dataset.testid = 'nav-back'
    this.backEl.hidden = true
    this.backEl.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.backEl.addEventListener('click', () => this.back())
    this.toastEl = document.createElement('div')
    this.toastEl.className = 'riff-nav-toast'
    this.toastEl.dataset.testid = 'nav-toast'
    this.toastEl.hidden = true
    container.append(this.backEl, this.toastEl)

    this.addTopbarButtons()
    this.bindKeys()
    window.addEventListener('hashchange', () => this.openFromHash())
  }

  // ---- Where you are ----

  private get W() {
    return this.app.camera.viewport.peek().w
  }
  private get H() {
    return this.app.camera.viewport.peek().h
  }

  private viewOf(c: CameraState): View {
    return { cx: this.W / 2 / c.z - c.x, cy: this.H / 2 / c.z - c.y, w: this.W / c.z }
  }

  private camOf(v: View): CameraState {
    const z = clamp(this.W / v.w, MIN_ZOOM, MAX_ZOOM)
    return { x: this.W / 2 / z - v.cx, y: this.H / 2 / z - v.cy, z }
  }

  /** Fly the camera to a view, pulling back on long trips so you can see where you're going. */
  flyTo(target: CameraState) {
    const f = flight(this.viewOf(this.app.camera.state.peek()), this.viewOf(target))
    const ms = flightMs(f)
    this.lastFlightMs = ms
    this.app.camera.animate(ms, (t) => (t >= 1 ? target : this.camOf(f.at(easeInOut(t)))))
    return ms
  }
  lastFlightMs = 0

  /** The title of the place you're in now, for the Back button. */
  private placeLabel(focus: string | null) {
    const it = focus ? this.app.board.get(focus) : undefined
    return it ? itemTitle(this.app.board, it) : 'Board'
  }

  private here(): Place {
    const focus = this.app.state.focus.peek()
    return { focus, cam: { ...this.app.camera.state.peek() }, label: this.placeLabel(focus), ...(focus && this.app.state.page.peek() === focus ? { page: true } : {}) }
  }

  private record() {
    this.history.push(this.here())
    if (this.history.length > 40) this.history.shift()
    this.showBack()
  }

  private showBack() {
    const last = this.history[this.history.length - 1]
    clearTimeout(this.backTimer)
    if (!last) {
      this.backEl.hidden = true
      return
    }
    this.backEl.innerHTML = `${NAV_ICONS.back}<span></span><kbd>${navigator.platform.includes('Mac') ? '⌥' : 'Alt+'}←</kbd>`
    this.backEl.querySelector('span')!.textContent = `Back to ${last.label}`
    const page = !!this.app.state.page.peek()
    this.backEl.querySelector('kbd')!.hidden = page
    this.backEl.title = page ? 'Back to where you were' : 'Back to where you were (Alt+←)'
    this.backEl.hidden = false
    // It stays a while, then gets out of the way; Alt+← still works. On a page those keys move by words, so there it stays.
    this.backTimer = window.setTimeout(() => (this.app.state.page.peek() ? this.showBack() : (this.backEl.hidden = true)), 9000)
  }

  /** Back to where you were before the last jump. */
  back() {
    const p = this.history.pop()
    if (!p) return false
    if (p.board) {
      this.openBoard({ board: p.board, at: p, history: this.history })
      return true
    }
    this.returnTo(p)
    this.showBack()
    return true
  }

  private returnTo(p: Place) {
    const focus = p.focus && this.app.board.has(p.focus) ? p.focus : null
    if (p.page && focus) return this.openPage(focus)
    this.app.setFocus(focus)
    this.app.state.select([])
    this.flyTo(p.cam)
  }

  /** Open a document as a page, from wherever you are. */
  private openPage(id: string) {
    const around = this.app.board.ancestors(id).find((a) => canDive(a))
    this.app.setFocus(around?.id ?? null)
    this.app.diveInto(id)
    this.showBack()
  }

  /** Open another board in this tab, at an item or a place, with the way back kept. */
  private openBoard(to: Arriving, item?: string) {
    // The history as the other board sees it: places here are on this board, places there are its own.
    const history = to.history.map((p) => (p.board ? p : { ...p, board: this.app.boardName, label: p.focus ? p.label : this.app.boardName })).map((p) => (p.board === to.board ? { ...p, board: undefined } : p))
    try {
      sessionStorage.setItem(ARRIVING, JSON.stringify({ ...to, history }))
    } catch {
      /* private mode, full: you still get there, only without Back */
    }
    location.assign(boardUrl(to.board) + (item ? `#item=${encodeURIComponent(item)}` : ''))
  }

  /** Go to an item on another board, or to the board itself. */
  goToBoard(board: string, item?: string, page = false) {
    this.openBoard({ board, history: [...this.history, this.here()].slice(-40), ...(page && item ? { page: item } : {}) }, item)
  }

  /** Where a thing on any board is now, and what it says. Null when it is gone. */
  async find(ref: Ref): Promise<Thing | null> {
    const { app } = this
    return (await app.boards?.around([ref], { name: app.boardName, board: app.board }, 1).catch(() => null))?.[0]?.thing ?? null
  }

  /** Go to a thing on any board. From an open page, a document opens as a page too: reading goes on. */
  async goToRef(ref: Ref) {
    const { app } = this
    const reading = !!app.state.page.peek()
    const here = ref.board === app.boardName && ref.id && app.board.has(ref.id)
    const t = here ? { ...ref, type: app.board.get(ref.id)!.type } : ((await this.find(ref)) ?? (app.board.has(ref.id) ? { board: app.boardName, id: ref.id, type: app.board.get(ref.id)!.type } : null))
    if (!t) return void this.toast('What this linked to has been deleted')
    const page = reading && t.type === 'doc'
    if (t.board !== app.boardName) return this.goToBoard(t.board, t.id || undefined, page)
    if (!t.id) {
      this.record()
      app.setFocus(null)
      app.zoomToFit()
    } else if (page) {
      if (app.state.focus.peek() === t.id) return
      this.record()
      this.openPage(t.id)
    } else this.goToItem(t.id)
  }

  /** Just opened by a jump from another board: pick up the way back, and land where Back left from. */
  arrive() {
    let a: Arriving | null = null
    try {
      a = JSON.parse(sessionStorage.getItem(ARRIVING) ?? 'null')
      sessionStorage.removeItem(ARRIVING)
    } catch {
      /* nothing to pick up */
    }
    if (!a || a.board !== this.app.boardName) return false
    this.history = a.history
    this.showBack()
    if (a.page && this.app.board.get(a.page)?.type === 'doc') {
      this.openPage(a.page)
      return true
    }
    if (!a.at) return false
    this.returnTo(a.at)
    return true
  }

  get canGoBack() {
    return this.history.length > 0
  }

  // ---- Going to things ----

  /** The content scale an item reads at: its own, or the nearest board it sits in. */
  private contentScale(it: Item) {
    if (it.s) return it.s
    for (const a of this.app.board.ancestors(it.id)) if (a.s) return a.s
    return 1
  }

  /** Camera that shows an item comfortably, inside whatever it belongs to. */
  landing(it: Item, ctx: Item | null): CameraState {
    const box = itemBox(it)
    const pad = Math.max(80, Math.min(this.W, this.H) * 0.18)
    let z = this.app.camera.fitState(box, pad, 1.6 / this.contentScale(it)).z
    // Close enough that the board it's in fills the screen, so you are inside it.
    const around = ctx && this.app.renderer.viewBox(ctx)
    if (around) z = Math.max(z, 0.6 / Math.max(around.w / this.W, around.h / this.H))
    z = clamp(z, MIN_ZOOM, MAX_ZOOM)
    return this.camOf({ cx: box.x + box.w / 2, cy: box.y + box.h / 2, w: this.W / z })
  }

  /**
   * Go to an item wherever it is, through any nested boards. A board is a
   * place: you land inside it. Anything else lands centred and selected,
   * inside the board (or document) it belongs to.
   */
  goToItem(id: string, opts: { record?: boolean } = {}) {
    const it = this.app.board.get(id)
    if (!it) {
      this.toast('That item has been deleted')
      return false
    }
    if (opts.record !== false) this.record()
    if (it.type === 'board') {
      this.app.setFocus(it.id)
      this.app.state.select([])
      this.flyTo(this.app.diveView(it))
    } else {
      const ctx = this.app.board.ancestors(id).find((a) => canDive(a)) ?? null
      this.app.setFocus(ctx?.id ?? null)
      this.app.state.select(it.locked ? [] : [id])
      this.flyTo(this.landing(it, ctx))
    }
    this.links.pulse(id, this.lastFlightMs)
    return true
  }

  /** Go to a part of the board (a comment's area), inside the item it belongs to. */
  goToArea(box: Box, focus: string | null) {
    const ctx = focus ? (this.app.board.get(focus) ?? null) : null
    this.record()
    this.app.setFocus(ctx?.id ?? null)
    this.app.state.select([])
    const fake = { ...box, id: '', type: 'shape', z: 0, s: ctx?.s } as unknown as Item
    return this.flyTo(this.landing(fake, ctx))
  }

  goToBookmark(id: string, opts: { record?: boolean } = {}) {
    const b = this.bookmarks.get(id)
    if (!b) {
      this.toast('That bookmark has been deleted')
      return false
    }
    if (opts.record !== false) this.record()
    this.app.setFocus(b.focus && this.app.board.has(b.focus) ? b.focus : null)
    this.app.state.select([])
    this.flyTo(this.app.camera.fitState(b.view, 0, MAX_ZOOM))
    return true
  }

  /** Follow a link: an item id, `bookmark:<id>`, or `riff://<board>/<id>` for a thing on any board. */
  follow(link: string) {
    const ref = parseItemLink(link)
    if (ref) return void this.goToRef({ board: ref.board, id: ref.id ?? '' })
    if (link.startsWith(BOOKMARK_LINK)) return this.goToBookmark(link.slice(BOOKMARK_LINK.length))
    return this.goToItem(link)
  }

  /** Names of what links to other boards lead to, asked for once and again when a board changes. */
  private farNames = new Map<string, { label: string; missing: boolean }>()
  forgetNames() {
    this.farNames.clear()
  }

  private farTarget(link: string) {
    let t = this.farNames.get(link)
    if (!t) {
      const ref = parseItemLink(link)!
      this.farNames.set(link, (t = { label: ref.board, missing: false }))
      void this.find({ board: ref.board, id: ref.id ?? '' }).then((f) => {
        if (this.farNames.get(link) !== t) return
        this.farNames.set(link, f ? { label: f.title, missing: false } : this.app.boards ? { label: 'Deleted item', missing: true } : t!)
        this.links.refresh()
      })
    }
    return t
  }

  /** What a link points at, for its badge. */
  linkTarget(link: string): { label: string; kind: 'item' | 'bookmark'; missing: boolean } {
    if (link.startsWith(BOOKMARK_LINK)) {
      const b = this.bookmarks.get(link.slice(BOOKMARK_LINK.length))
      return { label: b?.name ?? 'Deleted bookmark', kind: 'bookmark', missing: !b }
    }
    if (link.startsWith(RIFF_LINK)) return { ...this.farTarget(link), kind: 'item' }
    const it = this.app.board.get(link)
    return { label: it ? itemTitle(this.app.board, it) : 'Deleted item', kind: 'item', missing: !it }
  }

  // ---- Links ----

  /** Choose where the selection links to. */
  pickLink() {
    if (!this.app.state.selection.peek().size) return
    this.finder.open('link')
  }

  linkSelection(target: string, name = this.linkTarget(target).label) {
    const items = this.app.selectedItems().filter((i) => i.id !== target)
    if (!items.length) return
    this.app.commit(new Map(items.map((i) => [i.id, { link: target }])))
    this.toast(`Linked to ${name}`)
  }

  unlinkSelection() {
    this.app.commit(new Map(this.app.selectedItems().filter((i) => i.link).map((i) => [i.id, { link: null }])))
  }

  // ---- The same thing on several boards ----

  /** What in the selection can be on other boards too. */
  shareable() {
    return this.app.canShare ? this.app.selectedItems().filter(canShare) : []
  }

  /** Put the selection on another board as well. */
  async putOn(to: string, create = false) {
    const items = this.shareable()
    if (!items.length) return
    try {
      if (create) to = await this.app.boards!.create(to)
      const { top } = await this.app.boards!.place(this.app.boardName, items.map((i) => i.id), to)
      const what = items.length === 1 ? `“${itemTitle(this.app.board, items[0])}” is` : `${items.length} items are`
      this.toast(top.length ? `${what} now on ${to} too` : `${what} already on ${to}`)
    } catch (e) {
      this.toast((e as Error).message)
    }
  }

  /** Bring something from another board here: the same thing, not a copy. */
  async putHere(from: string, id: string) {
    try {
      this.app.board.stopCapturing()
      const { top, already } = await this.app.boards!.place(from, [id], this.app.boardName)
      if (!top.length) {
        this.goToItem(already[id])
        return this.toast('Already on this board')
      }
      // It comes over the live connection, which may be a moment behind the answer.
      for (let i = 0; i < 50 && !this.app.board.has(top[0]); i++) await new Promise((ok) => setTimeout(ok, 20))
      this.app.board.stopCapturing()
      const it = this.app.board.get(top[0])
      if (it) {
        this.app.state.select(top)
        // It lands in a free spot, in view when there is one.
        if (!boxContainsBox(this.app.camera.viewportWorld(), itemBox(it))) this.goToItem(it.id)
      }
      this.toast(`Also here now. Changes show on ${from} too`)
    } catch (e) {
      this.toast((e as Error).message)
    }
  }

  /** These keep what they say now, and stop changing with the ones on other boards. */
  separate(ids: string[]) {
    const { board } = this.app
    const shared = ids.filter((id) => board.get(id)?.thing)
    if (!shared.length) return false
    board.stopCapturing()
    board.transact(() => shared.forEach((id) => board.separate(id)))
    board.stopCapturing()
    this.toast(shared.length === 1 ? 'Separate now. Changes here stay here' : `${shared.length} items are separate now`)
    return true
  }

  /** A web address that opens this board at an item. */
  itemUrl(id: string) {
    const u = new URL(location.href)
    // The link is for anywhere, not for the panel it was copied in.
    u.searchParams.delete('via')
    u.hash = `item=${encodeURIComponent(id)}`
    return u.href
  }

  async copyLink(id: string) {
    const url = this.itemUrl(id)
    if (await writeClipboardText(url)) this.toast('Link copied')
    else this.toast(url)
    return url
  }

  /** `#item=<id>` or `#bookmark=<id>` in the address: go there. */
  openFromHash() {
    const h = new URLSearchParams(location.hash.slice(1))
    const item = h.get('item')
    const bm = h.get('bookmark')
    if (item) return this.goToItem(item, { record: false })
    if (bm) return this.goToBookmark(bm, { record: false })
    return false
  }

  // ---- Bookmarks ----

  /** A name for what's on screen: the item you're in, or the biggest titled thing in view. */
  private nameForView(): string {
    const f = this.app.state.focus.peek()
    const fi = f ? this.app.board.get(f) : undefined
    if (fi) return itemTitle(this.app.board, fi)
    const vp = this.app.camera.viewportWorld()
    let best: Item | undefined
    let bestArea = 0
    for (const id of this.app.renderer.index.query(vp)) {
      const it = this.app.board.get(id)
      if (!it || it.parentId || !(it.type === 'board' || it.type === 'doc' || !!itemTypeOf(it)?.title || (it.type === 'shape' && it.text))) continue
      const b = itemBox(it)
      const ix = Math.max(0, Math.min(b.x + b.w, vp.x + vp.w) - Math.max(b.x, vp.x))
      const iy = Math.max(0, Math.min(b.y + b.h, vp.y + vp.h) - Math.max(b.y, vp.y))
      if (ix * iy > bestArea) {
        bestArea = ix * iy
        best = it
      }
    }
    return best ? itemTitle(this.app.board, best) : 'Board view'
  }

  /** Bookmark what's on screen now. */
  addBookmark(name?: string): Bookmark {
    const bm = this.bookmarks.add({
      name: name ?? this.bookmarks.uniqueName(this.nameForView()),
      focus: this.app.state.focus.peek(),
      view: this.app.camera.viewportWorld(),
    })
    return bm
  }

  // ---- Feedback ----

  toast(text: string) {
    this.toastEl.textContent = text
    this.toastEl.hidden = false
    clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => (this.toastEl.hidden = true), 2200)
  }

  private addTopbarButtons() {
    const top = this.container.querySelector('.riff-topbar')
    const mk = (icon: string, title: string, testid: string, run: () => void) => {
      const b = document.createElement('button')
      b.className = 'riff-btn'
      b.innerHTML = icon
      b.title = title
      b.setAttribute('aria-label', title)
      b.dataset.testid = testid
      b.addEventListener('pointerdown', (e) => e.stopPropagation())
      b.addEventListener('click', run)
      return b
    }
    const search = mk(NAV_ICONS.search, 'Search all your boards (Cmd+K)', 'nav-search', () => this.finder.toggle('go'))
    const places = mk(NAV_ICONS.bookmark, 'Bookmarks (B to bookmark this view)', 'nav-bookmarks', () => this.finder.toggle('places'))
    places.classList.add('riff-wide')
    const sep = document.createElement('div')
    sep.className = 'riff-sep'
    top?.prepend(search, places, sep)
  }

  private bindKeys() {
    const isTyping = () => {
      const a = document.activeElement as HTMLElement | null
      return !!a && (a.isContentEditable || a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')
    }
    // Capture phase, so these win over the board's own keys.
    window.addEventListener(
      'keydown',
      (e) => {
        const mod = e.metaKey || e.ctrlKey
        const handled = () => {
          e.preventDefault()
          e.stopImmediatePropagation()
        }
        // While writing in a document, Cmd+K links the word (as in every
        // editor); Cmd+F still searches.
        const inDoc = e.code === 'KeyK' && !!(document.activeElement as HTMLElement | null)?.closest?.('.riff-doc')
        if (mod && !e.altKey && !e.shiftKey && (e.code === 'KeyK' || e.code === 'KeyF') && !inDoc) {
          if (this.finder.isOpen && this.finder.mode !== 'link') this.finder.close()
          else this.finder.open('go')
          return handled()
        }
        if (this.finder.isOpen && e.key === 'Escape') {
          this.finder.close()
          return handled()
        }
        if (this.finder.isOpen || isTyping()) return
        if (e.altKey && !mod && e.key === 'ArrowLeft') {
          if (this.back()) handled()
          return
        }
        // Option+1 to 9: the plain numbers pick tools.
        const n = /^Digit([1-9])$/.exec(e.code)
        if (n && e.altKey && !mod && !e.shiftKey) {
          const bm = this.bookmarks.list()[Number(n[1]) - 1]
          if (bm) {
            this.goToBookmark(bm.id)
            return handled()
          }
        }
        if (mod || e.altKey) return
        if (e.key === '/') {
          this.finder.open('go')
          return handled()
        }
        if (e.code === 'KeyB' && !e.shiftKey) {
          const bm = this.addBookmark()
          this.finder.open('places', { rename: bm.id })
          return handled()
        }
        if (e.code === 'KeyM' && !e.shiftKey) {
          this.minimap.toggle()
          return handled()
        }
      },
      true,
    )
  }
}

