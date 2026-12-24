/**
 * Copy items from one board to another (or within one board): the items you
 * name and everything inside them, with new ids. Documents keep their rich
 * text, pictures and files bring their bytes, arrows keep the shapes they join
 * when those come along, and copies that were grouped stay grouped (in a new
 * group). The source board is only read.
 */
import { itemBox, type Board, type Item, type NewItem } from '../core/board'
import { boxIntersects, boxUnion, type Box, type Vec } from '../core/geom'
import { assetMap, assetsOf } from '../core/assets'
import { copyContent } from '../core/things'
import { RIFF_LINK, itemLink } from './libraryTools'
import { AGENT_ORIGIN } from './origin'

export interface CopyOptions {
  /** The item in the destination the copies belong to (a nested board), or null for the top level. */
  parent?: string | null
  /** Where the middle of the copies lands, in top-level (world) coordinates of the destination. */
  center?: Vec
  /** Extra size factor on top of matching the destination's scale (1 = same size). */
  scale?: number
  /** The size of the person's view (world units): copies that would fill most of it, or be specks in it, are resized to read well. */
  fit?: { w: number; h: number }
  /** Boxes (world) to keep clear of: the copies land at the free spot nearest `center`. */
  avoid?: Box[]
  /** Source id to shared thing: these land as the same thing, not a copy, without the marks made on them on the source board. */
  things?: Map<string, string>
  origin?: unknown
  /** The source board's name, so links to what stays behind keep leading there. */
  from?: string
}

export interface CopyResult {
  /** Source id to new id, for every copied item. */
  created: Record<string, string>
  /** New ids of the outermost copies (what you would select). */
  top: string[]
  /** Ids asked for that the source doesn't have. */
  missing: string[]
  /** The size factor used (1 when nothing had to be resized). */
  scale: number
}

const newId = () => Math.random().toString(36).slice(2, 12)

/** Content scale inside an item: what one unit of its own space is in the world. */
const spaceScale = (board: Board, id: string | null | undefined) => (id ? (board.get(id)?.s ?? 1) : 1)

export const copyItems = (src: Board, dst: Board, ids: string[], opts: CopyOptions = {}): CopyResult => {
  const missing = ids.filter((id) => !src.has(id))
  const wanted = ids.filter((id) => src.has(id))
  if (!wanted.length) throw new Error(missing.length ? `No item with id ${missing.map((m) => `"${m}"`).join(', ')} on that board.` : 'Nothing to copy.')
  const same = opts.things ?? new Map<string, string>()
  const all = src
    .withDescendants(wanted)
    .filter((id) => !src.ancestors(id).some((a) => same.has(a.id)))
    .map((id) => src.get(id))
    .filter((it): it is Item => !!it)
    .sort((a, b) => a.z - b.z)
  const inSet = new Set(all.map((i) => i.id))
  const tops = all.filter((i) => !i.parentId || !inSet.has(i.parentId))
  const parent = opts.parent && dst.has(opts.parent) ? opts.parent : null

  // Match the destination's scale (a nested board's items are smaller in the world), then any extra.
  let f = (spaceScale(dst, parent) / spaceScale(src, tops[0].parentId)) * (opts.scale ?? 1)
  const box = boxUnion(tops.map(itemBox))!
  if (opts.fit && box.w > 0 && box.h > 0) {
    const w = box.w * f
    const h = box.h * f
    const { w: vw, h: vh } = opts.fit
    if (w > vw * 0.6 || h > vh * 0.6) f *= Math.min((vw * 0.6) / w, (vh * 0.6) / h)
    else if (w < vw * 0.08 && h < vh * 0.08) f *= Math.min((vw * 0.25) / w, (vh * 0.25) / h)
  }
  const from = { x: box.x + box.w / 2, y: box.y + box.h / 2 }
  let to = opts.center ?? from
  if (opts.center && opts.avoid?.length) {
    // In the view when there is one: shrink a little rather than land off screen or on their work.
    const view = opts.fit && { x: opts.center.x - opts.fit.w / 2, y: opts.center.y - opts.fit.h / 2, w: opts.fit.w, h: opts.fit.h }
    for (let tries = 0; ; tries++) {
      const spot = freeSpot(opts.center, box.w * f, box.h * f, opts.avoid, view)
      if (spot || tries === 3 || !view) {
        to = spot ?? opts.center
        break
      }
      f *= 0.7
    }
  }
  const T = (p: Vec): Vec => ({ x: to.x + (p.x - from.x) * f, y: to.y + (p.y - from.y) * f })

  const idMap = new Map(all.map((i) => [i.id, newId()]))
  const groupMap = new Map<string, string>()
  const top: string[] = []
  const origin = opts.origin ?? AGENT_ORIGIN

  dst.transact(() => {
    // Bytes first, so pictures and files show as soon as their items arrive.
    const srcAssets = assetMap(src)
    const dstAssets = assetMap(dst)
    for (const a of assetsOf(all)) {
      const m = srcAssets.get(a)
      if (m && !dstAssets.has(a)) dstAssets.set(a, m.clone())
    }
    // Arrows last, so the shapes they join exist when they are resolved.
    const order = [...all.filter((i) => i.type !== 'arrow'), ...all.filter((i) => i.type === 'arrow')]
    for (const it of order) {
      const { id, z: _z, parentId, ...rest } = it as Item & Record<string, any>
      const out: Record<string, any> = { ...rest, id: idMap.get(id)! }
      const p = parentId && idMap.get(parentId)
      out.parentId = p ?? parent
      const at = T(it)
      out.x = at.x
      out.y = at.y
      out.w = it.w * f
      out.h = it.h * f
      if (f !== 1) {
        if (it.s !== undefined) out.s = it.s * f
        if (it.type === 'ink') {
          out.points = it.points.map((v, i) => (i % 3 === 2 ? v : v * f))
          out.size = it.size * f
        }
        if (it.type === 'shape') {
          out.size = (it.size ?? 2.5) * f
          out.fontSize = (it.fontSize ?? 18) * f
        }
        if (it.type === 'text') out.fontSize = it.fontSize * f
        if (it.type === 'arrow') {
          out.size = it.size * f
          out.fontSize = (it.fontSize ?? 16) * f
          if (it.bend) out.bend = it.bend * f
          out.u = (it.u ?? 1) * f
        }
      }
      if (it.type === 'arrow') {
        const sb = it.startBind && idMap.get(it.startBind)
        const eb = it.endBind && idMap.get(it.endBind)
        // An end joined to something that stays behind becomes a loose end where it was drawn.
        out.start = T(sb ? it.start : it.a)
        out.end = T(eb ? it.end : it.b)
        out.a = T(it.a)
        out.b = T(it.b)
        out.startBind = sb || null
        out.endBind = eb || null
        if (!sb) out.startAt = null
        if (!eb) out.endAt = null
      }
      if (it.groupId) {
        if (!groupMap.has(it.groupId)) groupMap.set(it.groupId, newId())
        out.groupId = groupMap.get(it.groupId)
      }
      // Links to other copied items follow them; links to things left behind lead back to their board.
      if (it.link) out.link = idMap.get(it.link) ?? (it.link.startsWith(RIFF_LINK) ? it.link : opts.from && src.has(it.link) ? (src === dst ? it.link : itemLink(opts.from, it.link)) : null)
      const nid = dst.create(out as NewItem)
      if (it.type === 'doc') copyContent(src.docContent(id), dst.docContent(nid))
      if (same.has(id)) dst.setThing(nid, same.get(id)!)
      if (!p) top.push(nid)
    }
  }, origin)

  return { created: Object.fromEntries(idMap), top, missing, scale: Math.round(f * 1000) / 1000 }
}

/** The point nearest `c` where a w x h box overlaps none of `avoid` (rings of candidates, a gap apart). */
export const freeSpot = (c: Vec, w: number, h: number, avoid: Box[], within?: Box): Vec | null => {
  const gap = Math.max(w, h) * 0.08
  const clear = (p: Vec) => {
    const b = { x: p.x - w / 2 - gap, y: p.y - h / 2 - gap, w: w + gap * 2, h: h + gap * 2 }
    if (within && (p.x - w / 2 < within.x || p.y - h / 2 < within.y || p.x + w / 2 > within.x + within.w || p.y + h / 2 > within.y + within.h)) return false
    return !avoid.some((a) => boxIntersects(a, b))
  }
  if (clear(c)) return c
  const sx = (w + gap) / 2
  const sy = (h + gap) / 2
  for (let ring = 1; ring <= 12; ring++) {
    const cands: Vec[] = []
    for (let i = -ring; i <= ring; i++)
      for (let j = -ring; j <= ring; j++) if (Math.max(Math.abs(i), Math.abs(j)) === ring) cands.push({ x: c.x + i * sx, y: c.y + j * sy })
    cands.sort((a, b) => Math.hypot(a.x - c.x, a.y - c.y) - Math.hypot(b.x - c.x, b.y - c.y))
    const hit = cands.find(clear)
    if (hit) return hit
  }
  return within ? null : c
}
