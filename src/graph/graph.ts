/**
 * The graph under your boards: things, and the connections between them.
 *
 * A thing is anything worth finding or connecting: a note, a document, a
 * labelled shape, a file, a nested board, or a whole root board. Ink and
 * unlabelled shapes are drawings, not things. Connections are read out of what
 * is already on the boards:
 *
 * - `arrow`: an arrow or line joins the two things
 * - `link`: one links to the other ("Link to…")
 * - `mention`: its text has a link to the other (riff://…, or a copied item link)
 * - `name`: its text says the other's name (a document or board, on any board)
 * - `same`: both show the same web page, or the same file
 * - `on`: one sits on (or inside) the other
 * - `also`: it is the same thing, on another board (or twice on one)
 *
 * Nothing here is saved: it is worked out from the boards and always agrees
 * with them. Pure, so it runs the same in the browser, on Riff's server and in tests.
 */
import type { Board, Item } from '../core/board'
import { docMarkdown } from '../agent/docText'
import { RIFF_LINK, itemLink, parseItemLink } from '../agent/libraryTools'
import { itemText, itemTitle } from '../nav/search'

/** A thing, by where it is. An empty `id` is the root board itself. */
export interface Ref {
  board: string
  id: string
}

export interface Thing extends Ref {
  type: Item['type']
  title: string
  /** The start of what it says, beyond its title. */
  text: string
  color?: string
  /** Names of the nested boards and documents it sits inside, outermost first. */
  path: string[]
  /** How many things it connects to. */
  links: number
}

export type Kind = 'arrow' | 'link' | 'mention' | 'same' | 'name' | 'on' | 'also'

export interface Reason {
  kind: Kind
  /** From the thing you asked about to the other (`out`), the other way (`in`), or neither (a plain line, the same page). */
  dir: 'out' | 'in' | 'both'
  /** What an arrow says. */
  label?: string
}

export interface Neighbour {
  thing: Thing
  /** Why they are connected, strongest first. */
  why: Reason[]
}

export interface Around {
  thing: Thing
  near: Neighbour[]
  /** Everything it connects to; `near` can hold fewer. */
  total: number
}

export interface GraphBoard {
  name: string
  board: Board
}

export const refKey = (r: Ref) => `${r.board}\u0000${r.id}`

interface Entry {
  id: string
  type: Item['type']
  title: string
  text: string
  color?: string
  path: string[]
  /** What it says, lower-cased, to find names in. */
  hay: string
  /** The shared thing it is, when it is on several boards. */
  thing?: string
  /** Other things go by this name in their text. */
  name?: string
}
interface Edge {
  from: string
  to: string
  kind: Kind
  both?: boolean
  label?: string
}
/** What one board adds to the graph. Kept until that board changes. */
interface Part {
  /** Whose names its things say, kept while the set of names stays the same: finding them is most of the work. */
  said?: { names: string; by: [string, string[]][] }
  entries: Map<string, Entry>
  edges: Edge[]
  /** Links in text, to any board. An empty board means this one. */
  mentions: { from: string; board: string; to: string }[]
  /** Web pages and files, by address or content hash. */
  shows: { id: string; what: string }[]
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)
const TEXT_MAX = 420

/** The same page is the same page with or without a trailing slash, a hash or tracking tags. */
const pageKey = (url: string): string | null => {
  try {
    const u = new URL(url)
    if (!/^https?:$/.test(u.protocol)) return null
    for (const k of [...u.searchParams.keys()]) if (/^utm_/.test(k)) u.searchParams.delete(k)
    return u.host.replace(/^www\./, '') + u.pathname.replace(/\/+$/, '') + u.search
  } catch {
    return null
  }
}

/** Links to things in a piece of text: riff://board/item, and Riff's own web addresses (?board=…#item=…). */
export const linksIn = (text: string): Ref[] => {
  const out: Ref[] = []
  for (const m of text.matchAll(/(?:riff:\/\/|https?:\/\/)[^\s<>"')\]]+/g)) {
    if (m[0].startsWith(RIFF_LINK)) {
      const r = parseItemLink(m[0].replace(/[.,;:!?]+$/, ''))
      if (r) out.push({ board: r.board, id: r.id ?? '' })
      continue
    }
    if (!/[?&]board=/.test(m[0])) continue
    try {
      const u = new URL(m[0].replace(/&amp;/g, '&').replace(/[.,;:!?]+$/, ''))
      out.push({ board: u.searchParams.get('board') ?? '', id: new URLSearchParams(u.hash.slice(1)).get('item') ?? '' })
    } catch {
      /* not an address after all */
    }
  }
  return out.filter((r) => r.board)
}

/** Names worth spotting in text. Short or stock ones would connect everything to everything. */
const STOCK = new Set(['new board', 'untitled', 'untitled board', 'untitled document', 'board', 'document', 'default', 'notes'])
const nameKey = (title: string): string | undefined => {
  const n = title.toLowerCase().replace(/\s+/g, ' ').trim()
  return n.length >= 5 && n.length <= 60 && !STOCK.has(n) ? n : undefined
}

/** Shapes and free text count once they say something; ink and arrows never do. */
const isThing = (it: Item, text: string) => it.type !== 'ink' && it.type !== 'arrow' && !((it.type === 'shape' || it.type === 'text' || it.type === 'note') && !text.trim())

const readPart = (board: Board): Part => {
  const part: Part = { entries: new Map(), edges: [], mentions: [], shows: [] }
  const all = board.all()
  for (const it of all) {
    const text = it.type === 'arrow' || it.type === 'ink' ? '' : itemText(board, it)
    if (!isThing(it, text)) continue
    const title = itemTitle(board, it)
    // The title is shown on its own: don't say it twice.
    const body = text.trimStart().startsWith(title) ? text.trimStart().slice(title.length) : text
    part.entries.set(it.id, {
      id: it.id,
      type: it.type,
      title: clip(title, 90),
      text: clip(body.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim(), TEXT_MAX),
      ...('color' in it && typeof it.color === 'string' ? { color: it.color } : {}),
      path: [],
      ...(it.thing ? { thing: it.thing } : {}),
      hay: text.toLowerCase().replace(/\s+/g, ' '),
      name: it.type === 'doc' || it.type === 'board' ? nameKey(title) : undefined,
    })
    // A document's links can hide behind other words, so read it as markdown.
    const linked = linksIn(it.type === 'doc' ? docMarkdown(board.docContent(it.id)) : text)
    for (const l of linked) part.mentions.push({ from: it.id, board: l.board, to: l.id })
    if (it.type === 'link' || it.type === 'embed') {
      const page = pageKey(it.url)
      if (page) part.shows.push({ id: it.id, what: 'page ' + page })
    }
    if ('asset' in it && it.asset) part.shows.push({ id: it.id, what: 'file ' + it.asset })
  }
  /** The nearest thing an item sits in: a drawing around it is skipped. '' is the root board. */
  const holder = (it: Item) => board.ancestors(it.id).find((a) => part.entries.has(a.id))?.id ?? ''
  for (const it of all) {
    if (it.type === 'arrow') {
      const { startBind: a, endBind: b } = it
      if (!a || !b || a === b || !part.entries.has(a) || !part.entries.has(b)) continue
      const back = it.startHead !== 'none'
      const fwd = it.endHead !== 'none'
      const [from, to] = back && !fwd ? [b, a] : [a, b]
      const label = it.text?.replace(/\s+/g, ' ').trim()
      part.edges.push({ from, to, kind: 'arrow', both: back === fwd, ...(label ? { label: clip(label, 40) } : {}) })
      continue
    }
    const e = part.entries.get(it.id)
    if (!e) continue
    e.path = board
      .ancestors(it.id)
      .filter((a) => part.entries.has(a.id))
      .map((a) => part.entries.get(a.id)!.title)
      .reverse()
    part.edges.push({ from: it.id, to: holder(it), kind: 'on' })
    if (it.link && part.entries.has(it.link)) part.edges.push({ from: it.id, to: it.link, kind: 'link' })
  }
  return part
}

const RANK: Record<Kind, number> = { also: -1, arrow: 0, link: 1, mention: 2, same: 3, name: 4, on: 5 }

/** The names in `hay`, at word edges, longest first where they start at the same word. */
const namesIn = (hay: string, byFirstWord: Map<string, { name: string; keys: string[] }[]>) => {
  const out = new Set<string>()
  for (const m of hay.matchAll(/[\p{L}\p{N}]+/gu)) {
    for (const n of byFirstWord.get(m[0]) ?? []) {
      const at = m.index - n.name.indexOf(m[0])
      if (at < 0 || !hay.startsWith(n.name, at)) continue
      const after = hay[at + n.name.length]
      if (after && /[\p{L}\p{N}]/u.test(after)) continue
      n.keys.forEach((k) => out.add(k))
      break
    }
  }
  return out
}

export class Graph {
  private parts = new WeakMap<Board, Part>()
  private watched = new WeakSet<Board>()
  private now: { name: string; part: Part }[] = []
  private adj = new Map<string, { to: string; r: Reason }[]>()
  private at = new Map<string, { board: string; e: Entry }>()

  private part(board: Board): Part {
    let p = this.parts.get(board)
    if (!p) {
      this.parts.set(board, (p = readPart(board)))
      if (!this.watched.has(board)) {
        this.watched.add(board)
        // Any change counts, a document's words too.
        board.onContent(() => this.parts.delete(board))
      }
    }
    return p
  }

  /** Take in the boards as they are now. Only boards that changed are read again. */
  update(boards: GraphBoard[]) {
    const next = boards.map((b) => ({ name: b.name, part: this.part(b.board) }))
    if (next.length === this.now.length && next.every((n, i) => n.name === this.now[i].name && n.part === this.now[i].part)) return this
    this.now = next
    this.join()
    return this
  }

  private join() {
    const { at, adj } = this
    at.clear()
    adj.clear()
    const boardNames = new Map(this.now.map((n) => [n.name.toLowerCase(), n.name]))
    const add = (a: string, b: string, kind: Kind, both = false, label?: string) => {
      if (a === b || !at.has(a) || !at.has(b)) return
      const put = (x: string, y: string, dir: Reason['dir']) => {
        const list = adj.get(x)
        const v = { to: y, r: { kind, dir, ...(label ? { label } : {}) } }
        list ? list.push(v) : adj.set(x, [v])
      }
      put(a, b, both ? 'both' : 'out')
      put(b, a, both ? 'both' : 'in')
    }
    const names = new Map<string, string[]>()
    const named = (name: string | undefined, key: string) => {
      if (!name) return
      const l = names.get(name)
      l ? l.push(key) : names.set(name, [key])
    }
    for (const { name, part } of this.now) {
      const key = refKey({ board: name, id: '' })
      at.set(key, { board: name, e: { id: '', type: 'board', title: name, text: '', path: [], hay: '' } })
      named(nameKey(name), key)
      for (const e of part.entries.values()) {
        const k = refKey({ board: name, id: e.id })
        at.set(k, { board: name, e })
        named(e.name, k)
      }
    }
    const byFirstWord = new Map<string, { name: string; keys: string[] }[]>()
    for (const [name, keys] of names) {
      const first = /[\p{L}\p{N}]+/u.exec(name)?.[0]
      if (!first) continue
      const l = byFirstWord.get(first)
      l ? l.push({ name, keys }) : byFirstWord.set(first, [{ name, keys }])
    }
    for (const l of byFirstWord.values()) l.sort((a, b) => b.name.length - a.name.length)
    const nameSet = JSON.stringify([...names])
    const shown = new Map<string, string[]>()
    const placed = new Map<string, string[]>()
    for (const { name, part } of this.now) {
      const key = (id: string) => refKey({ board: name, id })
      for (const e of part.edges) add(key(e.from), key(e.to), e.kind, e.both, e.label)
      for (const m of part.mentions) add(key(m.from), refKey({ board: boardNames.get(m.board.toLowerCase()) ?? m.board, id: m.to }), 'mention')
      for (const s of part.shows) {
        const l = shown.get(s.what)
        l ? l.push(key(s.id)) : shown.set(s.what, [key(s.id)])
      }
      for (const e of part.entries.values()) {
        if (!e.thing) continue
        const l = placed.get(e.thing)
        l ? l.push(key(e.id)) : placed.set(e.thing, [key(e.id)])
      }
      if (part.said?.names !== nameSet) {
        const by: [string, string[]][] = []
        for (const e of part.entries.values()) {
          const said = e.hay && byFirstWord.size ? [...namesIn(e.hay, byFirstWord)] : []
          if (said.length) by.push([e.id, said])
        }
        part.said = { names: nameSet, by }
      }
      for (const [id, said] of part.said.by) {
        const e = part.entries.get(id)!
        const me = key(id)
        for (const k of said) {
          // Two things of the same name don't mention each other, but a root board's name is its own.
          const to = at.get(k)!.e
          if (k !== me && (!to.id || to.title.toLowerCase() !== e.title.toLowerCase())) add(me, k, 'name')
        }
      }
    }
    const each = (keys: string[], kind: Kind) => {
      for (let i = 1; i < Math.min(keys.length, 40); i++) for (let j = 0; j < i; j++) add(keys[j], keys[i], kind, true)
    }
    for (const keys of shown.values()) each(keys, 'same')
    for (const keys of placed.values()) each(keys, 'also')
  }

  get size() {
    let connections = 0
    for (const l of this.adj.values()) connections += l.length
    return { things: this.at.size, connections: connections / 2 }
  }

  has(ref: Ref) {
    return this.at.has(refKey(ref))
  }

  /** Why each neighbour is one, merged per neighbour. */
  private nearKeys(key: string) {
    const out = new Map<string, Reason[]>()
    for (const { to, r } of this.adj.get(key) ?? []) {
      const l = out.get(to)
      if (!l) out.set(to, [r])
      else if (!l.some((x) => x.kind === r.kind && x.dir === r.dir && x.label === r.label)) l.push(r)
    }
    for (const l of out.values()) l.sort((a, b) => RANK[a.kind] - RANK[b.kind])
    return out
  }

  thing(ref: Ref): Thing | null {
    const f = this.at.get(refKey(ref))
    if (!f) return null
    const { e } = f
    return { board: f.board, id: e.id, type: e.type, title: e.title, text: e.text, ...(e.color ? { color: e.color } : {}), path: e.path, links: this.nearKeys(refKey(ref)).size }
  }

  /**
   * A thing and what it connects to, strongest first: what you drew or linked,
   * then what Riff noticed, then what it sits on and what sits on it.
   */
  around(ref: Ref, opts: { limit?: number; from?: number; kinds?: Kind[] } = {}): Around | null {
    const thing = this.thing(ref)
    if (!thing) return null
    const kinds = opts.kinds?.length ? new Set(opts.kinds) : null
    const list = [...this.nearKeys(refKey(ref))]
      .map(([k, why]) => ({ k, why: kinds ? why.filter((w) => kinds.has(w.kind)) : why }))
      .filter((n) => n.why.length)
      // What it sits on comes before what sits on it, so there is always a way up.
      .map((n, i) => ({ ...n, i, rank: RANK[n.why[0].kind] + (n.why[0].kind === 'on' && n.why[0].dir === 'in' ? 1 : 0) }))
    // Among equals, what is itself well connected is more worth seeing.
    const weight = (k: string) => this.adj.get(k)?.length ?? 0
    list.sort((a, b) => a.rank - b.rank || weight(b.k) - weight(a.k) || a.i - b.i)
    // A thing on several boards is one neighbour: the one nearest to hand (this board's, else the first).
    const seen = new Map<string, number>()
    const own = this.at.get(refKey(ref))!.e.thing
    const once: typeof list = []
    for (const n of list) {
      const { e, board } = this.at.get(n.k)!
      if (!e.thing || e.thing === own) {
        once.push(n)
        continue
      }
      const had = seen.get(e.thing)
      if (had === undefined) seen.set(e.thing, once.push(n) - 1)
      else if (board === ref.board && this.at.get(once[had].k)!.board !== ref.board) once[had] = { ...once[had], k: n.k }
    }
    const from = Math.max(0, opts.from ?? 0)
    const near = once.slice(from, from + (opts.limit ?? 14)).map(({ k, why }) => {
      const { board, e } = this.at.get(k)!
      return { thing: this.thing({ board, id: e.id })!, why }
    })
    return { thing, near, total: once.length }
  }

  /** Walk outwards from a thing, for agents: every thing within `steps`, each with how it was reached. */
  walk(ref: Ref, opts: { steps?: number; kinds?: Kind[]; limit?: number } = {}) {
    const start = this.thing(ref)
    if (!start) return null
    const steps = Math.min(4, Math.max(1, opts.steps ?? 1))
    const limit = Math.min(200, Math.max(1, opts.limit ?? 40))
    const seen = new Set([refKey(ref)])
    const found: { step: number; via: Thing; thing: Thing; why: Reason[] }[] = []
    let edge = [start]
    let cut = false
    for (let step = 1; step <= steps && edge.length && !cut; step++) {
      const next: Thing[] = []
      for (const via of edge) {
        // One more than there is room for, so a walk that was cut short says so.
        for (const n of this.around(via, { limit: Infinity, kinds: opts.kinds })!.near) {
          const k = refKey(n.thing)
          if (seen.has(k)) continue
          if (found.length === limit) {
            cut = true
            break
          }
          seen.add(k)
          found.push({ step, via, thing: n.thing, why: n.why })
          next.push(n.thing)
        }
        if (cut) break
      }
      edge = next
    }
    return { start, found, truncated: cut }
  }
}

/** A reason in words, as seen from the thing you are at. */
export const reasonText = (r: Reason): string => {
  if (r.kind === 'arrow') return r.label ?? ''
  if (r.kind === 'also') return 'same thing, also here'
  if (r.kind === 'same') return 'same page or file'
  const words = { link: ['links to', 'linked from'], mention: ['mentions', 'mentioned in'], name: ['mentions', 'mentioned in'], on: ['on', 'holds'] }[r.kind]
  return r.dir === 'in' ? words[1] : words[0]
}

const line = (t: Thing) => ({ board: t.board, ...(t.id ? { id: t.id } : { rootBoard: true }), type: t.type, title: t.title, ...(t.path.length ? { inside: t.path } : {}) })

/** The walk as an agent reads it. */
export const describeWalk = (w: NonNullable<ReturnType<Graph['walk']>>) => ({
  start: { ...line(w.start), ...(w.start.text ? { text: w.start.text } : {}), connections: w.start.links },
  count: w.found.length,
  truncated: w.truncated,
  found: w.found.map((f) => ({
    step: f.step,
    ...line(f.thing),
    ...(f.thing.text ? { text: clip(f.thing.text, 160) } : {}),
    how: f.why.map((r) => (r.kind === 'arrow' ? `arrow ${r.dir === 'out' ? 'to it' : r.dir === 'in' ? 'from it' : 'between them'}${r.label ? `: "${r.label}"` : ''}` : reasonText(r))),
    ...(f.step > 1 ? { via: { board: f.via.board, id: f.via.id, title: f.via.title } } : {}),
    connections: f.thing.links,
    cite: `[${clip(f.thing.title.replace(/[[\]]/g, ''), 60)}](${itemLink(f.thing.board, f.thing.id || undefined)})`,
  })),
})
