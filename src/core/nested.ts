import type { Board, BoardItem, Item } from './board'
import { itemBox } from './board'
import { boxIntersects, boxUnion, type Box, type Vec } from './geom'
import { frameCenter, rotate, toLocal, type Frame } from './rotation'

/**
 * A nested board keeps the size it was given on the board around it. From
 * outside it is a window: what belongs to it shows only within its frame.
 * Inside it is infinite, and everything on it shows. These functions work out
 * those windows; the renderer, the map and image export share them.
 */

/** The nested boards an item sits in, nearest first. */
export const holders = (board: Board, id: string): BoardItem[] =>
  board.get(id)?.parentId ? board.ancestors(id).filter((a): a is BoardItem => a.type === 'board') : []

/** Everything on a nested board: its own frame and whatever belongs to it, past its edges too. */
export const boardExtent = (board: Board, id: string): Box => {
  const it = board.get(id)
  if (!it) return { x: 0, y: 0, w: 1, h: 1 }
  // What sits in a board nested deeper only shows inside that board's own frame.
  const on = board.all().filter((i) => i.parentId && holders(board, i.id)[0]?.id === id)
  return boxUnion([itemBox(it), ...on.map(itemBox)])!
}

/** A rectangle turned about `pivot`: a nested board's frame, or its frame part way open. */
export interface Window {
  box: Box
  pivot: Vec
  rot: number
  /** Corner radius. */
  r: number
}

/** The window onto a nested board: its frame at `open` 0, everything on it at 1. */
export const windowOf = (it: BoardItem, open = 0, extent?: Box): Window => {
  const s = it.s ?? 1
  const pivot = frameCenter(it)
  const rot = it.rot ?? 0
  // Just inside the frame's own line, which stays whole.
  const edge = 1.5 * s
  let box: Box = { x: it.x + edge, y: it.y + edge, w: Math.max(0, it.w - edge * 2), h: Math.max(0, it.h - edge * 2) }
  if (open > 0 && extent) {
    const all = boxUnion([box, polyBox(corners(extent).map((p) => rotate(p, pivot, -rot)))])!
    const mix = (a: number, b: number) => a + (b - a) * open
    const x = mix(box.x, all.x)
    const y = mix(box.y, all.y)
    box = { x, y, w: mix(box.x + box.w, all.x + all.w) - x, h: mix(box.y + box.h, all.y + all.h) - y }
  }
  return { box, pivot, rot, r: 12.5 * s }
}

const corners = (b: Box): Vec[] => [
  { x: b.x, y: b.y },
  { x: b.x + b.w, y: b.y },
  { x: b.x + b.w, y: b.y + b.h },
  { x: b.x, y: b.y + b.h },
]

const polyBox = (pts: Vec[]): Box => {
  const xs = pts.map((p) => p.x)
  const ys = pts.map((p) => p.y)
  const x = Math.min(...xs)
  const y = Math.min(...ys)
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }
}

const windowCorners = (w: Window) => corners(w.box).map((p) => rotate(p, w.pivot, w.rot))

/** Upright bounds of a window. */
export const windowBox = (w: Window): Box => (w.rot ? polyBox(windowCorners(w)) : w.box)

export const windowHas = (w: Window, p: Vec) => {
  const l = rotate(p, w.pivot, -w.rot)
  return l.x >= w.box.x && l.y >= w.box.y && l.x <= w.box.x + w.box.w && l.y <= w.box.y + w.box.h
}

/** Keep the part of a convex polygon that is inside a window. */
const cut = (poly: Vec[], w: Window): Vec[] => {
  let pts = poly.map((p) => rotate(p, w.pivot, -w.rot))
  const { x, y, w: bw, h: bh } = w.box
  const sides: [(p: Vec) => number][] = [[(p) => p.x - x], [(p) => x + bw - p.x], [(p) => p.y - y], [(p) => y + bh - p.y]]
  for (const [d] of sides) {
    const out: Vec[] = []
    pts.forEach((a, i) => {
      const b = pts[(i + 1) % pts.length]
      const da = d(a)
      const db = d(b)
      if (da >= 0) out.push(a)
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db)
        out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
      }
    })
    pts = out
  }
  return pts.map((p) => rotate(p, w.pivot, w.rot))
}

/** What part of an item shows through the windows it is behind: all of it, none, or what is inside a path (in the item's own pixels). */
export const clipItem = (it: Item, windows: Window[]): 'all' | 'none' | { path: string } => {
  const b = itemBox(it)
  const crossed = windows.filter((w) => !corners(b).every((p) => windowHas(w, p)))
  if (!crossed.length) return 'all'
  if (crossed.some((w) => !boxIntersects(windowBox(w), b))) return 'none'
  let shown = corners(b)
  for (const w of crossed) shown = cut(shown, w)
  if (shown.length < 3) return 'none'
  const s = it.s ?? 1
  const local = (p: Vec) => {
    const l = toLocal(it as Frame, p)
    return { x: (l.x - it.x) / s, y: (l.y - it.y) / s }
  }
  // The usual case, one upright board: keep its rounded corners.
  if (crossed.length === 1 && !crossed[0].rot && !it.rot) {
    const w = crossed[0].box
    const a = local({ x: w.x, y: w.y })
    const c = local({ x: w.x + w.w, y: w.y + w.h })
    const r = Math.min(crossed[0].r / s, (c.x - a.x) / 2, (c.y - a.y) / 2)
    const arc = (x: number, y: number) => `A${r} ${r} 0 0 1 ${x} ${y}`
    return { path: `M${a.x + r} ${a.y}H${c.x - r}${arc(c.x, a.y + r)}V${c.y - r}${arc(c.x - r, c.y)}H${a.x + r}${arc(a.x, c.y - r)}V${a.y + r}${arc(a.x + r, a.y)}Z` }
  }
  // Start from the first window, not the item's box, so strokes and shadows just past the item's box still show.
  let poly = windowCorners(crossed[0])
  for (const w of crossed.slice(1)) poly = cut(poly, w)
  return { path: `M${poly.map(local).map((p) => `${p.x} ${p.y}`).join('L')}Z` }
}
