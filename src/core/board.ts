import type { TextRun } from './richText'
import * as Y from 'yjs'
import type { Box, Vec } from './geom'
import { arrowFrame, arrowGeometry, resolveArrow, type ArrowHead, type ArrowRoute, type BindTarget, type ShapeKind } from './arrows'
import { frameAABB } from './rotation'
// Riff's own sticky note is defined like any extension's item type.
import '../items/note'
import '../items/app'

export type ItemType = 'ink' | 'shape' | 'arrow' | 'text' | 'note' | 'embed' | 'doc' | 'board' | 'image' | 'pdf' | 'media' | 'file' | 'link' | 'custom' | 'app'

export interface ItemBase {
  id: string
  type: ItemType
  x: number
  y: number
  w: number
  h: number
  /** Stacking order. Every item, ink and embeds included, shares this one order. */
  z: number
  /** Rotation in radians about the frame's centre. */
  rot?: number
  /** Locked items can't be selected by clicking or brushing, so backgrounds stay put. */
  locked?: boolean
  /** Items sharing a group id are selected and moved together. */
  groupId?: string | null
  /**
   * The item this one belongs to: ink and notes made while dived into a
   * document, embed or board belong to it and travel with it.
   */
  parentId?: string | null
  /**
   * Content scale for box-like items (notes, documents, embeds, boards): the
   * content is laid out at w/s by h/s CSS pixels and scaled by s. Items made
   * while zoomed far in get a small s, so they read normally at that zoom.
   */
  s?: number
  /**
   * Where this item links to: another item's id, or `bookmark:<id>`.
   * Following the link takes you there, through any nested boards.
   */
  link?: string | null
}

export type Dash = 'solid' | 'dashed' | 'dotted'
export type Align = 'start' | 'middle' | 'end'

export interface InkItem extends ItemBase {
  type: 'ink'
  /** Flat [x, y, pressure, ...] relative to the item origin. */
  points: number[]
  color: string
  size: number
  /** True when the input had no real pressure (mouse, trackpad). */
  simulatePressure: boolean
  /** Highlighter strokes: wide, flat, translucent. */
  highlight?: boolean
}

export type FillStyle = 'none' | 'tint' | 'solid'

export interface ShapeItem extends ItemBase {
  type: 'shape'
  kind: ShapeKind
  color: string
  fill: FillStyle
  /** Label inside the shape; wraps to the shape's width. */
  text: string
  /** Formatting for `text` (bold, italic…); see core/richText. Ignored unless its characters are exactly `text`. */
  runs?: TextRun[] | null
  /** Outline width. */
  size?: number
  dash?: Dash
  fontSize?: number
  align?: Align
}

export type { ArrowHead, ArrowRoute }

/**
 * A straight arrow or line. `start` and `end` are where the user put the
 * ends; an end bound to a shape follows that shape. `a` and `b` are the
 * resolved, visible end points (clipped to the bound shapes' outlines), kept
 * in sync by the board whenever a bound shape moves.
 */
export interface ArrowItem extends ItemBase {
  type: 'arrow'
  start: Vec
  end: Vec
  startBind: string | null
  endBind: string | null
  a: Vec
  b: Vec
  startHead: ArrowHead
  endHead: ArrowHead
  color: string
  size: number
  text: string
  /** Formatting for `text` (bold, italic…); see core/richText. Ignored unless its characters are exactly `text`. */
  runs?: TextRun[] | null
  route?: ArrowRoute
  /** Curve: sideways offset of the middle. Elbow: offset of the middle segment. */
  bend?: number
  /** Elbow arrows: axis of the first and last segments (set when resolving). */
  axis?: 'x' | 'y'
  dash?: Dash
  fontSize?: number
}

export interface TextItem extends ItemBase {
  type: 'text'
  text: string
  /** Formatting for `text` (bold, italic…); see core/richText. Ignored unless its characters are exactly `text`. */
  runs?: TextRun[] | null
  color: string
  fontSize: number
  align?: Align
  /** Set once the text has been resized: it then wraps at its width. */
  wrap?: boolean
}

export interface NoteItem extends ItemBase {
  type: 'note'
  text: string
  /** Formatting for `text` (bold, italic…); see core/richText. Ignored unless its characters are exactly `text`. */
  runs?: TextRun[] | null
  color: string
}

export interface EmbedItem extends ItemBase {
  type: 'embed'
  url: string
  title: string
}

export interface DocItem extends ItemBase {
  type: 'doc'
  /** Rich text lives in a Y.XmlFragment under the item's `content` key. */
  /** The name given from the breadcrumb. Without one, a document goes by its first line. */
  title?: string
}

/** A board inside the board: a titled area that holds its own items. */
export interface BoardItem extends ItemBase {
  type: 'board'
  /** The board's name, shown in its title bar and in the breadcrumb. */
  text: string
  color: string
}

/**
 * Things pasted or dropped onto a board. Their bytes live in the board's
 * asset store (see core/assets.ts) under `asset`, so a board file carries
 * everything on it and works offline.
 */
export interface ImageItem extends ItemBase {
  type: 'image'
  /** Asset id of the image bytes. Missing when the image is only a web address. */
  asset?: string
  /** A web address for the image, when it was pasted as a link to an image. */
  src?: string
  name: string
  mime: string
}

/** A PDF: every page, top to bottom, so you can zoom into any page and mark it up. */
export interface PdfItem extends ItemBase {
  type: 'pdf'
  asset: string
  name: string
  pages?: number
}

/** A video or audio file that plays on the board. */
export interface MediaItem extends ItemBase {
  type: 'media'
  asset: string
  name: string
  mime: string
}

/** Any other file: a card with its name and size that downloads it. */
export interface FileItem extends ItemBase {
  type: 'file'
  asset: string
  name: string
  mime: string
  bytes: number
}

/** A link card: a web page shown as its title, summary and preview picture. */
export interface LinkItem extends ItemBase {
  type: 'link'
  url: string
  title: string
  description?: string
  site?: string
  /** Preview picture and icon, as web addresses. */
  image?: string
  icon?: string
  /** False when the site refuses to be shown inside another page. */
  embeddable?: boolean
}

/**
 * An item whose type comes from an extension in ~/.riff/extensions
 * (see core/itemTypes.ts). Without the extension it shows as a placeholder
 * and keeps its data.
 */
export interface CustomItem extends ItemBase {
  type: 'custom'
  /** The extension's item type name, e.g. "counter". */
  custom: string
  /** Whatever the type keeps: plain JSON. */
  data: Record<string, unknown>
}

/**
 * A small app living on the board: its HTML and its state are saved inside
 * the board file, so it travels with the board. It runs in a locked-down
 * frame (no network, no access to Riff or the page) and keeps its data with
 * riff.setState. Usually an agent makes it: a kanban, a timeline, a poll.
 */
export interface AppItem extends ItemBase {
  type: 'app'
  title: string
  html: string
  state: Record<string, unknown>
}

export type Item = InkItem | ShapeItem | ArrowItem | TextItem | NoteItem | EmbedItem | DocItem | BoardItem | ImageItem | PdfItem | MediaItem | FileItem | LinkItem | CustomItem | AppItem

/** What a nested board's type was called before "board" became the only noun. Read as 'board'. */
export const LEGACY_BOARD_TYPE = 'frame'


type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never
export type NewItem = DistributiveOmit<Item, 'id' | 'z'> & { id?: string; z?: number }

export interface BoardChange {
  added: Set<string>
  updated: Set<string>
  removed: Set<string>
  local: boolean
}

export const LOCAL_ORIGIN = Symbol('riff-local')

/** Room a nested board keeps around what belongs to it, in its own units (its title bar is 40 high). */
const BOARD_PAD = 24
const BOARD_PAD_TOP = 56
const GEOMETRY_KEYS = new Set(['x', 'y', 'w', 'h', 'rot', 'kind', 'start', 'end', 'startBind', 'endBind', 'route', 'bend'])

const randomId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('')
}

/** Axis-aligned world bounds, rotation included. */
export const itemBox = (i: ItemBase): Box => frameAABB(i)

/**
 * The board document. Yjs is the source of truth: it gives us undo, a compact
 * binary format for saving to disk, and multiplayer later without changing the
 * model. Reads go through a snapshot cache so the renderer never walks Yjs
 * structures on hot paths.
 */
export class Board {
  readonly doc: Y.Doc
  readonly items: Y.Map<Y.Map<unknown>>
  readonly undo: Y.UndoManager
  private cache = new Map<string, Item>()
  private listeners = new Set<(c: BoardChange) => void>()
  private _maxZ = 0
  /** New items without an explicit parent belong to this item (the one dived into). */
  defaultParent: string | null = null

  constructor(doc = new Y.Doc()) {
    this.doc = doc
    this.items = doc.getMap('items')
    this.undo = new Y.UndoManager(this.items, {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
      captureTimeout: 400,
    })
    this.items.observeDeep((events, txn) => this.onDeep(events, txn))
    this.items.forEach((_, id) => this.trackZ(id))
  }

  private trackZ(id: string) {
    const z = this.items.get(id)?.get('z')
    if (typeof z === 'number' && z > this._maxZ) this._maxZ = z
  }

  private onDeep(events: Y.YEvent<any>[], txn: Y.Transaction) {
    const change: BoardChange = {
      added: new Set(),
      updated: new Set(),
      removed: new Set(),
      local: txn.origin === LOCAL_ORIGIN,
    }
    for (const e of events) {
      if (e.target === this.items) {
        for (const [key, info] of e.changes.keys) {
          if (info.action === 'add') change.added.add(key)
          else if (info.action === 'delete') change.removed.add(key)
          else change.updated.add(key)
        }
      } else {
        const id = e.path[0] as string
        // Edits inside a document's rich text don't change the item's frame.
        if (e.path.length > 1) continue
        change.updated.add(id)
      }
    }
    for (const id of change.removed) {
      this.cache.delete(id)
      change.added.delete(id)
      change.updated.delete(id)
    }
    for (const id of change.added) {
      this.cache.delete(id)
      change.updated.delete(id)
      this.trackZ(id)
    }
    for (const id of change.updated) {
      this.cache.delete(id)
      this.trackZ(id)
    }
    if (!change.added.size && !change.updated.size && !change.removed.size) return
    for (const l of this.listeners) l(change)
  }

  onChange(fn: (c: BoardChange) => void) {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  get maxZ() {
    return this._maxZ
  }

  get size() {
    return this.items.size
  }

  ids(): string[] {
    return Array.from(this.items.keys())
  }

  has(id: string) {
    return this.items.has(id)
  }

  get(id: string): Item | undefined {
    let item = this.cache.get(id)
    if (item) return item
    const m = this.items.get(id)
    if (!m) return undefined
    const obj: Record<string, unknown> = { id }
    m.forEach((v, k) => {
      if (k !== 'content') obj[k] = v
    })
    // Boards saved before the rename call a nested board a "frame".
    if (obj.type === LEGACY_BOARD_TYPE) obj.type = 'board'
    item = obj as unknown as Item
    this.cache.set(id, item)
    return item
  }

  /** The ids given plus everything that belongs to them, at any depth. */
  withDescendants(ids: Iterable<string>): string[] {
    const out = new Set(ids)
    const kids = new Map<string, string[]>()
    for (const it of this.all()) {
      if (!it.parentId) continue
      let k = kids.get(it.parentId)
      if (!k) kids.set(it.parentId, (k = []))
      k.push(it.id)
    }
    const stack = [...out]
    while (stack.length) {
      for (const c of kids.get(stack.pop()!) ?? []) {
        if (!out.has(c)) {
          out.add(c)
          stack.push(c)
        }
      }
    }
    return [...out]
  }

  /** Parent chain from the nearest parent outwards. */
  ancestors(id: string): Item[] {
    const out: Item[] = []
    const seen = new Set<string>([id])
    let p = this.get(id)?.parentId
    while (p && !seen.has(p)) {
      const it = this.get(p)
      if (!it) break
      out.push(it)
      seen.add(p)
      p = it.parentId
    }
    return out
  }

  all(): Item[] {
    return this.ids().map((id) => this.get(id)!)
  }

  /** The rich-text fragment for a document item. */
  docContent(id: string): Y.XmlFragment | undefined {
    return this.items.get(id)?.get('content') as Y.XmlFragment | undefined
  }

  private depth = 0
  /** Items whose frame changed in the current transaction; arrows bound to them need re-resolving. */
  private moved = new Set<string>()
  /** Items made, moved or adopted in the current transaction; the boards they belong to may need to grow. */
  private placed = new Set<string>()

  transact(fn: () => void, origin: unknown = LOCAL_ORIGIN) {
    this.depth++
    try {
      this.doc.transact(() => {
        fn()
        if (this.depth === 1 && this.moved.size) this.flushArrows()
        if (this.depth === 1 && this.placed.size) this.growBoards()
      }, origin)
    } finally {
      this.depth--
    }
  }

  private bindTarget(id: string | null): BindTarget | undefined {
    if (!id) return undefined
    const t = this.get(id)
    if (!t || t.type === 'arrow' || t.type === 'ink') return undefined
    return t as BindTarget
  }

  /** Recompute an arrow's visible ends and frame from its raw ends and bindings. */
  resolveArrowItem(id: string) {
    const ar = this.get(id) as ArrowItem | undefined
    const m = this.items.get(id)
    if (!ar || ar.type !== 'arrow' || !m) return
    let { start, end, startBind, endBind } = ar
    const startTarget = this.bindTarget(startBind)
    const endTarget = this.bindTarget(endBind)
    // A bound shape was deleted: keep the arrow where it was, unbound.
    if (startBind && !startTarget) {
      start = ar.a
      startBind = null
      m.set('start', start)
      m.set('startBind', null)
    }
    if (endBind && !endTarget) {
      end = ar.b
      endBind = null
      m.set('end', end)
      m.set('endBind', null)
    }
    const route = ar.route ?? 'straight'
    const bend = ar.bend ?? 0
    const { a, b, axis } = resolveArrow({ start, end, startTarget, endTarget, route, bend })
    const f = arrowFrame(arrowGeometry({ a, b, route, bend, axis }).samples)
    if (ar.a?.x !== a.x || ar.a?.y !== a.y) m.set('a', a)
    if (ar.b?.x !== b.x || ar.b?.y !== b.y) m.set('b', b)
    if (route === 'elbow' && ar.axis !== axis) m.set('axis', axis)
    for (const k of ['x', 'y', 'w', 'h'] as const) if (m.get(k) !== f[k]) m.set(k, f[k])
    this.cache.delete(id)
  }

  private flushArrows() {
    const moved = this.moved
    this.moved = new Set()
    for (const id of this.items.keys()) {
      const it = this.get(id)
      if (it?.type !== 'arrow') continue
      if (moved.has(id) || (it.startBind && moved.has(it.startBind)) || (it.endBind && moved.has(it.endBind))) {
        this.resolveArrowItem(id)
        this.placed.add(id)
      }
    }
  }

  /**
   * A nested board is infinite from the inside: whatever belongs to it stays
   * inside its box, so when something is made or moved past its edge, the
   * board (and every board around it) grows to hold it, in the same step.
   */
  private growBoards() {
    const placed = this.placed
    this.placed = new Set()
    const grow = new Map<string, Box>()
    for (const id of placed) {
      const it = this.get(id)
      if (!it?.parentId) continue
      let inner = itemBox(it)
      for (const a of this.ancestors(id)) {
        if (a.type !== 'board') break
        const k = a.s ?? 1
        const cur = grow.get(a.id) ?? { x: a.x, y: a.y, w: a.w, h: a.h }
        const pad = BOARD_PAD * k
        // Only an edge something crosses moves, and then with room to spare, so its own coordinates rarely shift.
        const x0 = inner.x < cur.x ? inner.x - pad : cur.x
        const y0 = inner.y < cur.y ? inner.y - BOARD_PAD_TOP * k : cur.y
        const x1 = inner.x + inner.w > cur.x + cur.w ? inner.x + inner.w + pad : cur.x + cur.w
        const y1 = inner.y + inner.h > cur.y + cur.h ? inner.y + inner.h + pad : cur.y + cur.h
        const next = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
        if (next.x === cur.x && next.y === cur.y && next.w === cur.w && next.h === cur.h) break
        grow.set(a.id, next)
        inner = next
      }
    }
    for (const [id, b] of grow) {
      const m = this.items.get(id)
      if (!m) continue
      for (const k of ['x', 'y', 'w', 'h'] as const) if (m.get(k) !== b[k]) m.set(k, b[k])
      this.cache.delete(id)
      this.moved.add(id)
    }
    // Arrows bound to a board that grew follow its new edge.
    if (grow.size) this.flushArrows()
    this.placed.clear()
  }

  /** Arrows attached to any of these items. */
  arrowsBoundTo(ids: Set<string>): string[] {
    const out: string[] = []
    for (const id of this.items.keys()) {
      const it = this.get(id)
      if (it?.type === 'arrow' && ((it.startBind && ids.has(it.startBind)) || (it.endBind && ids.has(it.endBind)))) out.push(id)
    }
    return out
  }

  create(input: NewItem): string {
    const id = input.id ?? randomId()
    const z = input.z ?? this._maxZ + 1
    if (z > this._maxZ) this._maxZ = z
    this.transact(() => {
      const m = new Y.Map<unknown>()
      for (const [k, v] of Object.entries(input)) if (k !== 'id' && k !== 'z') m.set(k, v)
      if (input.parentId === undefined && this.defaultParent && this.items.has(this.defaultParent)) m.set('parentId', this.defaultParent)
      m.set('z', z)
      if (input.type === 'doc') m.set('content', new Y.XmlFragment())
      this.items.set(id, m)
      this.cache.delete(id)
      if (input.type === 'arrow') this.moved.add(id)
      this.placed.add(id)
    })
    return id
  }

  createMany(inputs: NewItem[]): string[] {
    const ids: string[] = []
    this.transact(() => {
      for (const i of inputs) ids.push(this.create(i))
    })
    return ids
  }

  update(id: string, patch: Partial<Item>) {
    const m = this.items.get(id)
    if (!m) return
    this.transact(() => {
      for (const [k, v] of Object.entries(patch)) {
        if (k === 'id' || k === 'type') continue
        if (m.get(k) !== v) {
          m.set(k, v)
          if (GEOMETRY_KEYS.has(k)) this.moved.add(id)
          if (GEOMETRY_KEYS.has(k) || k === 'parentId' || k === 's') this.placed.add(id)
        }
      }
      this.cache.delete(id)
    })
  }

  updateMany(patches: Map<string, Partial<Item>>) {
    this.transact(() => {
      for (const [id, p] of patches) this.update(id, p)
    })
  }

  delete(ids: Iterable<string>) {
    this.transact(() => {
      for (const id of ids) {
        this.items.delete(id)
        this.cache.delete(id)
        this.moved.add(id)
      }
    })
  }

  bringToFront(ids: string[]) {
    const sorted = ids.map((id) => this.get(id)).filter(Boolean) as Item[]
    sorted.sort((a, b) => a.z - b.z)
    this.transact(() => {
      let z = this._maxZ
      for (const i of sorted) this.update(i.id, { z: ++z })
    })
  }

  sendToBack(ids: string[]) {
    let minZ = Infinity
    for (const i of this.all()) minZ = Math.min(minZ, i.z)
    const sorted = ids.map((id) => this.get(id)).filter(Boolean) as Item[]
    sorted.sort((a, b) => b.z - a.z)
    this.transact(() => {
      let z = minZ
      for (const i of sorted) this.update(i.id, { z: --z })
    })
  }

  /** Seal the current undo step so the next edit starts a new one. */
  stopCapturing() {
    this.undo.stopCapturing()
  }

  encode(): Uint8Array {
    return Y.encodeStateAsUpdate(this.doc)
  }

  load(update: Uint8Array) {
    Y.applyUpdate(this.doc, update, 'load')
  }
}
