import type { Item } from './board'
import { itemBox } from './board'
import { boxUnion, type Box } from './geom'
import { movePatches } from './transform'

export type AlignKind = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'

/**
 * Items that move as one when aligning or distributing: a group is one unit,
 * anything else is its own. Arrows bound to something are left out, because
 * they follow the shapes they are attached to.
 */
export const arrangeUnits = (items: Item[]): { items: Item[]; box: Box }[] => {
  const groups = new Map<string, Item[]>()
  const units: Item[][] = []
  for (const it of items) {
    if (it.type === 'arrow' && (it.startBind || it.endBind)) continue
    if (it.groupId) {
      let g = groups.get(it.groupId)
      if (!g) groups.set(it.groupId, (g = []))
      g.push(it)
    } else units.push([it])
  }
  units.push(...groups.values())
  return units.map((u) => ({ items: u, box: boxUnion(u.map(itemBox))! }))
}

const merge = (into: Map<string, Partial<Item>>, from: Map<string, Partial<Item>>) => {
  for (const [k, v] of from) into.set(k, v)
}

/** Line every unit up with the selection's left, centre, right, top, middle or bottom. */
export const alignPatches = (items: Item[], kind: AlignKind): Map<string, Partial<Item>> => {
  const units = arrangeUnits(items)
  const out = new Map<string, Partial<Item>>()
  if (units.length < 2) return out
  const all = boxUnion(units.map((u) => u.box))!
  for (const u of units) {
    const b = u.box
    let dx = 0
    let dy = 0
    if (kind === 'left') dx = all.x - b.x
    else if (kind === 'right') dx = all.x + all.w - (b.x + b.w)
    else if (kind === 'hcenter') dx = all.x + all.w / 2 - (b.x + b.w / 2)
    else if (kind === 'top') dy = all.y - b.y
    else if (kind === 'bottom') dy = all.y + all.h - (b.y + b.h)
    else dy = all.y + all.h / 2 - (b.y + b.h / 2)
    if (Math.abs(dx) > 1e-6 || Math.abs(dy) > 1e-6) merge(out, movePatches(u.items, dx, dy))
  }
  return out
}

/** Space units evenly between the outermost two, so the gaps between them are equal. */
export const distributePatches = (items: Item[], axis: 'x' | 'y'): Map<string, Partial<Item>> => {
  const units = arrangeUnits(items)
  const out = new Map<string, Partial<Item>>()
  if (units.length < 3) return out
  const pos = (b: Box) => (axis === 'x' ? b.x : b.y)
  const len = (b: Box) => (axis === 'x' ? b.w : b.h)
  units.sort((a, b) => pos(a.box) + len(a.box) / 2 - (pos(b.box) + len(b.box) / 2))
  const first = units[0].box
  const last = units[units.length - 1].box
  const span = pos(last) + len(last) - pos(first)
  const total = units.reduce((s, u) => s + len(u.box), 0)
  const gap = (span - total) / (units.length - 1)
  let at = pos(first) + len(first) + gap
  for (const u of units.slice(1, -1)) {
    const d = at - pos(u.box)
    if (Math.abs(d) > 1e-6) merge(out, movePatches(u.items, axis === 'x' ? d : 0, axis === 'y' ? d : 0))
    at += len(u.box) + gap
  }
  return out
}
