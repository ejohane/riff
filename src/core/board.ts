import * as Y from 'yjs'
import type { Box } from './geom'

export type ItemType = 'ink' | 'rect' | 'note' | 'embed' | 'doc'

export interface ItemBase {
  id: string
  type: ItemType
  x: number
  y: number
  w: number
  h: number
  /** Stacking order. Every item, ink and embeds included, shares this one order. */
  z: number
}

export interface InkItem extends ItemBase {
  type: 'ink'
  /** Flat [x, y, pressure, ...] relative to the item origin. */
  points: number[]
  color: string
  size: number
  /** True when the input had no real pressure (mouse, trackpad). */
  simulatePressure: boolean
}

export interface RectItem extends ItemBase {
  type: 'rect'
  color: string
}

export interface NoteItem extends ItemBase {
  type: 'note'
  text: string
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
}

export type Item = InkItem | RectItem | NoteItem | EmbedItem | DocItem

type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never
export type NewItem = DistributiveOmit<Item, 'id' | 'z'> & { id?: string; z?: number }

export interface BoardChange {
  added: Set<string>
  updated: Set<string>
  removed: Set<string>
  local: boolean
}

export const LOCAL_ORIGIN = Symbol('riff-local')

const randomId = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(10))
  return Array.from(bytes, (b) => (b % 36).toString(36)).join('')
}

export const itemBox = (i: ItemBase): Box => ({ x: i.x, y: i.y, w: i.w, h: i.h })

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
    item = obj as unknown as Item
    this.cache.set(id, item)
    return item
  }

  all(): Item[] {
    return this.ids().map((id) => this.get(id)!)
  }

  /** The rich-text fragment for a document item. */
  docContent(id: string): Y.XmlFragment | undefined {
    return this.items.get(id)?.get('content') as Y.XmlFragment | undefined
  }

  transact(fn: () => void, origin: unknown = LOCAL_ORIGIN) {
    this.doc.transact(fn, origin)
  }

  create(input: NewItem): string {
    const id = input.id ?? randomId()
    const z = input.z ?? this._maxZ + 1
    if (z > this._maxZ) this._maxZ = z
    this.transact(() => {
      const m = new Y.Map<unknown>()
      for (const [k, v] of Object.entries(input)) if (k !== 'id' && k !== 'z') m.set(k, v)
      m.set('z', z)
      if (input.type === 'doc') m.set('content', new Y.XmlFragment())
      this.items.set(id, m)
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
        if (m.get(k) !== v) m.set(k, v)
      }
    })
  }

  updateMany(patches: Map<string, Partial<Item>>) {
    this.transact(() => {
      for (const [id, p] of patches) this.update(id, p)
    })
  }

  delete(ids: Iterable<string>) {
    this.transact(() => {
      for (const id of ids) this.items.delete(id)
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
