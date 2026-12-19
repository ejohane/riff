import * as Y from 'yjs'
import type { Box } from '../core/geom'

/**
 * A bookmark is a named place on a board: the area you were looking at, and
 * the item you were dived into. Bookmarks live in the board's own document,
 * next to its items, so they are saved in the .riff file, sync to other tabs
 * and are there for an agent too.
 */
export interface Bookmark {
  id: string
  name: string
  /** The item you were dived into (a nested board, document…), or null for the root board. */
  focus: string | null
  /** The area of the board in view, in board coordinates. */
  view: Box
  /** Sort order: lower first. */
  order: number
  created: number
}

/** Prefix for a link that points at a bookmark rather than an item. */
export const BOOKMARK_LINK = 'bookmark:'

const randomId = () => Math.random().toString(36).slice(2, 10)

export class Bookmarks {
  readonly map: Y.Map<Bookmark>

  constructor(readonly doc: Y.Doc) {
    this.map = doc.getMap('bookmarks')
  }

  list(): Bookmark[] {
    return [...this.map.values()].sort((a, b) => a.order - b.order || a.created - b.created)
  }

  get(id: string): Bookmark | undefined {
    return this.map.get(id)
  }

  add(b: Omit<Bookmark, 'id' | 'order' | 'created'> & { id?: string }): Bookmark {
    const all = this.list()
    const bm: Bookmark = {
      id: b.id ?? randomId(),
      name: b.name,
      focus: b.focus,
      view: { ...b.view },
      order: (all[all.length - 1]?.order ?? 0) + 1,
      created: Date.now(),
    }
    this.map.set(bm.id, bm)
    return bm
  }

  rename(id: string, name: string) {
    const b = this.map.get(id)
    if (b && name.trim() && b.name !== name.trim()) this.map.set(id, { ...b, name: name.trim() })
  }

  /** Point an existing bookmark at a new place. */
  update(id: string, patch: Partial<Pick<Bookmark, 'view' | 'focus'>>) {
    const b = this.map.get(id)
    if (b) this.map.set(id, { ...b, ...patch })
  }

  remove(id: string) {
    this.map.delete(id)
  }

  /** A name nobody has used yet: "Launch plan", then "Launch plan 2". */
  uniqueName(base: string) {
    const names = new Set(this.list().map((b) => b.name))
    if (!names.has(base)) return base
    for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`
  }

  onChange(fn: () => void) {
    const h = () => fn()
    this.map.observe(h)
    return () => this.map.unobserve(h)
  }
}
