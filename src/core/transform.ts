import type { ArrowItem, InkItem, Item, TextItem } from './board'
import type { Vec } from './geom'
import { frameCenter, rotate, type Frame } from './rotation'

export const MIN_SIZE = 8

/** Raw arrow ends to move: an end bound to a shape that isn't moving detaches at its visible point. */
const arrowEnds = (ar: ArrowItem, moving: Set<string>) => ({
  start: ar.startBind && moving.has(ar.startBind) ? ar.start : ar.a,
  end: ar.endBind && moving.has(ar.endBind) ? ar.end : ar.b,
  startBind: ar.startBind && moving.has(ar.startBind) ? ar.startBind : null,
  endBind: ar.endBind && moving.has(ar.endBind) ? ar.endBind : null,
})

/** Patches that move items by (dx, dy). */
export const movePatches = (items: Item[], dx: number, dy: number): Map<string, Partial<Item>> => {
  const moving = new Set(items.map((i) => i.id))
  const out = new Map<string, Partial<Item>>()
  for (const it of items) {
    if (it.type === 'arrow') {
      const e = arrowEnds(it, moving)
      out.set(it.id, { ...e, start: { x: e.start.x + dx, y: e.start.y + dy }, end: { x: e.end.x + dx, y: e.end.y + dy } } as Partial<Item>)
    } else out.set(it.id, { x: it.x + dx, y: it.y + dy })
  }
  return out
}

/** Patches that rotate items by `delta` about `pivot`. */
export const rotatePatches = (items: Item[], pivot: Vec, delta: number): Map<string, Partial<Item>> => {
  const moving = new Set(items.map((i) => i.id))
  const out = new Map<string, Partial<Item>>()
  for (const it of items) {
    if (it.type === 'arrow') {
      const e = arrowEnds(it, moving)
      out.set(it.id, { ...e, start: rotate(e.start, pivot, delta), end: rotate(e.end, pivot, delta) } as Partial<Item>)
      continue
    }
    const c = rotate(frameCenter(it), pivot, delta)
    out.set(it.id, { x: c.x - it.w / 2, y: c.y - it.h / 2, rot: (it.rot ?? 0) + delta })
  }
  return out
}

/**
 * Patches that resize items when handle (hx, hy) of `frame` is dragged to
 * `pointer`. Works in the frame's own (possibly rotated) space; the opposite
 * handle stays fixed. Shift keeps the aspect ratio; Alt resizes about the centre.
 */
export const resizePatches = (
  items: Item[],
  frame: Frame,
  hx: number,
  hy: number,
  pointer: Vec,
  opts: { shift?: boolean; alt?: boolean; lockAspect?: boolean } = {},
): Map<string, Partial<Item>> => {
  const rot = frame.rot ?? 0
  const c = frameCenter(frame)
  const anchorLocal = opts.alt ? { x: 0, y: 0 } : { x: (-hx * frame.w) / 2, y: (-hy * frame.h) / 2 }
  const A = rotate({ x: c.x + anchorLocal.x, y: c.y + anchorLocal.y }, c, rot)
  const L = rotate(pointer, A, -rot)
  const dxL = L.x - A.x
  const dyL = L.y - A.y
  const k = opts.alt ? 2 : 1
  let w = hx ? Math.max(MIN_SIZE, dxL * hx * k) : frame.w
  let h = hy ? Math.max(MIN_SIZE, dyL * hy * k) : frame.h
  const aspect = opts.lockAspect ?? (items.length > 1 || items.some((i) => i.type === 'ink' || i.type === 'image' || i.type === 'pdf' || (i.type === 'text' && hx && hy)))
  if ((opts.shift || (aspect && hx && hy)) && frame.w && frame.h) {
    const s = hx && hy ? Math.max(w / frame.w, h / frame.h) : hx ? w / frame.w : h / frame.h
    w = frame.w * s
    h = frame.h * s
  }
  const kx = w / (frame.w || 1)
  const ky = h / (frame.h || 1)
  const offLocal = opts.alt ? { x: 0, y: 0 } : { x: hx ? (hx * w) / 2 : 0, y: hy ? (hy * h) / 2 : 0 }
  const newC = rotate({ x: A.x + offLocal.x, y: A.y + offLocal.y }, A, rot)
  // Single (possibly rotated) item: set its frame directly.
  const out = new Map<string, Partial<Item>>()
  const nf = { x: newC.x - w / 2, y: newC.y - h / 2, w, h }
  // Map a point from the old frame's local space to the new one's.
  const mapPt = (p: Vec): Vec => {
    const l = rotate(p, c, -rot)
    const u = { x: c.x + (l.x - c.x) * kx + (newC.x - c.x), y: c.y + (l.y - c.y) * ky + (newC.y - c.y) }
    return rotate(u, newC, rot)
  }
  const moving = new Set(items.map((i) => i.id))
  for (const it of items) {
    if (it.type === 'arrow') {
      const e = arrowEnds(it, moving)
      out.set(it.id, { ...e, start: mapPt(e.start), end: mapPt(e.end) } as Partial<Item>)
      continue
    }
    const single = items.length === 1
    const ic = frameCenter(it)
    const nc = single ? frameCenter(nf) : mapPt(ic)
    const iw = single ? w : it.w * kx
    const ih = single ? h : it.h * ky
    const patch: Partial<Item> = { x: nc.x - iw / 2, y: nc.y - ih / 2, w: iw, h: ih }
    if (it.type === 'ink') {
      const sx = iw / (it.w || 1)
      const sy = ih / (it.h || 1)
      ;(patch as Partial<InkItem>).points = it.points.map((v, i) => (i % 3 === 0 ? v * sx : i % 3 === 1 ? v * sy : v))
      ;(patch as Partial<InkItem>).size = it.size * Math.sqrt(sx * sy)
    }
    if (it.type === 'text') {
      if (hx && hy) {
        // Corners scale the text; sides change the wrap width.
        ;(patch as Partial<TextItem>).fontSize = Math.max(6, it.fontSize * kx)
      } else if (hx) {
        ;(patch as Partial<TextItem>).wrap = true
        delete patch.h
      } else {
        // Height of text follows its content.
        delete patch.h
        delete patch.y
        delete patch.w
        delete patch.x
      }
    }
    out.set(it.id, patch)
  }
  return out
}
