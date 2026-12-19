import { effect } from '@preact/signals-core'
import type { Board, BoardChange, EmbedItem, Item } from '../core/board'
import { itemBox } from '../core/board'
import type { Camera } from '../core/camera'
import { boxIntersects, distToSegment, type Box, type Vec } from '../core/geom'
import { SpatialIndex } from '../core/spatial'
import type { AppState } from '../core/state'
import { LiveInk } from './liveInk'
import { DocView } from './items/doc'
import { EmbedView } from './items/embed'
import { InkView } from './items/ink'
import { NoteView } from './items/note'
import { ShapeView } from './items/shape'
import { ArrowView } from './items/arrow'
import { TextView } from './items/text'
import type { ItemView } from './items/types'

/** Embeds narrower than this on screen show a placeholder instead of a live page. */
const LIVE_MIN_SCREEN_WIDTH = 220
/** Upper bound on simultaneously live iframes. */
export const MAX_LIVE_EMBEDS = 12
/** Render this much beyond each viewport edge, as a fraction of its size, to hide pop-in while panning. */
const OVERSCAN = 0.5
/** Always mount at least this many newly visible items per frame... */
const MOUNT_BATCH = 60
/** ...and keep mounting until this much of the frame is used. */
const MOUNT_BUDGET_MS = 5
/** Below this zoom, text and document bodies are hidden. */
const LOD_FAR = 0.2

export class Renderer {
  readonly root: HTMLDivElement
  readonly world: HTMLDivElement
  readonly overlay: HTMLDivElement
  readonly liveInk: LiveInk
  readonly index = new SpatialIndex()
  private views = new Map<string, ItemView>()
  private mounted = new Set<string>()
  private liveEmbeds = new Set<string>()
  private cullDirty = true
  private overlayDirty = true
  private raf: number | null = null
  private settleTimer: number | null = null
  private lastZ = 1
  private disposers: (() => void)[] = []
  private selBoxes: HTMLDivElement[] = []
  private brushEl: HTMLDivElement
  readonly handle: HTMLDivElement
  readonly arrowHandles: [HTMLDivElement, HTMLDivElement]
  private bindHoverEl: HTMLDivElement

  constructor(
    container: HTMLElement,
    readonly board: Board,
    readonly camera: Camera,
    readonly state: AppState,
  ) {
    this.root = document.createElement('div')
    this.root.className = 'riff-viewport'
    this.root.tabIndex = 0
    this.world = document.createElement('div')
    this.world.className = 'riff-world'
    this.liveInk = new LiveInk(camera)
    this.overlay = document.createElement('div')
    this.overlay.className = 'riff-overlay'
    this.brushEl = document.createElement('div')
    this.brushEl.className = 'riff-brush'
    this.brushEl.hidden = true
    this.handle = document.createElement('div')
    this.handle.className = 'riff-handle'
    this.handle.hidden = true
    const mk = (end: string) => {
      const d = document.createElement('div')
      d.className = 'riff-handle riff-arrow-handle'
      d.dataset.end = end
      d.hidden = true
      return d
    }
    this.arrowHandles = [mk('start'), mk('end')]
    this.bindHoverEl = document.createElement('div')
    this.bindHoverEl.className = 'riff-bind-hover'
    this.bindHoverEl.hidden = true
    this.overlay.append(this.brushEl, this.bindHoverEl, this.handle, ...this.arrowHandles)
    this.root.append(this.world, this.liveInk.canvas, this.overlay)
    container.append(this.root)

    for (const item of board.all()) this.index.upsert(item.id, itemBox(item))
    this.disposers.push(board.onChange((c) => this.onBoardChange(c)))

    this.disposers.push(
      effect(() => {
        const { x, y, z } = camera.state.value
        this.world.style.transform = `scale(${z}) translate(${x}px, ${y}px)`
        if (z !== this.lastZ) this.onZoom(z)
        this.cullDirty = true
        this.overlayDirty = true
        if (this.liveInk.isActive) this.liveInk.schedule()
        this.schedule()
      }),
    )
    this.disposers.push(
      effect(() => {
        void state.selection.value
        void state.brush.value
        void state.bindHover.value
        this.overlayDirty = true
        this.schedule()
      }),
    )
    let prevEditing: string | null = null
    this.disposers.push(
      effect(() => {
        const id = state.editing.value
        if (prevEditing && prevEditing !== id) this.views.get(prevEditing)?.setEditing?.(false)
        if (id) {
          this.mountNow(id)
          this.views.get(id)?.setEditing?.(true)
        }
        prevEditing = id
        this.cullDirty = true
        this.overlayDirty = true
        this.schedule()
      }),
    )

    const measure = () => {
      const r = this.root.getBoundingClientRect()
      camera.viewport.value = { w: r.width, h: r.height }
      this.liveInk.resize(r.width, r.height)
      this.cullDirty = true
      this.schedule()
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(this.root)
    this.disposers.push(() => ro.disconnect())
  }

  get stats() {
    return { items: this.board.size, mounted: this.mounted.size, liveEmbeds: this.liveEmbeds.size }
  }

  private schedule() {
    if (this.raf !== null) return
    this.raf = requestAnimationFrame(() => {
      this.raf = null
      this.flush()
    })
  }

  /** Apply pending work now. Normally runs once per animation frame. */
  flush() {
    if (this.cullDirty) this.cull()
    if (this.overlayDirty) this.drawOverlay()
  }

  /**
   * Raster scale is fixed while the world layer is promoted, so after a zoom
   * settles we drop and restore the promotion once to re-raster text and ink
   * sharply at the new scale. During the zoom the cached raster is scaled,
   * which is what keeps it smooth.
   */
  /** Rendering strategy for the world layer; switchable for benchmarking. */
  promote = new URLSearchParams(location.search).get('promote') ?? 'none'

  private onZoom(z: number) {
    this.lastZ = z
    this.world.classList.toggle('lod-far', z < LOD_FAR)
    if (this.promote === 'none') {
      this.world.style.willChange = 'auto'
      return
    }
    if (this.promote === 'always') return
    if (this.settleTimer) clearTimeout(this.settleTimer)
    this.settleTimer = window.setTimeout(() => {
      this.world.style.willChange = 'auto'
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          this.world.style.willChange = 'transform'
        }),
      )
    }, 160)
  }

  private onBoardChange(c: BoardChange) {
    for (const id of c.removed) {
      this.index.remove(id)
      const v = this.views.get(id)
      v?.destroy()
      this.views.delete(id)
      this.mounted.delete(id)
      this.liveEmbeds.delete(id)
    }
    const changed = [...c.added, ...c.updated]
    for (const id of changed) {
      const item = this.board.get(id)
      if (!item) continue
      this.index.upsert(id, itemBox(item))
      this.views.get(id)?.update(item)
    }
    // Local additions (a just-finished stroke) mount in the same frame so the
    // committed ink replaces the live ink without a flicker.
    if (c.local) for (const id of c.added) if (this.isInOverscan(id)) this.mountNow(id)
    if (c.removed.size || changed.length) {
      this.cullDirty = true
      this.overlayDirty = true
      this.schedule()
    }
  }

  private createView(item: Item): ItemView {
    switch (item.type) {
      case 'ink':
        return new InkView(item)
      case 'shape':
        return new ShapeView(item, this.board)
      case 'arrow':
        return new ArrowView(item, this.board)
      case 'text':
        return new TextView(item, this.board)
      case 'note':
        return new NoteView(item, this.board)
      case 'embed':
        return new EmbedView(item)
      case 'doc':
        return new DocView(item, this.board)
    }
  }

  getView(id: string) {
    return this.views.get(id)
  }

  getElement(id: string) {
    return this.views.get(id)?.el
  }

  private mountNow(id: string) {
    if (this.mounted.has(id)) return
    const item = this.board.get(id)
    if (!item) return
    let v = this.views.get(id)
    if (!v) {
      v = this.createView(item)
      this.views.set(id, v)
    }
    if (v.el.parentNode !== this.world) this.world.append(v.el)
    else v.el.style.display = ''
    this.mounted.add(id)
    if (v instanceof DocView) v.ensureEditor()
  }

  /**
   * Off-screen items are hidden rather than removed, so scrolling back is a
   * style flip instead of rebuilding DOM.
   */
  private unmount(id: string) {
    const v = this.views.get(id)
    if (!v) return
    v.setLive?.(false)
    this.liveEmbeds.delete(id)
    v.el.style.display = 'none'
    this.mounted.delete(id)
  }

  private overscanBox(): Box {
    const vp = this.camera.viewportWorld()
    return {
      x: vp.x - vp.w * OVERSCAN,
      y: vp.y - vp.h * OVERSCAN,
      w: vp.w * (1 + 2 * OVERSCAN),
      h: vp.h * (1 + 2 * OVERSCAN),
    }
  }

  private isInOverscan(id: string) {
    const b = this.index.getBox(id)
    return !!b && boxIntersects(b, this.overscanBox())
  }

  private cull() {
    this.cullDirty = false
    const visible = this.index.query(this.overscanBox())
    const editing = this.state.editing.peek()
    if (editing) visible.add(editing)
    for (const id of this.mounted) if (!visible.has(id)) this.unmount(id)
    const toMount: string[] = []
    for (const id of visible) if (!this.mounted.has(id)) toMount.push(id)
    if (toMount.length > MOUNT_BATCH) {
      // Zooming out can reveal thousands of items at once. Mount the ones
      // nearest the middle of the screen first and spread the rest over the
      // next frames, so the camera never stalls waiting for DOM work.
      const vp = this.camera.viewportWorld()
      const cx = vp.x + vp.w / 2
      const cy = vp.y + vp.h / 2
      const d = (id: string) => {
        const b = this.index.getBox(id)!
        return Math.abs(b.x + b.w / 2 - cx) + Math.abs(b.y + b.h / 2 - cy)
      }
      toMount.sort((a, b) => d(a) - d(b))
    }
    const t0 = performance.now()
    let i = 0
    for (; i < toMount.length; i++) {
      if (i >= MOUNT_BATCH && performance.now() - t0 > MOUNT_BUDGET_MS) break
      this.mountNow(toMount[i])
    }
    if (i < toMount.length) {
      this.cullDirty = true
      this.schedule()
    }
    this.updateLiveEmbeds()
  }

  /** Decide which embeds run live: on screen, big enough to use, biggest first, capped. */
  private updateLiveEmbeds() {
    const vp = this.camera.viewportWorld()
    const z = this.camera.z
    const editing = this.state.editing.peek()
    const candidates: { id: string; area: number }[] = []
    for (const id of this.mounted) {
      const item = this.board.get(id)
      if (!item || item.type !== 'embed') continue
      const onScreen = boxIntersects(itemBox(item), vp)
      const bigEnough = item.w * z >= LIVE_MIN_SCREEN_WIDTH
      if (id === editing) candidates.push({ id, area: Infinity })
      else if (onScreen && bigEnough) candidates.push({ id, area: item.w * item.h })
    }
    candidates.sort((a, b) => b.area - a.area)
    const next = new Set(candidates.slice(0, MAX_LIVE_EMBEDS).map((c) => c.id))
    for (const id of this.liveEmbeds) if (!next.has(id)) (this.views.get(id) as EmbedView)?.setLive(false)
    for (const id of next) (this.views.get(id) as EmbedView)?.setLive(true)
    this.liveEmbeds = next
  }

  private drawOverlay() {
    this.overlayDirty = false
    const sel = [...this.state.selection.peek()].filter((id) => this.board.has(id))
    while (this.selBoxes.length < sel.length) {
      const d = document.createElement('div')
      d.className = 'riff-sel'
      this.overlay.append(d)
      this.selBoxes.push(d)
    }
    const { x, y, z } = this.camera.state.peek()
    sel.forEach((id, i) => {
      const it = this.board.get(id)!
      const d = this.selBoxes[i]
      d.hidden = false
      d.style.transform = `translate(${(it.x + x) * z}px, ${(it.y + y) * z}px)`
      d.style.width = it.w * z + 'px'
      d.style.height = it.h * z + 'px'
    })
    for (let i = sel.length; i < this.selBoxes.length; i++) this.selBoxes[i].hidden = true

    const single = sel.length === 1 ? this.board.get(sel[0]) : undefined
    const isArrow = single?.type === 'arrow'
    this.arrowHandles.forEach((h, i) => {
      h.hidden = !isArrow
      if (single?.type === 'arrow') {
        const p = i === 0 ? single.a : single.b
        h.style.transform = `translate(${(p.x + x) * z}px, ${(p.y + y) * z}px)`
      }
    })
    if (isArrow) sel.forEach((_, i) => (this.selBoxes[i].hidden = true))
    const hover = this.state.bindHover.peek()
    const hb = hover ? this.board.get(hover) : undefined
    this.bindHoverEl.hidden = !hb
    if (hb) {
      this.bindHoverEl.style.transform = `translate(${(hb.x + x) * z - 4}px, ${(hb.y + y) * z - 4}px)`
      this.bindHoverEl.style.width = hb.w * z + 8 + 'px'
      this.bindHoverEl.style.height = hb.h * z + 8 + 'px'
      this.bindHoverEl.dataset.kind = hb.type === 'shape' ? hb.kind : 'rect'
    }
    if (single && single.type !== 'ink' && single.type !== 'arrow' && single.type !== 'text' && this.state.editing.peek() !== single.id) {
      this.handle.hidden = false
      this.handle.style.transform = `translate(${(single.x + single.w + x) * z}px, ${(single.y + single.h + y) * z}px)`
    } else this.handle.hidden = true

    const b = this.state.brush.peek()
    this.brushEl.hidden = !b
    if (b) {
      this.brushEl.style.transform = `translate(${b.x}px, ${b.y}px)`
      this.brushEl.style.width = b.w + 'px'
      this.brushEl.style.height = b.h + 'px'
    }
  }

  /** Topmost item under a world point, using real geometry for ink. */
  hitTest(p: Vec, tolerancePx = 6): Item | undefined {
    const tol = tolerancePx / this.camera.z
    const ids = this.index.query({ x: p.x - tol, y: p.y - tol, w: tol * 2, h: tol * 2 })
    let best: Item | undefined
    for (const id of ids) {
      const it = this.board.get(id)
      if (!it || (best && best.z > it.z)) continue
      if (it.type === 'ink' && !inkHit(it.points, it.x, it.y, p, tol + it.size / 2)) continue
      if (it.type === 'arrow' && distToSegment(p, it.a, it.b) > tol + it.size / 2 + 2) continue
      if (it.type === 'shape' && !shapeHit(it, p, tol)) continue
      best = it
    }
    return best
  }

  /** Topmost item an arrow end can attach to under a world point. */
  bindTargetAt(p: Vec, exclude?: string): Item | undefined {
    const ids = this.index.query({ x: p.x - 1, y: p.y - 1, w: 2, h: 2 })
    let best: Item | undefined
    for (const id of ids) {
      if (id === exclude) continue
      const it = this.board.get(id)
      if (!it || it.type === 'ink' || it.type === 'arrow') continue
      if (it.x > p.x || it.y > p.y || it.x + it.w < p.x || it.y + it.h < p.y) continue
      if (!best || it.z > best.z) best = it
    }
    return best
  }

  itemsInBox(box: Box): string[] {
    const out: string[] = []
    for (const id of this.index.query(box)) {
      const it = this.board.get(id)
      if (!it) continue
      if (it.type === 'ink' && !inkIntersectsBox(it.points, it.x, it.y, box)) continue
      if (it.type === 'arrow' && !segmentIntersectsBox(it.a, it.b, box)) continue
      out.push(id)
    }
    return out
  }

  /** World bounds of all items. */
  contentBounds(): Box | null {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity
    for (const it of this.board.all()) {
      minX = Math.min(minX, it.x)
      minY = Math.min(minY, it.y)
      maxX = Math.max(maxX, it.x + it.w)
      maxY = Math.max(maxY, it.y + it.h)
    }
    return minX === Infinity ? null : { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
  }

  embedIsLive(id: string) {
    return this.liveEmbeds.has(id)
  }

  dispose() {
    for (const d of this.disposers) d()
    for (const v of this.views.values()) v.destroy()
    this.root.remove()
  }
}

export const inkHit = (pts: number[], ox: number, oy: number, p: Vec, r: number) => {
  if (pts.length < 6) return Math.hypot(pts[0] + ox - p.x, pts[1] + oy - p.y) <= r
  for (let i = 3; i < pts.length; i += 3) {
    const a = { x: pts[i - 3] + ox, y: pts[i - 2] + oy }
    const b = { x: pts[i] + ox, y: pts[i + 1] + oy }
    if (distToSegment(p, a, b) <= r) return true
  }
  return false
}

const inkIntersectsBox = (pts: number[], ox: number, oy: number, box: Box) => {
  for (let i = 0; i < pts.length; i += 3) {
    const x = pts[i] + ox
    const y = pts[i + 1] + oy
    if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) return true
  }
  return false
}

/** Shapes are hit inside their outline (ellipse and diamond use their real geometry). */
const shapeHit = (s: Extract<Item, { type: 'shape' }>, p: Vec, tol: number) => {
  const rx = s.w / 2 + tol
  const ry = s.h / 2 + tol
  const dx = Math.abs(p.x - (s.x + s.w / 2))
  const dy = Math.abs(p.y - (s.y + s.h / 2))
  if (s.kind === 'ellipse') return (dx / rx) ** 2 + (dy / ry) ** 2 <= 1
  if (s.kind === 'diamond') return dx / rx + dy / ry <= 1
  return dx <= rx && dy <= ry
}

const segmentIntersectsBox = (a: Vec, b: Vec, box: Box) => {
  // Sample along the segment; arrows are short relative to the brush.
  for (let t = 0; t <= 1; t += 0.05) {
    const x = a.x + (b.x - a.x) * t
    const y = a.y + (b.y - a.y) * t
    if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) return true
  }
  return false
}

export type { EmbedItem }
