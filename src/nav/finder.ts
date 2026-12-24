import { showKeys } from '../mold/settings'
import { MARK_SVG } from '../buddy/buddy'
import { BOOKMARK_LINK, type Bookmark } from './bookmarks'
import type { Navigator } from './navigator'
import { NAV_ICONS } from './navigator'
import { canShare } from '../core/things'
import { itemLink } from '../agent/libraryTools'
import { TYPE_LABEL, itemPath, itemTitle, marksFor, matchesQuery, queryTerms, type SearchCache, type SearchHit } from './search'
import { searchNearby, type BoardHit } from './everywhere'

/** Matches on this board shown before "Show more", when other boards have some too. */
const NEAR_FIRST = 8

export type FinderMode = 'go' | 'places' | 'link' | 'place'

interface Row {
  kind: 'item' | 'bookmark' | 'action'
  id: string
  el: HTMLElement
  run: () => void
  /** Shift+Enter, when it does something else. */
  shift?: () => void
}

export const TYPE_GLYPH: Record<string, string> = {
  board: '▦',
  doc: '¶',
  note: '▤',
  embed: '▶',
  shape: '◇',
  text: 'T',
  arrow: '→',
  bookmark: '★',
}

/** Text with highlighted ranges, built from text nodes so nothing typed is read as HTML. */
const marked = (text: string, marks: [number, number][]) => {
  const span = document.createElement('span')
  let at = 0
  for (const [a, b] of marks) {
    if (a > at) span.append(text.slice(at, a))
    const m = document.createElement('mark')
    m.textContent = text.slice(a, b)
    span.append(m)
    at = b
  }
  span.append(text.slice(at))
  return span
}

/**
 * One place to find your way: type to search all your boards, nearest first;
 * with nothing typed it lists your bookmarks. The same panel picks where an
 * item links to, and which other board to put something on.
 */
export class Finder {
  readonly el: HTMLDivElement
  private panel: HTMLDivElement
  private input: HTMLInputElement
  private heading: HTMLDivElement
  private list: HTMLDivElement
  private footer: HTMLDivElement
  private rows: Row[] = []
  private active = 0
  private renaming: string | null = null
  isOpen = false
  /** Your boards, for picking one to put something on. */
  private boardList: string[] | null = null
  mode: FinderMode = 'go'
  private cache: SearchCache = new Map()
  /** What other boards had for `othersFor`. While a search for newer words is under way the two differ. */
  private others: BoardHit[] = []
  private othersFor = ''
  /** How many other boards there are, once known. */
  private otherBoards = 0
  private asked = 0
  /** Enter was pressed before the other boards answered, with nothing here to go to. */
  private enterWaits = false
  /** The person moved the highlight themselves: keep it where they put it. */
  private picked = false
  private showAllHere = false
  /** ms the last search took, for the proof page. */
  lastSearchMs = 0

  constructor(
    container: HTMLElement,
    private nav: Navigator,
  ) {
    this.el = document.createElement('div')
    this.el.className = 'riff-finder-backdrop'
    this.el.hidden = true
    this.el.dataset.testid = 'finder'
    this.panel = document.createElement('div')
    this.panel.className = 'riff-finder'
    this.panel.setAttribute('role', 'dialog')
    this.heading = document.createElement('div')
    this.heading.className = 'riff-finder-heading'
    const bar = document.createElement('div')
    bar.className = 'riff-finder-bar'
    bar.innerHTML = NAV_ICONS.search
    this.input = document.createElement('input')
    this.input.dataset.testid = 'finder-input'
    this.input.spellcheck = false
    this.input.autocomplete = 'off'
    this.input.setAttribute('aria-label', 'Search')
    bar.append(this.input)
    this.list = document.createElement('div')
    this.list.className = 'riff-finder-list'
    this.list.setAttribute('role', 'listbox')
    this.footer = document.createElement('div')
    this.footer.className = 'riff-finder-footer'
    this.panel.append(this.heading, bar, this.list, this.footer)
    this.el.append(this.panel)
    container.append(this.el)

    this.el.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      if (e.target === this.el) this.close()
    })
    this.el.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true })
    this.input.addEventListener('input', () => {
      this.typed()
    })
    this.panel.addEventListener('keydown', (e) => {
      // Nothing typed here reaches the board's shortcuts.
      e.stopPropagation()
      if (e.target !== this.input && e.key !== 'Escape') return
      if (e.key === 'Escape') {
        e.preventDefault()
        if (this.renaming) {
          this.renaming = null
          this.render()
          this.input.focus()
        } else this.close()
      } else if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
        e.preventDefault()
        this.pick(this.active + 1)
      } else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) {
        e.preventDefault()
        this.pick(this.active - 1)
      } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && this.mode === 'go' && this.nav.app.buddy) {
        // Cmd+Enter: whatever you typed goes to your companion.
        e.preventDefault()
        this.askBuddy()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        // Nothing here yet, but another board may have it: go when they answer.
        if (this.waiting() && !this.picked && !this.rows.some((r) => r.id !== 'ask-buddy')) this.enterWaits = true
        else {
          const r = this.rows[this.active]
          e.shiftKey && r?.shift ? r.shift() : r?.run()
        }
      }
    })
    nav.bookmarks.onChange(() => this.isOpen && !this.renaming && this.render())
    nav.app.board.onChange((c) => {
      for (const id of [...c.added, ...c.updated, ...c.removed]) this.cache.delete(id)
    })
  }

  open(mode: FinderMode, opts: { rename?: string; query?: string } = {}) {
    this.mode = mode
    this.isOpen = true
    // Document text can change without a board change: read it fresh each time.
    this.cache.clear()
    this.el.hidden = false
    this.el.dataset.mode = mode
    this.input.value = opts.query ?? ''
    this.renaming = opts.rename ?? null
    this.others = []
    this.othersFor = ''
    if (mode === 'place') {
      this.boardList = null
      void this.nav.app.boards?.list().then((l) => {
        this.boardList = l.map((b) => b.name).filter((n) => n !== this.nav.app.boardName)
        if (this.isOpen && this.mode === 'place') this.render()
      })
    }
    this.typed()
    if (!this.renaming) {
      this.input.focus({ preventScroll: true })
      this.input.select()
    }
  }

  close() {
    if (!this.isOpen) return
    this.isOpen = false
    this.renaming = null
    this.el.hidden = true
    this.input.blur()
    this.asked++
    this.nav.app.boards?.searchDone()
    this.nav.app.renderer.root.focus({ preventScroll: true })
  }

  toggle(mode: FinderMode) {
    if (this.isOpen && this.mode === mode) this.close()
    else this.open(mode)
  }

  /** The words changed: search here at once, and ask the other boards. */
  private typed() {
    this.active = 0
    this.picked = this.enterWaits = this.showAllHere = false
    this.render()
    void this.askOthers()
  }

  private async askOthers() {
    const { boards, boardName } = this.nav.app
    if (!boards || this.mode === 'place') return
    const q = this.input.value.trim()
    const n = ++this.asked
    const r = await boards.search(q, boardName).catch(() => null)
    if (n !== this.asked || !this.isOpen) return
    this.others = r?.hits ?? []
    this.othersFor = q
    if (r) this.otherBoards = r.boards
    if (this.renaming) return
    const at = this.picked ? this.rows[this.active] : undefined
    this.active = 0
    this.render()
    const i = at ? this.rows.findIndex((x) => x.kind === at.kind && x.id === at.id) : -1
    if (i >= 0) this.setActive(i)
    if (this.enterWaits) {
      this.enterWaits = false
      this.rows[this.active]?.run()
    }
  }

  /** Other boards haven't answered for what is typed now. */
  private waiting() {
    return !!this.nav.app.boards && this.mode !== 'place' && this.othersFor !== this.input.value.trim()
  }

  private pick(i: number) {
    this.picked = true
    this.enterWaits = false
    this.setActive(i)
  }

  private setActive(i: number) {
    if (!this.rows.length) return
    this.active = (i + this.rows.length) % this.rows.length
    this.rows.forEach((r, j) => r.el.classList.toggle('active', j === this.active))
    this.rows[this.active].el.scrollIntoView({ block: 'nearest' })
  }

  /** How much there is to search: items with text, and boards inside this one. */
  private scope() {
    let n = 0
    let boards = 0
    for (const it of this.nav.app.board.all()) {
      if (it.type === 'ink') continue
      n++
      if (it.type === 'board') boards++
    }
    return { n, boards }
  }

  private section(title: string) {
    const h = document.createElement('div')
    h.className = 'riff-finder-section'
    h.textContent = title
    this.list.append(h)
  }

  private addRow(kind: Row['kind'], id: string, build: (el: HTMLElement) => void, run: () => void, shift?: () => void) {
    const el = document.createElement('div')
    el.className = 'riff-finder-row'
    el.dataset.kind = kind
    el.dataset.id = id
    el.dataset.testid = `finder-row`
    el.setAttribute('role', 'option')
    build(el)
    const i = this.rows.length
    el.addEventListener('pointermove', () => i !== this.active && this.pick(i))
    el.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button, input')) return
      run()
    })
    this.rows.push({ kind, id, el, run, shift })
    this.list.append(el)
  }

  private itemRow(h: SearchHit, board?: string) {
    const here =
      board !== undefined && h.id && this.mode !== 'link' && this.nav.app.canShare && canShare(h)
        ? () => {
            this.close()
            void this.nav.putHere(board, h.id)
          }
        : undefined
    this.addRow(
      'item',
      board === undefined ? h.id : `${board}/${h.id}`,
      (el) => {
        if (board !== undefined) el.dataset.board = board
        const g = document.createElement('i')
        g.className = 'riff-finder-glyph'
        g.dataset.type = h.type
        g.textContent = TYPE_GLYPH[h.type] ?? '•'
        const body = document.createElement('div')
        body.className = 'riff-finder-body'
        const t = marked(h.title, h.titleMarks)
        t.className = 'riff-finder-title'
        body.append(t)
        if (h.snippet) {
          const s = marked(h.snippet, h.snippetMarks)
          s.className = 'riff-finder-snippet'
          body.append(s)
        }
        const where = document.createElement('div')
        where.className = 'riff-finder-path'
        where.dataset.testid = 'finder-path'
        where.textContent = board !== undefined && !h.id ? 'Board · in your library' : [TYPE_LABEL[h.type], [board ?? 'Board', ...h.path].join(' › ')].join(' · in ')
        body.append(where)
        el.append(g, body)
        if (here) {
          const b = Object.assign(document.createElement('button'), { className: 'riff-finder-here', textContent: 'Put here too', title: 'The same one on both boards, not a copy (Shift+Enter)' })
          b.dataset.testid = 'put-here'
          b.addEventListener('click', here)
          el.append(b)
        }
      },
      () => {
        if (board === undefined) return this.choose(h.id)
        if (this.mode === 'link') return this.chooseLink(itemLink(board, h.id || undefined), h.title)
        this.close()
        this.nav.goToBoard(board, h.id || undefined)
      },
      here,
    )
  }

  /** The rest of the matches on this board, held back so your other boards aren't pushed out of sight. */
  private moreRow(n: number) {
    this.addRow(
      'action',
      'more-here',
      (el) => {
        el.dataset.testid = 'finder-more'
        const g = Object.assign(document.createElement('i'), { className: 'riff-finder-glyph', textContent: '⋯' })
        const body = document.createElement('div')
        body.className = 'riff-finder-body'
        body.append(Object.assign(document.createElement('span'), { className: 'riff-finder-title', textContent: `Show ${n} more on this board` }))
        el.append(g, body)
      },
      () => {
        const at = this.active
        this.showAllHere = true
        this.render()
        this.pick(at)
        this.input.focus({ preventScroll: true })
      },
    )
  }

  private bookmarkRow(b: Bookmark, query: string) {
    this.addRow(
      'bookmark',
      b.id,
      (el) => {
        const g = document.createElement('i')
        g.className = 'riff-finder-glyph'
        g.dataset.type = 'bookmark'
        g.textContent = TYPE_GLYPH.bookmark
        const body = document.createElement('div')
        body.className = 'riff-finder-body'
        if (this.renaming === b.id) {
          const inp = document.createElement('input')
          inp.className = 'riff-finder-rename'
          inp.dataset.testid = 'bookmark-rename'
          inp.value = b.name
          const done = (save: boolean) => {
            if (save) this.nav.bookmarks.rename(b.id, inp.value)
            this.renaming = null
            this.render()
            this.input.focus({ preventScroll: true })
          }
          inp.addEventListener('keydown', (e) => {
            e.stopPropagation()
            if (e.key === 'Enter') done(true)
            else if (e.key === 'Escape') done(false)
          })
          inp.addEventListener('blur', () => this.renaming === b.id && done(true))
          body.append(inp)
          queueMicrotask(() => {
            inp.focus({ preventScroll: true })
            inp.select()
          })
        } else {
          const t = marked(b.name, query ? marksFor(b.name, queryTerms(query)) : [])
          t.className = 'riff-finder-title'
          body.append(t)
          const where = document.createElement('div')
          where.className = 'riff-finder-path'
          const f = b.focus ? this.nav.app.board.get(b.focus) : undefined
          const path = f ? ['Board', ...itemPath(this.nav.app.board, f.id).map((p) => itemTitle(this.nav.app.board, p)), itemTitle(this.nav.app.board, f)] : ['Board']
          const n = this.nav.bookmarks.list().findIndex((x) => x.id === b.id) + 1
          where.textContent = `Bookmark · ${path.join(' › ')}`
          body.append(where)
          if (n <= 9) {
            const k = document.createElement('kbd')
            k.textContent = showKeys(`Alt+${n}`)
            k.title = `Press ${showKeys(`Alt+${n}`)} to jump here`
            el.append(k)
          }
        }
        el.prepend(g, body)
        if (this.mode !== 'link' && this.renaming !== b.id) {
          const tools = document.createElement('span')
          tools.className = 'riff-finder-tools'
          const ren = document.createElement('button')
          ren.textContent = 'Rename'
          ren.dataset.testid = 'bookmark-rename-btn'
          ren.addEventListener('click', () => {
            this.renaming = b.id
            this.render()
          })
          const upd = document.createElement('button')
          upd.textContent = 'Update'
          upd.title = 'Move this bookmark to what is on screen now'
          upd.addEventListener('click', () => {
            this.nav.bookmarks.update(b.id, { view: this.nav.app.camera.viewportWorld(), focus: this.nav.app.state.focus.peek() })
            this.nav.toast(`${b.name} now points here`)
          })
          const del = document.createElement('button')
          del.textContent = 'Delete'
          del.dataset.testid = 'bookmark-delete'
          del.addEventListener('click', () => this.nav.bookmarks.remove(b.id))
          tools.append(ren, upd, del)
          el.append(tools)
        }
      },
      () => (this.mode === 'link' ? this.chooseLink(BOOKMARK_LINK + b.id) : (this.close(), this.nav.goToBookmark(b.id))),
    )
  }

  /** "Ask the agent": the question leaves the palette and lands in the agent's corner. */
  private buddyRow(q: string) {
    this.addRow(
      'action',
      'ask-buddy',
      (el) => {
        el.dataset.testid = 'finder-ask'
        const g = Object.assign(document.createElement('i'), { className: 'riff-finder-glyph', innerHTML: MARK_SVG })
        g.dataset.type = 'buddy'
        const body = document.createElement('div')
        body.className = 'riff-finder-body'
        body.append(Object.assign(document.createElement('span'), { className: 'riff-finder-title', textContent: q ? `Ask the agent: “${q}”` : 'Ask the agent' }))
        body.append(Object.assign(document.createElement('div'), { className: 'riff-finder-path', textContent: q ? 'It answers in the corner, and can do it for you' : 'Type a question or something to do, then Cmd+Enter' }))
        el.append(g, body)
        el.append(Object.assign(document.createElement('kbd'), { textContent: q ? showKeys('Mod+Enter') : showKeys('Mod+J') }))
      },
      () => this.askBuddy(),
    )
  }

  private askBuddy() {
    const buddy = this.nav.app.buddy
    if (!buddy) return
    const q = this.input.value.trim()
    const from = this.input.getBoundingClientRect()
    this.close()
    if (q) buddy.ask(q, from)
    else buddy.openChat()
  }

  /** Your other boards, to put the selection on one. A name you don't have yet makes that board. */
  private renderBoards(q: string) {
    const items = this.nav.shareable()
    this.heading.textContent = `Also put ${items.length === 1 ? `“${itemTitle(this.nav.app.board, items[0])}”` : `${items.length} items`} on…`
    this.heading.hidden = false
    this.input.placeholder = 'Which board? A new name makes a new one'
    const all = this.boardList ?? []
    const row = (id: string, title: string, sub: string, glyph: string, create: boolean) =>
      this.addRow(
        'action',
        id,
        (el) => {
          el.dataset.testid = create ? 'place-new' : 'place-board'
          const g = Object.assign(document.createElement('i'), { className: 'riff-finder-glyph', textContent: glyph })
          g.dataset.type = create ? 'add' : 'board'
          const body = document.createElement('div')
          body.className = 'riff-finder-body'
          const t = marked(title, create ? [] : marksFor(title, queryTerms(q)))
          t.className = 'riff-finder-title'
          body.append(t)
          if (sub) body.append(Object.assign(document.createElement('div'), { className: 'riff-finder-path', textContent: sub }))
          el.append(g, body)
        },
        () => {
          this.close()
          void this.nav.putOn(create ? q : id, create)
        },
      )
    for (const n of all) if (!q || matchesQuery(n, q)) row(n, n, '', TYPE_GLYPH.board, false)
    if (q && this.boardList && ![...all, this.nav.app.boardName].some((n) => n.toLowerCase() === q.toLowerCase())) row('new-board', `New board “${q}”`, 'Make it and put this there', '＋', true)
    this.footer.innerHTML = '<span>The same one on both boards: a change on one shows on the other</span>'
    this.setActive(Math.min(this.active, this.rows.length - 1))
  }

  private choose(id: string) {
    if (this.mode === 'link') return this.chooseLink(id)
    this.close()
    this.nav.goToItem(id)
  }

  private chooseLink(target: string, name?: string) {
    this.close()
    this.nav.linkSelection(target, name)
  }

  render() {
    const t0 = performance.now()
    const q = this.input.value.trim()
    const app = this.nav.app
    this.list.innerHTML = ''
    this.rows = []
    if (this.mode === 'place') return this.renderBoards(q)
    const { n, boards } = this.scope()
    const sel = app.selectedItems()
    const selIds = new Set(app.board.withDescendants(sel.map((i) => i.id)))
    if (this.mode === 'link') {
      const what = sel.length === 1 ? `“${itemTitle(app.board, sel[0])}”` : `${sel.length} items`
      this.heading.textContent = `Link ${what} to…`
      this.input.placeholder = app.boards ? 'Search all your boards, or for a bookmark' : 'Search for an item, board or bookmark'
    } else {
      this.heading.textContent = ''
      const m = this.otherBoards
      this.input.placeholder = m
        ? `Search this board and your ${m === 1 ? 'other board' : `${m} other boards`}`
        : boards
          ? `Search ${n} items on this board and ${boards} board${boards === 1 ? '' : 's'} inside it`
          : `Search ${n} items on this board`
    }
    this.heading.hidden = !this.heading.textContent

    const bms = this.nav.bookmarks.list().filter((b) => !q || matchesQuery(b.name, q))
    if (!q) {
      if (this.mode !== 'link') {
        this.addRow(
          'action',
          'add-bookmark',
          (el) => {
            el.innerHTML = `<i class="riff-finder-glyph" data-type="add">＋</i><div class="riff-finder-body"><span class="riff-finder-title">Bookmark this view</span><div class="riff-finder-path">Come back to exactly what is on screen now</div></div><kbd>B</kbd>`
          },
          () => {
            const bm = this.nav.addBookmark()
            this.renaming = bm.id
            this.render()
          },
        )
      }
      if (this.mode === 'go' && app.buddy) this.buddyRow('')
      if (bms.length) this.section('Bookmarks')
      for (const b of bms) this.bookmarkRow(b, '')
      if (!bms.length && this.mode !== 'link') {
        const hint = document.createElement('div')
        hint.className = 'riff-finder-empty'
        hint.textContent = `No bookmarks yet. Press B anywhere to bookmark what you are looking at; ${showKeys('Alt+1')} to 9 jump back.`
        this.list.append(hint)
      }
      if (this.mode === 'link') {
        // Boards are the usual place to link to: list them all.
        const all = app.board.all().filter((i) => i.type === 'board' && !selIds.has(i.id))
        if (all.length) this.section('Boards')
        for (const b of all)
          this.itemRow({ id: b.id, type: 'board', title: itemTitle(app.board, b), snippet: '', path: itemPath(app.board, b.id).map((p) => itemTitle(app.board, p)), pathIds: [], score: 0, titleMarks: [], snippetMarks: [] })
      }
    } else {
      const focus = app.state.focus.peek()
      const near = searchNearby(app.board, q, { focus, ...app.viewportCenter() }, this.cache)
      const linkable = (h: SearchHit) => !(this.mode === 'link' && selIds.has(h.id))
      const inside = near.inside.filter(linkable)
      const rest = near.rest.filter(linkable)
      // Until the others answer for these words, keep what still matches from their last answer, so the list doesn't flicker.
      const waiting = this.waiting()
      const others = waiting ? this.others.filter((h) => matchesQuery(`${h.title}\n${h.snippet}`, q)) : this.others
      if (bms.length) this.section('Bookmarks')
      for (const b of bms) this.bookmarkRow(b, q)
      // Nearest first: what you're inside, the rest of this board, then your other boards.
      const total = inside.length + rest.length
      const max = others.length && !this.showAllHere ? NEAR_FIRST : 50
      const f = focus ? app.board.get(focus) : undefined
      const shownInside = inside.slice(0, max)
      const shownRest = rest.slice(0, max - shownInside.length)
      if (shownInside.length) this.section(`In ${f ? itemTitle(app.board, f) : 'here'} · ${inside.length}`)
      for (const h of shownInside) this.itemRow(h)
      if (shownRest.length) this.section(`${f ? 'Elsewhere on this board' : 'On this board'} · ${rest.length}`)
      for (const h of shownRest) this.itemRow(h)
      if (max === NEAR_FIRST && total > max) this.moreRow(Math.min(total, 50) - max)
      if (others.length) this.section('On your other boards')
      for (const h of others) this.itemRow(h, h.board)
      // Commands, yours from ~/.riff included: run them from here too.
      const cmds = this.mode === 'go' ? (app.mold?.findCommands(q) ?? []) : []
      if (cmds.length) this.section('Commands')
      for (const c of cmds)
        this.addRow(
          'action',
          `cmd:${c.id}`,
          (el) => {
            el.dataset.testid = 'finder-command'
            const g = Object.assign(document.createElement('i'), { className: 'riff-finder-glyph', textContent: '›' })
            g.dataset.type = 'command'
            const body = document.createElement('div')
            body.className = 'riff-finder-body'
            body.append(Object.assign(document.createElement('span'), { className: 'riff-finder-title', textContent: c.label }))
            el.append(g, body)
            if (c.keys) el.append(Object.assign(document.createElement('kbd'), { textContent: showKeys(c.keys) }))
          },
          () => {
            this.close()
            c.run()
          },
        )
      const nothing = !total && !others.length && !bms.length && !cmds.length
      if (nothing) {
        const none = document.createElement('div')
        none.className = 'riff-finder-empty'
        none.dataset.testid = 'finder-empty'
        none.textContent = waiting
          ? 'Searching your other boards…'
          : !app.boards
            ? `Nothing on this board or inside it matches “${q}”.`
            : `Nothing on any of your boards matches “${q}”.`
        this.list.append(none)
      }
      // Or ask your companion. With nothing else matching, Enter asks it.
      if (this.mode === 'go' && app.buddy) {
        this.section('Ask')
        this.buddyRow(q)
        if (nothing) this.active = this.rows.length - 1
      }
    }
    this.footer.innerHTML = this.mode === 'link' ? '<span><kbd>↑↓</kbd> choose</span><span><kbd>Enter</kbd> link</span><span><kbd>Esc</kbd> cancel</span>' : '<span><kbd>↑↓</kbd> choose</span><span><kbd>Enter</kbd> go</span><span><kbd>⌥←</kbd> back</span><span><kbd>Esc</kbd> close</span>'
    if (this.renaming) this.active = Math.max(0, this.rows.findIndex((r) => r.id === this.renaming))
    this.setActive(Math.min(this.active, this.rows.length - 1))
    this.lastSearchMs = performance.now() - t0
  }
}
