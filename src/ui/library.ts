/**
 * The library screen: all your boards, most recent first, with a picture of
 * each. Search by name or by anything written on a board, make a new one,
 * rename, delete (with undo), and open one to switch to it. Works from the
 * keyboard alone: type to search, arrows to move, Enter to open, F2 to rename.
 *
 * It opens over the board you are on (the board button, or Cmd+O), or as the
 * whole page at `/?library`.
 */
import { Library, LibraryStoreError, boardUrl, onLibraryEvent, recency, type BoardEntry, type Removed } from '../library/store'
import { freeName } from '../library/names'
import { previewBoard, snippet, type BoardPreview } from '../library/preview'
import { RIFF_ICON } from './brand'

export interface LibraryScreenOptions {
  library: Library
  /** The board this tab has open, if any. */
  current?: string
  /** Open over a board (Esc goes back to it), rather than as the whole page. */
  overBoard: boolean
  onClose?: () => void
  /** The board open in this tab was renamed or deleted from here. */
  onCurrentGone?: (to: string | null) => void
}

const ICON_SEARCH = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>`
const ICON_PLUS = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`
const ICON_CLOSE = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6 6 18"/></svg>`
const ICON_MORE = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`

/** Previews outlive the screen, so opening it again is instant. Keyed by name and edit time. */
const previews = new Map<string, { key: string; p: BoardPreview; url: string | null }>()

export const timeAgo = (t: number, now = Date.now()) => {
  if (!t) return ''
  const s = Math.max(0, Math.round((now - t) / 1000))
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} hr ago`
  const d = Math.round(h / 24)
  if (d < 7) return d === 1 ? 'yesterday' : `${d} days ago`
  return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: new Date(t).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' })
}

export class LibraryScreen {
  readonly el: HTMLDivElement
  isOpen = false
  private search: HTMLInputElement
  private grid: HTMLDivElement
  private count: HTMLSpanElement
  private status: HTMLDivElement
  private toast: HTMLDivElement
  private menu: HTMLDivElement
  private entries: BoardEntry[] = []
  private shown: BoardEntry[] = []
  /** The highlighted card (keyboard), as a name; '+new' is the "create" card. */
  private active: string | null = null
  /** The person moved the highlight themselves (arrows, pointer): keep it where they put it. */
  private picked = false
  /** The list is still being read after opening: Enter waits for it (Cmd+O, Enter typed at once). */
  private opening: Promise<void> | null = null
  private renaming: string | null = null
  private creating: string | null = null
  private error = ''
  private loading: Promise<void> | null = null
  private observer: IntersectionObserver
  private queue: string[] = []
  private working = false
  private toastTimer = 0
  private unsub: () => void

  constructor(
    host: HTMLElement,
    private opts: LibraryScreenOptions,
  ) {
    const el = (this.el = document.createElement('div'))
    el.className = 'riff-lib'
    el.dataset.testid = 'library'
    el.classList.toggle('over-board', opts.overBoard)
    el.hidden = true
    el.setAttribute('role', 'dialog')
    el.setAttribute('aria-label', 'Boards')
    el.innerHTML = `
      <div class="riff-lib-inner">
        <header class="riff-lib-head">
          <div class="riff-lib-title"><span class="riff-lib-logo" role="img" aria-label="Riff">${RIFF_ICON}</span><h1>Boards</h1><span class="riff-lib-count"></span></div>
          <label class="riff-lib-search">${ICON_SEARCH}<input type="search" placeholder="Search boards and what's on them" spellcheck="false" autocomplete="off" aria-label="Search boards"><kbd>⌘O</kbd></label>
          <button class="riff-lib-new" data-testid="new-board">${ICON_PLUS}<span>New board</span></button>
          <button class="riff-lib-close" title="Back to the board (Esc)" aria-label="Back to the board">${ICON_CLOSE}</button>
        </header>
        <div class="riff-lib-status" role="status"></div>
        <div class="riff-lib-grid" role="listbox" aria-label="Boards"></div>
      </div>
      <div class="riff-lib-toast" hidden></div>
      <div class="riff-lib-menu" role="menu" hidden></div>`
    this.search = el.querySelector('input')!
    this.grid = el.querySelector('.riff-lib-grid')!
    this.count = el.querySelector('.riff-lib-count')!
    this.status = el.querySelector('.riff-lib-status')!
    this.toast = el.querySelector('.riff-lib-toast')!
    this.menu = el.querySelector('.riff-lib-menu')!
    el.querySelector('.riff-lib-close')!.addEventListener('click', () => this.close())
    el.querySelector('.riff-lib-new')!.addEventListener('click', () => this.startCreate())
    this.search.addEventListener('input', () => {
      this.active = null
      this.picked = false
      this.render()
    })
    el.addEventListener('keydown', (e) => this.onKey(e))
    // Nothing here reaches the board underneath.
    for (const ev of ['pointerdown', 'wheel', 'paste', 'copy', 'cut', 'dragover', 'drop'] as const) el.addEventListener(ev, (e) => e.stopPropagation())
    // While it is open, find (Cmd+F, Cmd+K) means search the library, not the board behind it.
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.isOpen || !(e.metaKey || e.ctrlKey) || e.altKey || (e.code !== 'KeyF' && e.code !== 'KeyK')) return
        e.preventDefault()
        e.stopImmediatePropagation()
        this.search.focus()
        this.search.select()
      },
      true,
    )
    el.addEventListener('pointerdown', (e) => {
      if (!this.menu.contains(e.target as Node)) this.hideMenu()
    })
    this.observer = new IntersectionObserver((list) => {
      for (const e of list) if (e.isIntersecting) this.want((e.target as HTMLElement).dataset.name!)
    }, { root: this.grid.parentElement, rootMargin: '200px' })
    this.unsub = onLibraryEvent(() => {
      if (this.isOpen) void this.refresh()
    })
    host.append(el)
  }

  destroy() {
    this.unsub()
    this.observer.disconnect()
    this.el.remove()
  }

  setCurrent(name: string | undefined) {
    this.opts.current = name
  }

  async open() {
    if (this.isOpen) return
    this.isOpen = true
    this.el.hidden = false
    this.el.classList.remove('leaving')
    this.search.value = ''
    this.active = null
    this.renaming = this.creating = null
    this.error = ''
    if (!this.entries.length) this.render()
    this.search.focus({ preventScroll: true })
    const opening = (this.opening = this.refresh())
    await opening
    if (this.opening !== opening) return
    this.opening = null
    // Like switching apps: the board you were on before this one is ready, so Cmd+O, Enter goes back to it.
    const others = this.shown.filter((b) => b.name !== this.opts.current)
    this.setActive(others[0]?.name ?? this.shown[0]?.name ?? null)
    this.picked = false
  }

  close() {
    if (!this.isOpen || !this.opts.overBoard) return
    this.isOpen = false
    this.hideMenu()
    this.el.classList.add('leaving')
    setTimeout(() => {
      if (!this.isOpen) this.el.hidden = true
    }, 140)
    this.opts.onClose?.()
  }

  toggle() {
    this.isOpen ? this.close() : void this.open()
  }

  /** Fetch the list again (after a change here or in another tab). */
  refresh(): Promise<void> {
    if (this.loading) return this.loading
    this.loading = (async () => {
      try {
        this.entries = await this.opts.library.list()
        this.setStatus('')
      } catch (e) {
        this.setStatus(`Couldn't load the library: ${(e as Error).message}`)
      } finally {
        this.loading = null
      }
      this.el.dataset.loaded = 'true'
      this.render()
    })()
    return this.loading
  }

  private setStatus(text: string) {
    this.status.textContent = text
    this.status.hidden = !text
  }

  // ------------------------------------------------------------ filtering

  private terms() {
    return this.search.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  }

  /** Does the board match every word of the search, by name or by what's on it? */
  private matches(b: BoardEntry, terms: string[]) {
    const name = b.name.toLowerCase()
    const text = previews.get(b.name)?.p.text.toLowerCase() ?? ''
    return terms.every((t) => name.includes(t) || text.includes(t))
  }

  // ------------------------------------------------------------ drawing

  private render() {
    const terms = this.terms()
    const q = this.search.value.trim()
    // Searching looks inside boards, so every preview is wanted.
    if (terms.length) for (const b of this.entries) this.want(b.name)
    this.shown = terms.length ? this.entries.filter((b) => this.matches(b, terms)) : this.entries
    // Best match first: name matches before boards that only mention it.
    if (terms.length) {
      const byName = (b: BoardEntry) => (terms.every((t) => b.name.toLowerCase().includes(t)) ? 0 : 1)
      this.shown = [...this.shown].sort((a, b) => byName(a) - byName(b) || recency(b) - recency(a))
    }
    const n = this.entries.length
    this.count.textContent = n ? String(n) : ''
    const exact = this.entries.some((b) => b.name.toLowerCase() === q.toLowerCase())
    const offerCreate = this.creating === null && !!q && !exact
    if (this.active && this.active !== '+new' && !this.shown.some((b) => b.name === this.active)) this.active = null
    if (!this.active && (this.shown.length || offerCreate) && (terms.length || !this.opts.current)) this.active = this.shown[0]?.name ?? '+new'
    if (this.active === '+new' && (!offerCreate || (!this.picked && this.shown.length))) this.active = this.shown[0]?.name ?? null

    this.observer.disconnect()
    const frag = document.createDocumentFragment()
    if (this.creating !== null) frag.append(this.createCard())
    for (const b of this.shown) frag.append(this.card(b, terms))
    if (offerCreate) frag.append(this.offerCard(q))
    if (!this.shown.length && !offerCreate && this.creating === null && this.el.dataset.loaded) {
      const e = document.createElement('div')
      e.className = 'riff-lib-empty'
      e.innerHTML = n ? 'No boards match.' : 'No boards yet. <b>New board</b> makes your first one.'
      frag.append(e)
    }
    this.grid.replaceChildren(frag)
    for (const c of this.grid.querySelectorAll<HTMLElement>('.riff-lib-card[data-name]')) this.observer.observe(c)
    const input = this.grid.querySelector<HTMLInputElement>('.riff-lib-rename')
    if (input) {
      input.focus({ preventScroll: true })
      if (!input.dataset.touched) input.select()
    }
  }

  private card(b: BoardEntry, terms: string[]) {
    const c = document.createElement('div')
    c.className = 'riff-lib-card'
    c.dataset.name = b.name
    c.dataset.testid = 'board-card'
    c.setAttribute('role', 'option')
    c.setAttribute('aria-selected', String(this.active === b.name))
    c.classList.toggle('active', this.active === b.name)
    c.classList.toggle('current', this.opts.current === b.name)
    const pv = previews.get(b.name)
    const thumb = document.createElement('div')
    thumb.className = 'riff-lib-thumb'
    if (pv?.url) {
      const img = document.createElement('img')
      img.alt = ''
      img.decoding = 'async'
      img.src = pv.url
      thumb.append(img)
    } else if (pv) thumb.innerHTML = '<span>Empty board</span>'
    else thumb.classList.add('loading')
    const info = document.createElement('div')
    info.className = 'riff-lib-info'
    if (this.renaming === b.name) info.append(this.nameInput(this.renameDraft, (v) => this.commitRename(b.name, v)))
    else {
      const name = document.createElement('div')
      name.className = 'riff-lib-name'
      name.textContent = b.name
      info.append(name)
    }
    const meta = document.createElement('div')
    meta.className = 'riff-lib-meta'
    const when = b.edited >= b.opened ? (b.edited ? `Edited ${timeAgo(b.edited)}` : '') : `Opened ${timeAgo(b.opened)}`
    const items = pv ? `${pv.p.items} item${pv.p.items === 1 ? '' : 's'}` : ''
    meta.textContent = [when, items].filter(Boolean).join(' · ')
    if (this.opts.current === b.name) meta.insertAdjacentHTML('afterbegin', '<span class="riff-lib-here">Open here</span>')
    else if (b.openViews) meta.insertAdjacentHTML('afterbegin', '<span class="riff-lib-open">Open</span>')
    info.append(meta)
    const nameHit = terms.length && terms.every((t) => b.name.toLowerCase().includes(t))
    if (terms.length && !nameHit && pv) {
      const s = snippet(pv.p.text, terms.find((t) => !b.name.toLowerCase().includes(t)) ?? terms[0])
      if (s) {
        const sn = document.createElement('div')
        sn.className = 'riff-lib-snip'
        sn.textContent = s
        info.append(sn)
      }
    }
    if (this.renaming === b.name && this.error) info.append(this.errorLine())
    const more = document.createElement('button')
    more.className = 'riff-lib-more'
    more.title = 'Rename, delete'
    more.setAttribute('aria-label', `More for ${b.name}`)
    more.innerHTML = ICON_MORE
    more.addEventListener('click', (e) => {
      e.stopPropagation()
      const r = more.getBoundingClientRect()
      this.showMenu(b.name, r.right, r.bottom + 4, true)
    })
    c.append(thumb, info, more)
    c.addEventListener('click', () => {
      if (this.renaming === b.name) return
      this.openBoard(b.name)
    })
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.showMenu(b.name, e.clientX, e.clientY)
    })
    c.addEventListener('pointerenter', () => {
      if (this.renaming || this.creating !== null) return
      this.setActive(b.name, false)
    })
    return c
  }

  private createCard() {
    const c = document.createElement('div')
    c.className = 'riff-lib-card creating active'
    c.innerHTML = `<div class="riff-lib-thumb"><span>New board</span></div>`
    const info = document.createElement('div')
    info.className = 'riff-lib-info'
    info.append(this.nameInput(this.creating ?? '', (v) => this.commitCreate(v)))
    const hint = document.createElement('div')
    hint.className = 'riff-lib-meta'
    hint.textContent = 'Enter to make it, Esc to cancel'
    info.append(hint)
    if (this.error) info.append(this.errorLine())
    c.append(info)
    return c
  }

  private offerCard(q: string) {
    const c = document.createElement('div')
    c.className = 'riff-lib-card offer'
    c.dataset.testid = 'create-from-search'
    c.classList.toggle('active', this.active === '+new')
    c.innerHTML = `<div class="riff-lib-thumb"><span class="riff-lib-plus">${ICON_PLUS}</span></div><div class="riff-lib-info"><div class="riff-lib-name"></div><div class="riff-lib-meta">New board</div></div>`
    c.querySelector('.riff-lib-name')!.textContent = `Create “${q}”`
    c.addEventListener('click', () => void this.commitCreate(q))
    c.addEventListener('pointerenter', () => this.setActive('+new', false))
    return c
  }

  private nameInput(value: string, commit: (v: string) => void) {
    const input = document.createElement('input')
    input.className = 'riff-lib-rename'
    input.value = value
    input.spellcheck = false
    input.setAttribute('aria-label', 'Board name')
    let done = false
    input.addEventListener('input', () => {
      input.dataset.touched = '1'
      if (this.renaming) this.renameDraft = input.value
      else this.creating = input.value
    })
    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') {
        e.preventDefault()
        done = true
        commit(input.value)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        done = true
        this.cancelEdit()
      }
    })
    input.addEventListener('blur', () => {
      // Clicking away keeps a rename (like a file manager); an unfinished new board is dropped.
      if (done || !input.isConnected) return
      if (this.renaming) commit(input.value)
      else if (this.creating !== null && !input.value.trim()) this.cancelEdit()
    })
    input.addEventListener('click', (e) => e.stopPropagation())
    return input
  }
  private renameDraft = ''

  private errorLine() {
    const e = document.createElement('div')
    e.className = 'riff-lib-error'
    e.textContent = this.error
    return e
  }

  private cancelEdit() {
    this.renaming = this.creating = null
    this.error = ''
    this.render()
    this.search.focus({ preventScroll: true })
  }

  private setActive(name: string | null, scroll = true) {
    this.picked = true
    if (this.active === name) return
    this.active = name
    for (const c of this.grid.querySelectorAll<HTMLElement>('.riff-lib-card')) {
      const on = (c.dataset.name ?? (c.classList.contains('offer') ? '+new' : '')) === name
      c.classList.toggle('active', on)
      c.setAttribute('aria-selected', String(on))
    }
    if (scroll) this.scrollToActive()
  }

  private scrollToActive() {
    const c = this.grid.querySelector('.riff-lib-card.active')
    c?.scrollIntoView({ block: 'nearest' })
  }

  // ------------------------------------------------------------ previews

  private want(name: string) {
    const b = this.entries.find((e) => e.name === name)
    if (!b) return
    if (previews.get(name)?.key === `${b.edited}` || this.queue.includes(name)) return
    this.queue.push(name)
    void this.work()
  }

  private async work() {
    if (this.working) return
    this.working = true
    try {
      while (this.queue.length) {
        const name = this.queue.shift()!
        const b = this.entries.find((e) => e.name === name)
        if (!b) continue
        try {
          const bytes = await this.opts.library.bytes(name)
          const p = bytes ? previewBoard(bytes) : { svg: null, items: 0, text: '' }
          const old = previews.get(name)
          if (old?.url) URL.revokeObjectURL(old.url)
          previews.set(name, { key: `${b.edited}`, p, url: p.svg ? URL.createObjectURL(new Blob([p.svg], { type: 'image/svg+xml' })) : null })
        } catch {
          previews.set(name, { key: `${b.edited}`, p: { svg: null, items: 0, text: '' }, url: null })
        }
        this.updateCard(name)
      }
    } finally {
      this.working = false
    }
  }

  /** Put a preview that just arrived into its card, without redrawing the grid. */
  private updateCard(name: string) {
    if (this.terms().length) {
      // A board can start (or stop) matching once its words are known.
      if (!this.renaming && this.creating === null) this.render()
      return
    }
    const c = this.grid.querySelector<HTMLElement>(`.riff-lib-card[data-name="${CSS.escape(name)}"]`)
    const b = this.entries.find((e) => e.name === name)
    if (!c || !b || this.renaming === name) return
    c.replaceWith(this.card(b, []))
    const fresh = this.grid.querySelector<HTMLElement>(`.riff-lib-card[data-name="${CSS.escape(name)}"]`)
    if (fresh) this.observer.observe(fresh)
  }

  // ------------------------------------------------------------ actions

  openBoard(name: string) {
    if (name === this.opts.current && this.opts.overBoard) return this.close()
    this.el.classList.add('opening')
    location.assign(boardUrl(name))
  }

  startCreate(name?: string) {
    this.hideMenu()
    this.renaming = null
    this.error = ''
    this.creating = name ?? freeName('Untitled', this.entries.map((e) => e.name))
    this.grid.scrollTop = 0
    this.render()
  }

  private async commitCreate(raw: string) {
    try {
      const name = await this.opts.library.create(raw)
      this.creating = null
      this.openBoard(name)
    } catch (e) {
      if (!(e instanceof LibraryStoreError)) throw e
      this.creating = raw
      this.error = e.message
      this.render()
    }
  }

  startRename(name: string) {
    this.hideMenu()
    this.creating = null
    this.error = ''
    this.renaming = name
    this.renameDraft = name
    this.active = name
    this.render()
  }

  private async commitRename(from: string, raw: string) {
    if (this.renaming !== from) return
    if (raw.trim() === from) return this.cancelEdit()
    try {
      const to = await this.opts.library.rename(from, raw)
      this.renaming = null
      this.error = ''
      const p = previews.get(from)
      if (p) previews.set(to, p), previews.delete(from)
      this.active = to
      if (from === this.opts.current) {
        this.opts.current = to
        this.opts.onCurrentGone?.(to)
      }
      await this.refresh()
      this.search.focus({ preventScroll: true })
      this.showToast(`Renamed to “${to}”`)
    } catch (e) {
      if (!(e instanceof LibraryStoreError)) throw e
      this.error = e.message
      this.render()
      const input = this.grid.querySelector<HTMLInputElement>('.riff-lib-rename')
      if (input) {
        input.value = raw
        input.dataset.touched = '1'
      }
    }
  }

  /** Delete a board, with Undo. Resolves false (and says why on screen) when it couldn't be deleted. */
  async remove(name: string): Promise<boolean> {
    this.hideMenu()
    let removed: Removed
    try {
      removed = await this.opts.library.remove(name)
    } catch (e) {
      this.setStatus((e as Error).message)
      return false
    }
    const wasCurrent = name === this.opts.current
    if (wasCurrent) {
      this.opts.current = undefined
      this.opts.onCurrentGone?.(null)
    }
    await this.refresh()
    this.showToast(`Deleted “${name}”`, async () => {
      await removed.undo()
      if (wasCurrent) this.opts.current = undefined
      this.active = name
      await this.refresh()
    })
    return true
  }

  private showMenu(name: string, x: number, y: number, alignRight = false) {
    this.menu.innerHTML = ''
    const item = (label: string, run: () => void, cls = '') => {
      const b = document.createElement('button')
      b.textContent = label
      b.className = cls
      b.setAttribute('role', 'menuitem')
      b.addEventListener('click', (e) => {
        e.stopPropagation()
        this.hideMenu()
        run()
      })
      this.menu.append(b)
    }
    item('Open', () => this.openBoard(name))
    item('Rename', () => this.startRename(name))
    item('Delete', () => void this.remove(name), 'danger')
    this.menu.hidden = false
    const r = this.menu.getBoundingClientRect()
    const left = Math.min(window.innerWidth - r.width - 8, alignRight ? x - r.width : x)
    const top = Math.min(window.innerHeight - r.height - 8, y)
    this.menu.style.left = `${Math.max(8, left)}px`
    this.menu.style.top = `${Math.max(8, top)}px`
    this.menu.dataset.name = name
  }

  private hideMenu() {
    this.menu.hidden = true
  }

  private showToast(text: string, undo?: () => Promise<void>) {
    clearTimeout(this.toastTimer)
    this.toast.innerHTML = ''
    const t = document.createElement('span')
    t.textContent = text
    this.toast.append(t)
    if (undo) {
      const b = document.createElement('button')
      b.textContent = 'Undo'
      b.addEventListener('click', async () => {
        this.toast.hidden = true
        await undo()
      })
      this.toast.append(b)
    }
    this.toast.hidden = false
    this.toastTimer = window.setTimeout(() => (this.toast.hidden = true), undo ? 8000 : 2500)
  }

  // ------------------------------------------------------------ keyboard

  private columns() {
    const cards = [...this.grid.querySelectorAll<HTMLElement>('.riff-lib-card')]
    if (cards.length < 2) return 1
    const top = cards[0].offsetTop
    const i = cards.findIndex((c) => c.offsetTop !== top)
    return i < 0 ? cards.length : i
  }

  /** Enter: open the highlighted board, or make one named after the search. */
  private async enter() {
    if (this.opening) await this.opening.then(() => new Promise((r) => setTimeout(r)))
    // Typed faster than the boards could be read: finish searching inside them first,
    // so Enter never makes a new board when an existing one mentions the words.
    if (this.terms().length && (this.queue.length || this.working)) {
      await this.idle()
      this.render()
    }
    if (this.active === '+new') void this.commitCreate(this.search.value)
    else if (this.active) this.openBoard(this.active)
  }

  private idle() {
    return new Promise<void>((resolve) => {
      const check = () => (this.queue.length || this.working ? setTimeout(check, 16) : resolve())
      check()
    })
  }

  private onKey(e: KeyboardEvent) {
    e.stopPropagation()
    if (this.renaming || this.creating !== null) return
    const ids = [...this.shown.map((b) => b.name), ...(this.grid.querySelector('.offer') ? ['+new'] : [])]
    const i = this.active ? ids.indexOf(this.active) : -1
    const move = (d: number) => {
      e.preventDefault()
      if (!ids.length) return
      this.setActive(ids[i < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, i + d))])
    }
    const inSearch = document.activeElement === this.search
    const mod = e.metaKey || e.ctrlKey
    if (e.key === 'Escape') {
      e.preventDefault()
      if (!this.menu.hidden) this.hideMenu()
      else if (this.search.value) {
        this.search.value = ''
        this.render()
      } else this.close()
    } else if (e.key === 'ArrowDown') move(this.columns())
    else if (e.key === 'ArrowUp') move(-this.columns())
    else if (e.key === 'ArrowRight' && (!inSearch || this.search.selectionStart === this.search.value.length)) move(1)
    else if (e.key === 'ArrowLeft' && (!inSearch || (this.search.selectionStart === 0 && i > 0))) move(-1)
    else if (e.key === 'Enter') {
      e.preventDefault()
      void this.enter()
    } else if (e.key === 'F2' && this.active && this.active !== '+new') {
      e.preventDefault()
      this.startRename(this.active)
    } else if (mod && e.key.toLowerCase() === 'o') {
      e.preventDefault()
      this.close()
    } else if (mod && e.key === 'Backspace' && this.active && this.active !== '+new') {
      e.preventDefault()
      void this.remove(this.active)
    } else if (!inSearch && e.key.length === 1 && !mod) {
      this.search.focus({ preventScroll: true })
    }
  }
}
