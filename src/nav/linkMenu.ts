import { itemBox, type Item, type ItemType } from '../core/board'
import { freeSpot } from '../agent/copyItems'
import { itemLink } from '../agent/libraryTools'
import type { LinkMenuUi, LinkPick } from '../doc/shared'
import { searchNearby, type BoardHit } from './everywhere'
import type { Navigator } from './navigator'
import { TYPE_GLYPH } from './finder'
import { TYPE_LABEL, itemPath, itemText, itemTitle, marksFor, matchesQuery, queryTerms, type SearchCache } from './search'
import { seedDocContent } from '../render/items/doc'

interface Row {
  type: ItemType | 'new'
  title: string
  where: string
  /** Null for a document still to be made. */
  href: string | null
}
type Pick = (link: LinkPick, typed: string) => void

const MAX = 8
/** Drawings are not things: a link to one says nothing. */
const linkable = (type: ItemType) => type !== 'arrow' && type !== 'ink'
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * What [[ opens while you write, in a document or in a note: everything on
 * your boards that matches, this board's first among equals, and a new
 * document under that name when there is none. Typing ]] picks the one with
 * exactly that name, or makes it.
 */
export class LinkMenu implements LinkMenuUi {
  readonly el: HTMLDivElement
  private rows: Row[] = []
  private index = 0
  private query = ''
  private from = ''
  private at = { x: 0, y: 0, above: 0 }
  private pick: Pick = () => {}
  private others: BoardHit[] = []
  /** The words `others` answers. */
  private othersFor: string | null = null
  private asked = 0
  private cache: SearchCache = new Map()
  /** ]] was typed after this: nothing to choose any more, only to wait for the answer. Writing goes on meanwhile. */
  private closed = ''

  constructor(private nav: Navigator) {
    const el = (this.el = document.createElement('div'))
    el.className = 'riff-docmenu riff-linkmenu'
    el.dataset.testid = 'link-menu'
    el.setAttribute('role', 'listbox')
    el.setAttribute('aria-label', 'Link to')
    el.hidden = true
    // Keep the caret where it is while clicking.
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    el.addEventListener('mousedown', (e) => e.preventDefault())
    document.body.append(el)
  }

  get isOpen() {
    return !this.el.hidden
  }

  update(query: string, at: { x: number; y: number; above: number }, from: string, pick: Pick) {
    const done = query.indexOf(']]')
    const typed = done < 0 ? '' : `${from} ${query.slice(0, done + 2)}`
    if (done >= 0) {
      if (typed === this.closed) return
      const q = query.slice(0, done).trim()
      this.close()
      this.closed = typed
      if (q) void this.finish(q, query.slice(0, done + 2), from, pick).finally(() => this.closed === typed && (this.closed = ''))
      return
    }
    if (!this.isOpen) {
      this.cache.clear()
      this.othersFor = null
      this.others = []
    }
    const q = query.trim()
    if (q !== this.query || !this.isOpen) this.index = 0
    Object.assign(this, { query: q, at, from, pick })
    this.typed = query
    this.search()
    this.show()
    void this.ask()
  }
  private typed = ''

  close() {
    this.el.hidden = true
    this.asked++
    this.nav.app.boards?.searchDone()
  }

  key(e: KeyboardEvent): boolean {
    if (!this.isOpen) return false
    const n = this.rows.length
    if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) this.index = n ? (this.index + 1) % n : 0
    else if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) this.index = n ? (this.index - 1 + n) % n : 0
    else if (e.key === 'Enter' || e.key === 'Tab') {
      if (!this.rows[this.index]) return false
      this.choose(this.rows[this.index])
      return true
    } else if (e.key === 'Escape') {
      this.close()
      return true
    } else return false
    this.mark()
    return true
  }

  // ---- What it could be

  private async ask() {
    const { boards, boardName } = this.nav.app
    const q = this.query
    if (!boards || !q || this.othersFor === q) return
    const n = ++this.asked
    const r = await boards.search(q, boardName).catch(() => null)
    if (n !== this.asked) return
    this.others = r?.hits ?? []
    this.othersFor = q
    if (!this.isOpen) return
    const had = this.rows[this.index]
    this.search()
    // The highlight stays on what it was on, unless that was only the first in the list.
    const i = this.index && had ? this.rows.findIndex((x) => x.href === had.href && x.title === had.title) : 0
    this.index = Math.max(0, i)
    this.show()
  }

  private row(it: Item): Row {
    const { board, boardName } = this.nav.app
    const path = itemPath(board, it.id).map((p) => itemTitle(board, p))
    return { type: it.type, title: itemTitle(board, it), where: [TYPE_LABEL[it.type], ...(path.length ? [path.join(' › ')] : ['this board'])].join(' · '), href: itemLink(boardName, it.id) }
  }

  private search() {
    this.rows = this.matching(this.query, this.from, this.others)
  }

  private matching(q: string, from: string, others: BoardHit[]): Row[] {
    const { app } = this.nav
    const { board } = app
    if (!q) {
      // Nothing typed yet: what was made or moved to the front last, documents and boards before loose notes.
      const big = (i: Item) => (i.type === 'doc' || i.type === 'board' ? 1 : 0)
      const all = board.all().filter((i) => linkable(i.type) && i.id !== from && itemText(board, i).trim())
      return all.sort((a, b) => big(b) - big(a) || b.z - a.z).slice(0, MAX).map((i) => this.row(i))
    }
    const near = searchNearby(board, q, { focus: null, ...app.viewportCenter() }, this.cache).rest.filter((h) => linkable(h.type) && h.id !== from)
    // A shared thing that is here too is offered once.
    const shared = new Set(near.filter((h) => board.get(h.id)?.thing).map((h) => `${h.type} ${h.title}`))
    // While the other boards still answer, what they said about fewer letters stays only where it fits these.
    const far = others.filter((h) => (q === this.othersFor || others !== this.others || matchesQuery([h.title, h.snippet, h.board, ...h.path].join(' '), q)) && linkable(h.type) && !shared.has(`${h.type} ${h.title}`))
    const all = [
      ...near.map((h) => ({ score: h.score + 15, row: () => this.row(board.get(h.id)!) })),
      ...far.map((h) => ({ score: h.score, row: (): Row => ({ type: h.type, title: h.title, where: h.id ? [TYPE_LABEL[h.type], [h.board, ...h.path].join(' › ')].join(' · ') : 'Board', href: itemLink(h.board, h.id || undefined) }) })),
    ]
    const rows = all.sort((a, b) => b.score - a.score).slice(0, MAX).map((x) => x.row())
    if (!rows.some((r) => same(r.title, q))) rows.push({ type: 'new', title: q, where: 'New document, beside this one', href: null })
    return rows
  }

  /** The thing with exactly this name, or a new document. */
  private async finish(q: string, typed: string, from: string, pick: Pick) {
    const { boards, boardName } = this.nav.app
    const others = (await boards?.search(q, boardName).catch(() => null))?.hits ?? []
    this.cache.clear()
    const rows = this.matching(q, from, others)
    this.put(rows.find((r) => same(r.title, q)) ?? rows[rows.length - 1], typed, from, pick)
  }

  private choose(row: Row) {
    const { typed, from, pick } = this
    this.close()
    this.put(row, typed, from, pick)
  }

  private put(row: Row, typed: string, from: string, pick: Pick) {
    const { board } = this.nav.app
    board.stopCapturing()
    pick({ href: row.href ?? this.make(row.title, from), title: row.title }, typed)
    board.stopCapturing()
  }

  /** A new document called `title`, in a free spot beside the item written in. You stay where you are. */
  private make(title: string, fromId: string) {
    const { board, boardName } = this.nav.app
    const from = board.get(fromId)
    const c = this.nav.app.viewportCenter()
    const box = from ? itemBox(from) : { x: c.x, y: c.y, w: 0, h: 0 }
    const u = from?.s ?? board.ancestors(fromId).find((a) => a.s)?.s ?? 1
    const parentId = board.ancestors(fromId).find((a) => a.type === 'board')?.id ?? null
    const [w, h] = [440 * u, 320 * u]
    const beside = { x: box.x + box.w + 40 * u + w / 2, y: box.y + h / 2 }
    const taken = board.all().filter((i) => (i.parentId ?? null) === parentId && i.type !== 'ink' && i.type !== 'arrow').map(itemBox)
    const at = freeSpot(beside, w, h, taken) ?? beside
    const id = board.create({ type: 'doc', parentId, x: at.x - w / 2, y: at.y - h / 2, w, h, s: u })
    seedDocContent(board.docContent(id)!, title, [], 1)
    return itemLink(boardName, id)
  }

  // ---- Showing it

  private show() {
    const terms = queryTerms(this.query)
    this.el.replaceChildren(
      ...this.rows.map((r, i) => {
        const b = document.createElement('button')
        b.type = 'button'
        b.className = 'riff-docmenu-item riff-linkmenu-item' + (i === this.index ? ' active' : '')
        b.dataset.testid = r.href ? 'link-to' : 'link-new'
        b.setAttribute('role', 'option')
        const g = Object.assign(document.createElement('i'), { className: 'riff-finder-glyph', textContent: r.href ? (TYPE_GLYPH[r.type] ?? '•') : '＋' })
        g.dataset.type = r.href ? r.type : 'add'
        const body = Object.assign(document.createElement('span'), { className: 'riff-finder-body' })
        const t = Object.assign(document.createElement('span'), { className: 'riff-finder-title' })
        let at = 0
        for (const [a, z] of r.href ? marksFor(r.title, terms) : []) {
          t.append(r.title.slice(at, a), Object.assign(document.createElement('mark'), { textContent: r.title.slice(a, z) }))
          at = z
        }
        t.append(r.title.slice(at))
        body.append(t, Object.assign(document.createElement('span'), { className: 'riff-finder-path', textContent: r.where }))
        b.append(g, body)
        b.addEventListener('click', () => this.choose(r))
        b.addEventListener('pointermove', () => {
          if (this.index !== i) {
            this.index = i
            this.mark()
          }
        })
        return b
      }),
    )
    if (!this.query) this.el.append(Object.assign(document.createElement('div'), { className: 'riff-docmenu-empty', textContent: this.nav.app.boards ? 'Type a name to look on all your boards' : 'Type a name to link to' }))
    this.el.hidden = false
    const { offsetHeight: h, offsetWidth: w } = this.el
    let y = this.at.y + 6
    if (y + h > innerHeight - 8) y = Math.max(8, this.at.above - h - 6)
    this.el.style.transform = `translate(${Math.round(Math.min(innerWidth - w - 8, Math.max(8, this.at.x)))}px, ${Math.round(y)}px)`
  }

  private mark() {
    const all = this.el.querySelectorAll('.riff-docmenu-item')
    all.forEach((r, i) => r.classList.toggle('active', i === this.index))
    all[this.index]?.scrollIntoView({ block: 'nearest' })
  }
}
