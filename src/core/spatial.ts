import { boxIntersects, type Box } from './geom'

const MAX_CELLS_PER_ITEM = 64

/**
 * A uniform grid hash. Queries cost roughly the number of cells the box covers
 * plus the items in them, so culling 10k items is cheap at any zoom where the
 * viewport covers a reasonable number of cells. Very large items, and queries
 * over huge areas, fall back to a linear scan.
 */
export class SpatialIndex {
  private cells = new Map<string, Set<string>>()
  private boxes = new Map<string, Box>()
  private itemCells = new Map<string, string[]>()
  private big = new Set<string>()

  constructor(readonly cellSize = 512) {}

  get size() {
    return this.boxes.size
  }

  private range(b: Box) {
    const s = this.cellSize
    return {
      x0: Math.floor(b.x / s),
      y0: Math.floor(b.y / s),
      x1: Math.floor((b.x + b.w) / s),
      y1: Math.floor((b.y + b.h) / s),
    }
  }

  upsert(id: string, box: Box) {
    const prev = this.boxes.get(id)
    if (prev && prev.x === box.x && prev.y === box.y && prev.w === box.w && prev.h === box.h) return
    this.remove(id)
    this.boxes.set(id, { ...box })
    const r = this.range(box)
    const count = (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1)
    if (count > MAX_CELLS_PER_ITEM) {
      this.big.add(id)
      return
    }
    const keys: string[] = []
    for (let cx = r.x0; cx <= r.x1; cx++) {
      for (let cy = r.y0; cy <= r.y1; cy++) {
        const k = cx + ',' + cy
        let set = this.cells.get(k)
        if (!set) this.cells.set(k, (set = new Set()))
        set.add(id)
        keys.push(k)
      }
    }
    this.itemCells.set(id, keys)
  }

  remove(id: string) {
    if (!this.boxes.has(id)) return
    this.boxes.delete(id)
    this.big.delete(id)
    const keys = this.itemCells.get(id)
    if (keys) {
      for (const k of keys) {
        const set = this.cells.get(k)
        if (!set) continue
        set.delete(id)
        if (!set.size) this.cells.delete(k)
      }
      this.itemCells.delete(id)
    }
  }

  getBox(id: string) {
    return this.boxes.get(id)
  }

  query(box: Box, out: Set<string> = new Set()): Set<string> {
    const r = this.range(box)
    const count = (r.x1 - r.x0 + 1) * (r.y1 - r.y0 + 1)
    if (count > this.cells.size) {
      // Zoomed far out: scanning every item is cheaper than walking empty cells.
      for (const [id, b] of this.boxes) if (boxIntersects(b, box)) out.add(id)
      return out
    }
    for (let cx = r.x0; cx <= r.x1; cx++) {
      for (let cy = r.y0; cy <= r.y1; cy++) {
        const set = this.cells.get(cx + ',' + cy)
        if (!set) continue
        for (const id of set) {
          if (out.has(id)) continue
          if (boxIntersects(this.boxes.get(id)!, box)) out.add(id)
        }
      }
    }
    for (const id of this.big) if (boxIntersects(this.boxes.get(id)!, box)) out.add(id)
    return out
  }
}
