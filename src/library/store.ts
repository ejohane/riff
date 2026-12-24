/**
 * The library: every root board you have, wherever it is kept.
 *
 * - In a Riff that shares its boards (the dev server, `npm start`), boards are
 *   files in the boards folder and the server lists, creates, renames and
 *   deletes them. The browser also keeps its own copy of each board it opened.
 * - In a plain static copy of the app, boards live only in the browser
 *   (IndexedDB), and the library is the list of those.
 *
 * Either way the browser remembers when you last opened and edited each board,
 * which is what "recent" means.
 */
import * as Y from 'yjs'
import { IndexeddbPersistence } from 'y-indexeddb'
import { Board } from '../core/board'
import { byRelevance, searchOtherBoards, type BoardHit, type OtherBoard } from '../nav/everywhere'
import { Graph, type Around, type Backlinks, type Ref } from '../graph/graph'
import { rememberName } from '../core/names'
import type { ThingQuery, ThingRow } from '../apps/things'
import { checkBoardName } from './names'
import { viaParam } from '../sync/via'

export const IDB_PREFIX = 'riff:'

export interface BoardEntry {
  name: string
  /** Last edited (ms since 1970), 0 when not known. */
  edited: number
  /** Last opened in this browser, 0 when never. */
  opened: number
  /** Browser tabs (anywhere) that have it open right now. Only known when Riff shares its boards. */
  openViews: number
}

export interface Removed {
  name: string
  undo: () => Promise<void>
}

/** What tabs tell each other when a board is renamed or deleted. */
export type LibraryEvent = { event: 'renamed'; from: string; to: string } | { event: 'deleted'; name: string } | { event: 'changed' }

// ---------------------------------------------------------------- recent: when you opened and edited boards

const RECENT_KEY = 'riff:library'
type Recent = Record<string, { opened?: number; edited?: number }>

const readRecent = (): Recent => {
  try {
    return JSON.parse(localStorage.getItem(RECENT_KEY) ?? '{}') ?? {}
  } catch {
    return {}
  }
}
const writeRecent = (r: Recent) => {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(r))
  } catch {
    /* private mode, full: recent order is a nicety */
  }
}
export const touchBoard = (name: string, what: 'opened' | 'edited', at = Date.now()) => {
  const r = readRecent()
  r[name] = { ...r[name], [what]: at }
  writeRecent(r)
}
const moveRecent = (from: string, to: string | null) => {
  const r = readRecent()
  const e = r[from]
  delete r[from]
  if (to && e) r[to] = e
  writeRecent(r)
}

/** The board you opened most recently in this browser, if any. */
export const lastOpenedBoard = (): string | null => {
  let best: string | null = null
  let at = 0
  for (const [n, e] of Object.entries(readRecent())) if ((e.opened ?? 0) > at) (best = n), (at = e.opened ?? 0)
  return best
}

// ---------------------------------------------------------------- the browser's own copies

/**
 * Copies being deleted. Until the delete goes through, opening one would only
 * wait for it and then make a new, empty copy, so they count as gone already.
 */
const deleting = new Set<string>()

/** Boards this browser has a copy of. */
export const localNames = async (): Promise<string[]> => {
  const dbs = (indexedDB as any).databases ? await indexedDB.databases().catch(() => [] as IDBDatabaseInfo[]) : null
  const names = dbs ? dbs.map((d) => d.name ?? '').filter((n) => n.startsWith(IDB_PREFIX)).map((n) => n.slice(IDB_PREFIX.length)) : Object.keys(readRecent())
  return names.filter((n) => !deleting.has(n))
}

export const readLocal = async (name: string): Promise<Uint8Array | null> => {
  if (!(await localNames()).includes(name)) return null
  const doc = new Y.Doc()
  const p = new IndexeddbPersistence(IDB_PREFIX + name, doc)
  await p.whenSynced
  const bytes = Y.encodeStateAsUpdate(doc)
  await p.destroy()
  doc.destroy()
  return bytes
}

export const writeLocal = async (name: string, bytes: Uint8Array) => {
  deleting.delete(name)
  const doc = new Y.Doc()
  Y.applyUpdate(doc, bytes)
  // Opening stores the whole document first thing.
  const p = new IndexeddbPersistence(IDB_PREFIX + name, doc)
  await p.whenSynced
  await p.destroy()
  doc.destroy()
}

/**
 * Delete this browser's copy. A tab that still has the board open holds the
 * database: it goes as soon as that tab lets go, so don't wait for it.
 */
export const deleteLocal = (name: string) =>
  new Promise<void>((resolve) => {
    deleting.add(name)
    const req = indexedDB.deleteDatabase(IDB_PREFIX + name)
    req.onsuccess = req.onerror = () => {
      deleting.delete(name)
      resolve()
    }
    req.onblocked = () => resolve()
  })

const emptyBoardBytes = () => {
  const b = new Board()
  b.doc.getMap('meta').set('created', Date.now())
  return b.encode()
}

// ---------------------------------------------------------------- the library

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('riff-library') : null
const listeners = new Set<(e: LibraryEvent) => void>()
channel?.addEventListener('message', (m) => listeners.forEach((l) => l(m.data)))
/** Hear about renames and deletes made here or in any other tab of this browser. */
export const onLibraryEvent = (fn: (e: LibraryEvent) => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
const announce = (e: LibraryEvent) => {
  channel?.postMessage(e)
  listeners.forEach((l) => l(e))
}

/** Where a thing that is on several boards is. */
export interface Place {
  board: string
  id: string
  /** The nested boards it is inside. */
  path: string[]
}

export class LibraryStoreError extends Error {}

export class Library {
  constructor(readonly hosted: boolean) {}

  private async server<T>(body?: Record<string, unknown>, path = ''): Promise<T> {
    const r = await fetch(`/riff/library${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' })
    const out = await r.json().catch(() => ({ error: `Riff answered ${r.status}.` }))
    if (!r.ok) throw new LibraryStoreError(out.error ?? `Riff answered ${r.status}.`)
    return out as T
  }

  async list(): Promise<BoardEntry[]> {
    const recent = readRecent()
    const out = new Map<string, BoardEntry>()
    const add = (name: string, edited = 0, openViews = 0) => {
      const r = recent[name] ?? {}
      const prev = out.get(name)
      out.set(name, { name, edited: Math.max(edited, r.edited ?? 0, prev?.edited ?? 0), opened: r.opened ?? 0, openViews: Math.max(openViews, prev?.openViews ?? 0) })
    }
    if (this.hosted) {
      // Riff stopped: the browser's own copies are still worth listing.
      const r = await this.server<{ boards: { name: string; modified: number; openViews: number }[] }>().catch(() => null)
      for (const b of r?.boards ?? []) add(b.name, b.modified, b.openViews)
    }
    // Boards only this browser has (made before Riff shared boards, or in a static copy).
    for (const n of await localNames()) add(n)
    return [...out.values()].sort((a, b) => recency(b) - recency(a) || a.name.localeCompare(b.name))
  }

  /** The board's whole content, for its preview. */
  async bytes(name: string): Promise<Uint8Array | null> {
    if (this.hosted) {
      const r = await fetch(`/riff/library/board?name=${encodeURIComponent(name)}`, { cache: 'no-store' })
      if (r.ok) return new Uint8Array(await r.arrayBuffer())
    }
    return readLocal(name)
  }

  /** Boards read from this browser's own copies while a search is open. */
  private copies = new Map<string, Promise<OtherBoard | null>>()

  private copy(name: string) {
    let c = this.copies.get(name)
    if (!c) {
      c = readLocal(name)
        .then((bytes) => {
          if (!bytes) return null
          const board = new Board()
          board.load(bytes)
          return { name, board, modified: readRecent()[name]?.edited ?? 0, cache: new Map() }
        })
        .catch(() => null)
      this.copies.set(name, c)
    }
    return c
  }

  /**
   * Search every board except the one you are on. With nothing to search for
   * it only gets the boards ready, and says how many there are.
   */
  async search(query: string, except: string): Promise<{ boards: number; hits: BoardHit[] }> {
    // Riff stopped: the browser's own copies can still be searched.
    const there = this.hosted
      ? await this.server<{ boards: string[]; hits: BoardHit[] }>(undefined, `/search?${new URLSearchParams({ q: query, except })}`).catch(() => null)
      : null
    const known = new Set([except, ...(there?.boards ?? [])])
    const here = (await Promise.all((await localNames()).filter((n) => !known.has(n)).map((n) => this.copy(n)))).filter((b) => b !== null)
    return {
      boards: (there?.boards.length ?? 0) + here.length,
      hits: [...(there?.hits ?? []), ...searchOtherBoards(here, query)].sort(byRelevance).slice(0, 30),
    }
  }

  /** The search closed: let go of the boards it read, so the next one reads them fresh. */
  searchDone() {
    this.copies.clear()
  }

  private graph = new Graph()

  /**
   * What these things connect to, on every board. Riff's server knows them
   * all; without it, the browser's own copies are read.
   */
  async around(refs: Ref[], here: { name: string; board: Board }, limit: number, from = 0): Promise<(Around | null)[]> {
    if (this.hosted) {
      const r = await this.server<{ around: (Around | null)[] }>(undefined, `/graph?${new URLSearchParams({ refs: JSON.stringify(refs.map((x) => [x.board, x.id])), limit: String(limit), from: String(from) })}`).catch(() => null)
      if (r) return r.around
    }
    const graph = await this.localGraph(here)
    return refs.map((r) => graph.around(r, { limit, from }))
  }

  private async localGraph(here: { name: string; board: Board }) {
    const others = (await Promise.all((await localNames()).filter((n) => n !== here.name).map((n) => this.copy(n)))).filter((b) => b !== null)
    return this.graph.update([here, ...others])
  }

  /** What links to a thing, from any board. */
  async linksTo(ref: Ref, here: { name: string; board: Board }): Promise<Backlinks> {
    const r = this.hosted ? await this.server<Backlinks>(undefined, `/links?${new URLSearchParams({ board: ref.board, id: ref.id })}`).catch(() => null) : null
    return r ?? (await this.localGraph(here)).backlinks(ref)
  }

  /** How many things link to each item on the board you are on, for those that have any. */
  async linkCounts(here: { name: string; board: Board }): Promise<Record<string, number>> {
    const r = this.hosted ? await this.server<{ counts: Record<string, number> }>(undefined, `/links?${new URLSearchParams({ board: here.name })}`).catch(() => null) : null
    return r?.counts ?? (await this.localGraph(here)).linkedOn(here.name)
  }

  /** Every place each of these shared things is. */
  async places(things: string[]): Promise<Record<string, Place[]>> {
    return (await this.server<{ places: Record<string, Place[]> }>(undefined, `/places?${new URLSearchParams({ things: things.join() })}`)).places
  }

  /** The things on every board but one that an app's query asks for. */
  async things(q: ThingQuery, except: string): Promise<ThingRow[]> {
    return (await this.server<{ things: ThingRow[] }>(undefined, `/things?${new URLSearchParams({ q: JSON.stringify(q), except })}`)).things
  }

  /** Put documents, notes and apps on another board too: the same things, not copies. `already`: those that were there. */
  place(from: string, ids: string[], to: string): Promise<{ top: string[]; already: Record<string, string> }> {
    return this.server({ op: 'place', from, ids, to })
  }

  private async taken(name: string, except?: string) {
    const n = name.toLowerCase()
    return (await this.list()).some((b) => b.name.toLowerCase() === n && b.name !== except)
  }

  private check(raw: string) {
    const c = checkBoardName(raw)
    if (!c.ok) throw new LibraryStoreError(c.error)
    return c.name
  }

  async create(raw: string): Promise<string> {
    let name = this.check(raw)
    if (await this.taken(name)) throw new LibraryStoreError(`There is already a board called "${name}".`)
    if (this.hosted) name = (await this.server<{ name: string }>({ op: 'create', name })).name
    else await writeLocal(name, emptyBoardBytes())
    touchBoard(name, 'edited')
    announce({ event: 'changed' })
    return name
  }

  async rename(from: string, raw: string): Promise<string> {
    const to = this.check(raw)
    if (to === from) return to
    if (to.toLowerCase() !== from.toLowerCase() && (await this.taken(to, from))) throw new LibraryStoreError(`There is already a board called "${to}".`)
    if (this.hosted) await this.server({ op: 'rename', name: from, to })
    // The browser's copy moves with it, so it never brings the old name back.
    const bytes = await readLocal(from)
    if (bytes) {
      const doc = new Y.Doc()
      Y.applyUpdate(doc, bytes)
      if (!this.hosted) rememberName(doc, from)
      await writeLocal(to, Y.encodeStateAsUpdate(doc))
      doc.destroy()
      await deleteLocal(from)
    }
    moveRecent(from, to)
    announce({ event: 'renamed', from, to })
    return to
  }

  async remove(name: string): Promise<Removed> {
    const bytes = await readLocal(name)
    const recent = readRecent()[name]
    const { trashId } = this.hosted ? await this.server<{ trashId: string | null }>({ op: 'delete', name }) : { trashId: null }
    await deleteLocal(name)
    moveRecent(name, null)
    announce({ event: 'deleted', name })
    return {
      name,
      undo: async () => {
        if (trashId) await this.server({ op: 'restore', trashId, name })
        else if (bytes) await writeLocal(name, bytes)
        if (recent) {
          const r = readRecent()
          r[name] = recent
          writeRecent(r)
        }
        announce({ event: 'changed' })
      },
    }
  }
}

export const recency = (b: BoardEntry) => Math.max(b.edited, b.opened)

export const boardUrl = (name: string) => `${location.pathname}?board=${encodeURIComponent(name)}${viaParam()}`
export const libraryUrl = () => `${location.pathname}?library${viaParam()}`
