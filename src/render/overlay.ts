import { effect } from '@preact/signals-core'
import type { Board, Item } from '../core/board'
import { itemBox } from '../core/board'
import { arrowGeometry } from '../core/arrows'
import type { Camera } from '../core/camera'
import { boxUnion, type Box, type Vec } from '../core/geom'
import { frameCenter, rotate, type Frame } from '../core/rotation'
import type { AppState } from '../core/state'

export type HandleId = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rot' | 'start' | 'end' | 'mid'

/** Handle positions in frame-local units: -1 is the left/top edge, 1 the right/bottom. */
export const HANDLE_POS: Record<Exclude<HandleId, 'rot' | 'start' | 'end' | 'mid'>, [number, number]> = {
  nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0],
}

const CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize']

/** The frame the selection handles act on: one item's (rotated) frame, or the bounds of several. */
export const selectionFrame = (items: Item[]): Frame | null => {
  if (!items.length) return null
  if (items.length === 1 && items[0].type !== 'arrow') {
    const it = items[0]
    return { x: it.x, y: it.y, w: it.w, h: it.h, rot: it.rot ?? 0 }
  }
  const b = boxUnion(items.map(itemBox))
  return b ? { ...b, rot: 0 } : null
}

/**
 * Everything drawn above the board in screen space: selection outlines,
 * resize and rotate handles, arrow handles, alignment guides, the brush and
 * hover highlights. Kept in screen space so it stays crisp at any zoom.
 */
export class Overlay {
  readonly el: HTMLDivElement
  private svg: SVGSVGElement
  readonly handles = new Map<HandleId, HTMLDivElement>()
  private dirty = true

  constructor(
    private board: Board,
    private camera: Camera,
    private state: AppState,
    private schedule: () => void,
  ) {
    this.el = document.createElement('div')
    this.el.className = 'riff-overlay'
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    this.svg.classList.add('riff-overlay-svg')
    this.el.append(this.svg)
    for (const id of ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w', 'rot', 'start', 'end', 'mid'] as HandleId[]) {
      const d = document.createElement('div')
      d.className = `riff-handle riff-handle-${id}`
      if (id === 'start' || id === 'end' || id === 'mid') d.classList.add('riff-arrow-handle')
      d.dataset.handle = id
      d.hidden = true
      this.handles.set(id, d)
      this.el.append(d)
    }
    effect(() => {
      void state.selection.value
      void state.brush.value
      void state.bindHover.value
      void state.hover.value
      void state.guides.value
      void state.editing.value
      void state.focus.value
      void camera.state.value
      this.invalidate()
    })
  }

  invalidate() {
    this.dirty = true
    this.schedule()
  }

  get isDirty() {
    return this.dirty
  }

  private s(p: Vec): Vec {
    const { x, y, z } = this.camera.state.peek()
    return { x: (p.x + x) * z, y: (p.y + y) * z }
  }

  private polygon(f: Frame) {
    const c = frameCenter(f)
    return [
      { x: f.x, y: f.y },
      { x: f.x + f.w, y: f.y },
      { x: f.x + f.w, y: f.y + f.h },
      { x: f.x, y: f.y + f.h },
    ]
      .map((p) => this.s(f.rot ? rotate(p, c, f.rot) : p))
      .map((p) => `${p.x},${p.y}`)
      .join(' ')
  }

  private outline(it: Item, cls: string) {
    if (it.type === 'arrow') {
      const g = arrowGeometry({ a: it.a, b: it.b, route: it.route ?? 'straight', bend: it.bend ?? 0, axis: it.axis ?? 'x' })
      return `<polyline class="${cls}" points="${g.samples.map((p) => this.s(p)).map((p) => `${p.x},${p.y}`).join(' ')}"/>`
    }
    return `<polygon class="${cls}" points="${this.polygon(it)}"/>`
  }

  draw() {
    if (!this.dirty) return
    this.dirty = false
    const { state, board } = this
    const z = this.camera.z
    const editing = state.editing.peek()
    const items = [...state.selection.peek()].map((id) => board.get(id)).filter((i): i is Item => !!i)
    let html = ''

    const focus = state.focus.peek()
    const fo = focus ? board.get(focus) : undefined
    if (fo) html += this.outline(fo, 'focus')
    const hover = state.hover.peek()
    const hv = hover && !state.selection.peek().has(hover) ? board.get(hover) : undefined
    if (hv) html += this.outline(hv, 'hover')
    const bh = state.bindHover.peek()
    const bt = bh ? board.get(bh) : undefined
    if (bt) html += this.outline(bt, 'bind')

    for (const it of items) {
      // A lone arrow is shown by its handles; a halo would hide its colour.
      if (it.type === 'arrow' && (items.length === 1 || it.id === editing)) continue
      // Text being typed into needs no ring: the caret already says where you are.
      if (it.type === 'text' && it.id === editing) continue
      html += this.outline(it, it.type === 'arrow' ? 'sel-arrow' : 'sel')
    }

    const frame = selectionFrame(items)
    const onlyArrow = items.length === 1 && items[0].type === 'arrow'
    const locked = items.some((i) => i.locked)
    const showFrame = !!frame && !onlyArrow && items.length > 0 && !(items.length === 1 && editing === items[0].id)
    if (showFrame && items.length > 1) html += `<polygon class="frame" points="${this.polygon(frame!)}"/>`

    for (const g of state.guides.peek()) {
      const a = this.s({ x: g.x1, y: g.y1 })
      const b = this.s({ x: g.x2, y: g.y2 })
      html += `<line class="guide" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"/>`
    }
    const br = state.brush.peek()
    if (br) html += `<rect class="brush" x="${br.x}" y="${br.y}" width="${br.w}" height="${br.h}"/>`
    this.svg.innerHTML = html

    // Resize and rotate handles.
    // Side handles go when their side is too short to hold them; text has no
    // top or bottom handle because its height follows what is typed.
    const onlyText = items.length === 1 && items[0].type === 'text'
    const narrow = frame ? frame.w * z < 24 || onlyText : true
    const short = frame ? frame.h * z < 24 : true
    for (const [id, [hx, hy]] of Object.entries(HANDLE_POS) as [keyof typeof HANDLE_POS, [number, number]][]) {
      const el = this.handles.get(id)!
      const hide = (hx === 0 && narrow) || (hy === 0 && short)
      const show = showFrame && !locked && !hide
      el.hidden = !show
      if (!show) continue
      const f = frame!
      const c = frameCenter(f)
      const p = this.s(rotate({ x: c.x + (hx * f.w) / 2, y: c.y + (hy * f.h) / 2 }, c, f.rot ?? 0))
      el.style.transform = `translate(${p.x}px, ${p.y}px) rotate(${f.rot ?? 0}rad)`
      // Pick the resize cursor closest to the handle's direction on screen.
      const ang = Math.atan2(hy, hx) + (f.rot ?? 0)
      const idx = ((Math.round(ang / (Math.PI / 4)) % 4) + 4) % 4
      el.style.cursor = CURSORS[idx]
    }
    const rotEl = this.handles.get('rot')!
    const showRot = showFrame && !locked && !items.every((i) => i.type === 'arrow')
    rotEl.hidden = !showRot
    if (showRot) {
      const f = frame!
      const c = frameCenter(f)
      const top = this.s(rotate({ x: c.x, y: f.y }, c, f.rot ?? 0))
      const k = 26
      rotEl.style.transform = `translate(${top.x + Math.sin(f.rot ?? 0) * k}px, ${top.y - Math.cos(f.rot ?? 0) * k}px)`
    }

    // Arrow end and bend handles.
    const ar = onlyArrow && !locked ? items[0] : undefined
    for (const id of ['start', 'end', 'mid'] as const) {
      const el = this.handles.get(id)!
      el.hidden = !ar || ar.type !== 'arrow' || editing === ar.id
      if (el.hidden || !ar || ar.type !== 'arrow') continue
      let p: Vec
      if (id === 'start') p = ar.a
      else if (id === 'end') p = ar.b
      else p = arrowGeometry({ a: ar.a, b: ar.b, route: ar.route ?? 'straight', bend: ar.bend ?? 0, axis: ar.axis ?? 'x' }).mid
      const sp = this.s(p)
      el.style.transform = `translate(${sp.x}px, ${sp.y}px)`
    }
  }
}

export const frameOf = (b: Box, rot = 0): Frame => ({ ...b, rot })
