import type { ArrowItem, Board, Item } from '../core/board'
import { itemBox } from '../core/board'
import { canDive, canEdit } from '../core/itemTypes'
import { boxContainsBox, boxUnion } from '../core/geom'
import { frameCenter, snapRotation, type Frame } from '../core/rotation'
import { snapBox, snapPoint } from '../core/snap'
import { movePatches, resizePatches, rotatePatches } from '../core/transform'
import { HANDLE_POS, selectionFrame, type HandleId } from '../render/overlay'
import { GRID } from '../render/renderer'
import { arrowGeometry, arrowShape, defaultBend, snapAngle, type Anchor } from '../core/arrows'
import { anchorInside } from '../core/attach'
import { unitFor, type Camera } from '../core/camera'
import { boxFromPoints, dist, type Vec } from '../core/geom'
import { ARROW_LABEL_SIZES, LABEL_SIZES, TEXT_SIZES, type AppState, type ToolId } from '../core/state'
import { normalizeInk } from '../render/ink'
import type { Renderer } from '../render/renderer'
import type { PointerInfo, Tool } from './types'

export interface ToolContext {
  board: Board
  camera: Camera
  state: AppState
  renderer: Renderer
  setTool: (t: ToolId) => void
  /** Glide into an item until it fills the screen. */
  dive?: (id: string) => void
}

/** Size unit for new items at the current zoom (see unitFor). */
const unit = (c: ToolContext) => unitFor(c.camera.z)

const DRAG_THRESHOLD_PX = 3
const DOUBLE_CLICK_MS = 350

type SelectState =
  | 'idle'
  | 'pointing_item'
  | 'dragging'
  | 'pointing_empty'
  | 'brushing'
  | 'resizing'
  | 'rotating'
  | 'dragging_arrow_end'
  | 'dragging_arrow_mid'

const SNAP_PX = 6

export class SelectTool implements Tool {
  readonly id = 'select'
  readonly cursor = 'default'
  state: SelectState = 'idle'
  private origin: Vec = { x: 0, y: 0 }
  private originScreen: Vec = { x: 0, y: 0 }
  private snapshot: Item[] = []
  /** The selection itself, without the items that belong to it. */
  private primary: Item[] = []
  private frame: Frame | null = null
  private handle: [number, number] = [0, 0]
  private pivot: Vec = { x: 0, y: 0 }
  private startAngle = 0
  private pressed: Item | null = null
  private lastClick = { id: '', t: 0 }
  private lastEmptyClick = 0
  private pendingText = false
  private lastEmptyClickAt: Vec = { x: 0, y: 0 }
  private pendingEdit = false
  /** The pressed arrow middle has really moved. */
  private bending = false
  private brushBase = new Set<string>()
  private arrowEnd: { id: string; end: 'start' | 'end'; other: FixedEnd } | null = null

  constructor(private c: ToolContext) {}

  private selectedItems(): Item[] {
    return [...this.c.state.selection.peek()].map((id) => this.c.board.get(id)).filter((i): i is Item => !!i)
  }

  /** Items plus everything that belongs to them (ink in a document's margin moves with it). */
  private withChildren(items: Item[]): Item[] {
    const ids = this.c.board.withDescendants(items.map((i) => i.id))
    return ids.map((id) => this.c.board.get(id)).filter((i): i is Item => !!i)
  }

  /** Clicking one member of a group selects the whole group. */
  private withGroup(it: Item): string[] {
    if (!it.groupId) return [it.id]
    return this.c.board.all().filter((o) => o.groupId === it.groupId).map((o) => o.id)
  }

  onHover(p: PointerInfo) {
    const hit = this.c.renderer.hitTest(p.world)
    const id = hit?.id ?? null
    if (this.c.state.hover.peek() !== id) this.c.state.hover.value = id
  }

  onPointerDown(p: PointerInfo) {
    const { state, renderer, board } = this.c
    this.origin = p.world
    this.originScreen = p.screen
    state.hover.value = null
    const handle = (p.target as HTMLElement | null)?.dataset?.handle as HandleId | undefined
    if (handle) {
      const items = this.selectedItems()
      board.stopCapturing()
      this.primary = items
      this.snapshot = this.withChildren(items)
      if (handle === 'start' || handle === 'end') {
        const ar = items[0]
        if (ar?.type === 'arrow') {
          this.arrowEnd = {
            id: ar.id,
            end: handle,
            other: handle === 'start' ? { bind: ar.endBind, at: ar.endAt ?? null, p: ar.b } : { bind: ar.startBind, at: ar.startAt ?? null, p: ar.a },
          }
          board.beginGesture()
          this.state = 'dragging_arrow_end'
          return
        }
      } else if (handle === 'mid') {
        if (items[0]?.type === 'arrow') {
          // The handle sits where the label goes, so a double-click on it edits the label.
          const now = performance.now()
          this.pendingEdit = this.lastClick.id === items[0].id && now - this.lastClick.t < DOUBLE_CLICK_MS
          this.lastClick = { id: items[0].id, t: now }
          this.bending = false
          board.beginGesture()
          this.state = 'dragging_arrow_mid'
          return
        }
      } else {
        this.frame = selectionFrame(items)
        if (this.frame) {
          if (handle === 'rot') {
            this.pivot = frameCenter(this.frame)
            this.startAngle = Math.atan2(p.world.y - this.pivot.y, p.world.x - this.pivot.x)
            this.state = 'rotating'
          } else {
            this.handle = HANDLE_POS[handle]
            this.state = 'resizing'
          }
          return
        }
      }
    }
    const hit = renderer.hitTest(p.world)
    if (hit) {
      const now = performance.now()
      // A second press on the same item: if it is released without moving, it's a double-click.
      this.pendingEdit = this.lastClick.id === hit.id && now - this.lastClick.t < DOUBLE_CLICK_MS && canEdit(hit)
      this.lastClick = this.pendingEdit ? { id: '', t: 0 } : { id: hit.id, t: now }
      const sel = state.selection.peek()
      const ids = this.withGroup(hit)
      if (p.shift) {
        const next = new Set(sel)
        const on = !sel.has(hit.id)
        for (const id of ids) on ? next.add(id) : next.delete(id)
        state.select(next)
      } else if (!sel.has(hit.id)) state.select(ids)
      this.pressed = hit
      this.state = 'pointing_item'
    } else {
      this.lastClick = { id: '', t: 0 }
      const now = performance.now()
      const near = Math.hypot(p.screen.x - this.lastEmptyClickAt.x, p.screen.y - this.lastEmptyClickAt.y) < 8
      if (now - this.lastEmptyClick < DOUBLE_CLICK_MS && near && !p.shift) {
        // Double-click on an empty spot: start typing there, once the press
        // ends without moving (a press that drags is a brush, not a double-click).
        this.lastEmptyClick = 0
        this.pendingText = true
        this.state = 'pointing_empty'
        return
      }
      this.lastEmptyClick = now
      this.lastEmptyClickAt = p.screen
      this.brushBase = p.shift ? new Set(state.selection.peek()) : new Set()
      if (!p.shift) state.select([])
      this.state = 'pointing_empty'
    }
  }

  /** Boxes to snap to: visible, unselected items other than arrows and ink. */
  private snapTargets(exclude: Set<string>) {
    const { renderer, camera, board } = this.c
    const out = []
    for (const id of renderer.index.query(camera.viewportWorld())) {
      if (exclude.has(id)) continue
      const it = board.get(id)
      if (!it || it.type === 'arrow' || it.type === 'ink' || renderer.aroundFocus(it) || renderer.outsidePage(it) || renderer.hidden(id)) continue
      out.push(itemBox(it))
    }
    return out
  }

  private snapping(p: PointerInfo) {
    return !p.meta
  }

  onPointerMove(p: PointerInfo): void {
    const { state, renderer, board, camera } = this.c
    const moved = dist(p.screen, this.originScreen) > DRAG_THRESHOLD_PX
    const grid = state.grid.peek() ? GRID : 0
    switch (this.state) {
      case 'pointing_item':
        if (!moved) return
        board.stopCapturing()
        this.primary = this.selectedItems()
        this.snapshot = this.withChildren(this.primary)
        if (this.primary.length === 1 && this.primary[0].type === 'arrow' && this.primary[0].startBind && this.primary[0].endBind) {
          // Attached at both ends it has nowhere to go, so pulling on it bends it.
          this.bending = true
          board.beginGesture()
          this.state = 'dragging_arrow_mid'
          return this.onPointerMove(p)
        }
        renderer.lift(this.primary.map((i) => i.id))
        this.state = 'dragging'
      // falls through
      case 'dragging': {
        let dx = p.world.x - this.origin.x
        let dy = p.world.y - this.origin.y
        if (p.shift) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0)
        state.guides.value = []
        if (this.snapping(p)) {
          const nonArrows = this.primary.filter((i) => i.type !== 'arrow')
          const b = boxUnion(nonArrows.map(itemBox))
          if (b) {
            const r = snapBox({ ...b, x: b.x + dx, y: b.y + dy }, this.snapTargets(new Set(this.snapshot.map((i) => i.id))), SNAP_PX / camera.z, grid)
            dx += r.dx
            dy += r.dy
            state.guides.value = r.guides
          }
        }
        board.updateMany(movePatches(this.snapshot, dx, dy))
        return
      }
      case 'pointing_empty':
        if (!moved) return
        this.state = 'brushing'
      // falls through
      case 'brushing': {
        state.brush.value = boxFromPoints(this.originScreen, p.screen)
        const hits = new Set<string>()
        for (const id of renderer.itemsInBox(boxFromPoints(this.origin, p.world))) {
          const it = board.get(id)
          if (it) for (const g of this.withGroup(it)) hits.add(g)
        }
        state.select(new Set([...this.brushBase, ...hits]))
        return
      }
      case 'resizing': {
        const f = this.frame!
        let pt = p.world
        state.guides.value = []
        if (this.snapping(p) && !f.rot) {
          const r = snapPoint(pt, this.snapTargets(new Set(this.snapshot.map((i) => i.id))), SNAP_PX / camera.z, grid)
          pt = { x: this.handle[0] ? r.p.x : pt.x, y: this.handle[1] ? r.p.y : pt.y }
          state.guides.value = r.guides.filter((g) => (g.x1 === g.x2 ? this.handle[0] : this.handle[1]))
        }
        board.updateMany(resizePatches(this.snapshot, f, this.handle[0], this.handle[1], pt, { shift: p.shift, alt: p.alt, lockAspect: this.primary.length > 1 || this.primary.some((i) => i.type === 'ink' || i.type === 'text') ? undefined : false }))
        return
      }
      case 'rotating': {
        let delta = Math.atan2(p.world.y - this.pivot.y, p.world.x - this.pivot.x) - this.startAngle
        if (p.shift) {
          const base = this.snapshot.length === 1 ? this.snapshot[0].rot ?? 0 : 0
          delta = snapRotation(base + delta) - base
        }
        board.updateMany(rotatePatches(this.snapshot, this.pivot, delta))
        return
      }
      case 'dragging_arrow_end': {
        const e = this.arrowEnd!
        placeArrowEnd(this.c, e.id, e.end, p, e.other)
        return
      }
      case 'dragging_arrow_mid': {
        this.bending ||= moved
        if (!this.bending) return
        // The line keeps its distance to the pointer, wherever it was grabbed.
        const ar = this.snapshot[0] as ArrowItem
        const d = { x: p.world.x - this.origin.x, y: p.world.y - this.origin.y }
        if (ar.route === 'elbow') {
          if (arrowGeometry(arrowShape(ar)).bendable) board.update(ar.id, { bend: (ar.path?.bend ?? ar.bend ?? 0) + d[ar.axis ?? 'x'] })
        } else {
          const len = Math.hypot(ar.b.x - ar.a.x, ar.b.y - ar.a.y) || 1
          const n = { x: -(ar.b.y - ar.a.y) / len, y: (ar.b.x - ar.a.x) / len }
          let bend = (ar.route === 'curve' ? ar.bend ?? 0 : 0) + d.x * n.x + d.y * n.y
          if (Math.abs(bend) < SNAP_PX / camera.z) bend = 0
          board.update(ar.id, { route: bend ? 'curve' : 'straight', bend })
        }
        return
      }
    }
  }

  onPointerUp(p: PointerInfo) {
    // Apply the release position too: a fast flick can end before its last move arrives.
    if (this.state === 'dragging' || this.state === 'brushing' || this.state === 'resizing' || this.state === 'rotating' || this.state === 'dragging_arrow_end' || this.state === 'dragging_arrow_mid')
      this.onPointerMove(p)
    if (this.state === 'dragging_arrow_mid' && !this.bending && this.pendingEdit) {
      this.lastClick = { id: '', t: 0 }
      this.c.state.editing.value = this.snapshot[0].id
    }
    if (this.state === 'dragging') this.dropOut(p.world)
    if (this.state === 'pointing_empty' && this.pendingText) createTextAt(this.c, this.origin)
    if (this.state === 'pointing_item' && this.pressed && !p.shift) {
      if (this.pendingEdit) {
        this.c.state.select([this.pressed.id])
        // Double-clicking a document, embed or board dives into it; once
        // inside, a double-click edits it. An app big enough to use is used
        // where it is, so what it changes on the board stays in sight.
        if (canDive(this.pressed) && this.c.dive && this.c.state.focus.peek() !== this.pressed.id && !this.usableHere(this.pressed)) this.c.dive(this.pressed.id)
        else this.c.state.editing.value = this.pressed.id
      } else if (this.pressed.groupId === undefined || this.pressed.groupId === null) {
        // Clicking one item of a multi-selection without dragging selects just it.
        if (this.c.state.selection.peek().size > 1) this.c.state.select([this.pressed.id])
      }
    }
    this.finish()
  }

  private usableHere(it: Item) {
    if (it.type !== 'app' || this.c.camera.z * (it.s ?? 1) < 0.6) return false
    // Clear of Riff's own bars at the top and bottom, or its buttons there couldn't be reached.
    const { h, w } = this.c.camera.viewport.peek()
    const a = this.c.camera.worldToScreen(it)
    const b = this.c.camera.worldToScreen({ x: it.x + it.w, y: it.y + it.h })
    return a.x >= 0 && a.y >= 60 && b.x <= w && b.y <= h - 130
  }

  /**
   * Dragged out of a nested board you are looking at from outside: the item
   * now belongs to the board it was dropped on, rather than vanishing past
   * the edge of the one it came from.
   */
  private dropOut(at: Vec) {
    const { board, renderer } = this.c
    const moved = new Set(this.primary.map((i) => i.id))
    const patches = new Map<string, Partial<Item>>()
    for (const it of this.primary) {
      // Its parent is coming along: it stays with it.
      if (board.ancestors(it.id).some((a) => moved.has(a.id))) continue
      const home = renderer.homeAt(it, at)
      if (home !== (it.parentId ?? null)) patches.set(it.id, { parentId: home })
    }
    if (patches.size) board.updateMany(patches)
  }

  private finish() {
    this.c.renderer.lift(null)
    if (this.state !== 'idle' && this.state !== 'pointing_item' && this.state !== 'pointing_empty') this.c.board.stopCapturing()
    this.pendingEdit = false
    this.pendingText = false
    this.c.state.brush.value = null
    this.c.board.endGesture()
    this.c.state.attach.value = null
    this.c.state.guides.value = []
    this.arrowEnd = null
    this.pressed = null
    this.snapshot = []
    this.state = 'idle'
  }

  cancel() {
    this.finish()
  }
}

export class DrawTool implements Tool {
  readonly cursor = 'crosshair'
  state: 'idle' | 'drawing' = 'idle'
  private pointerType = 'mouse'

  constructor(
    private c: ToolContext,
    readonly id: 'draw' | 'highlight' = 'draw',
  ) {}

  private get highlight() {
    return this.id === 'highlight'
  }

  private size() {
    // Ink width follows the stroke-size setting; highlighter strokes are much wider.
    const s = this.c.state.strokeSize.peek() * unit(this.c)
    return this.highlight ? s * 7 : s * 2.4
  }

  onPointerDown(p: PointerInfo) {
    const { renderer, state } = this.c
    this.pointerType = p.pointerType
    renderer.liveInk.begin({
      color: state.color.peek(),
      size: this.size(),
      simulatePressure: p.pointerType !== 'pen' && !this.highlight,
      highlight: this.highlight,
    })
    this.state = 'drawing'
    this.addSamples(p)
  }

  private addSamples(p: PointerInfo) {
    const live = this.c.renderer.liveInk
    const pen = this.pointerType === 'pen' && !this.highlight
    for (const s of p.samples) live.add(s.world.x, s.world.y, pen ? s.pressure : 0.5, s.timeStamp)
    const pred: number[] = []
    for (const s of p.predicted) pred.push(s.world.x, s.world.y, pen ? s.pressure : 0.5)
    live.setPredicted(pred)
  }

  onPointerMove(p: PointerInfo) {
    if (this.state === 'drawing') this.addSamples(p)
  }

  onPointerUp(p: PointerInfo) {
    if (this.state !== 'drawing') return
    this.addSamples({ ...p, predicted: [] })
    const pts = this.c.renderer.liveInk.end()
    this.state = 'idle'
    if (pts.length < 3) return
    const { board, state } = this.c
    const size = this.size()
    const n = normalizeInk(pts, size)
    board.stopCapturing()
    board.create({
      type: 'ink',
      ...n,
      color: state.color.peek(),
      size,
      simulatePressure: this.pointerType !== 'pen' && !this.highlight,
      ...(this.highlight ? { highlight: true } : {}),
    })
    board.stopCapturing()
  }

  cancel() {
    this.c.renderer.liveInk.cancel()
    this.state = 'idle'
  }
}

export class EraserTool implements Tool {
  readonly id = 'eraser'
  readonly cursor = 'cell'
  state: 'idle' | 'erasing' = 'idle'
  constructor(private c: ToolContext) {}

  onPointerDown(p: PointerInfo) {
    this.c.board.stopCapturing()
    this.state = 'erasing'
    this.erase(p)
  }
  onPointerMove(p: PointerInfo) {
    if (this.state === 'erasing') this.erase(p)
  }
  private erase(p: PointerInfo) {
    const hits = new Set<string>()
    for (const s of p.samples) {
      const hit = this.c.renderer.hitTest(s.world, 8)
      if (hit && hit.type === 'ink') hits.add(hit.id)
    }
    if (hits.size) this.c.board.delete(hits)
  }
  onPointerUp() {
    this.c.board.stopCapturing()
    this.state = 'idle'
  }
  cancel() {
    this.onPointerUp()
  }
}

export class HandTool implements Tool {
  readonly id = 'hand'
  readonly cursor = 'grab'
  state: 'idle' | 'panning' = 'idle'
  private last: Vec = { x: 0, y: 0 }
  constructor(private c: ToolContext) {}
  onPointerDown(p: PointerInfo) {
    this.last = p.screen
    this.state = 'panning'
  }
  onPointerMove(p: PointerInfo) {
    if (this.state !== 'panning') return
    this.c.camera.panBy(p.screen.x - this.last.x, p.screen.y - this.last.y)
    this.last = p.screen
  }
  onPointerUp() {
    this.state = 'idle'
  }
  cancel() {
    this.state = 'idle'
  }
}

export class ShapeTool implements Tool {
  readonly id = 'shape'
  readonly cursor = 'crosshair'
  state: 'idle' | 'pointing' | 'sizing' = 'idle'
  private origin: Vec = { x: 0, y: 0 }
  private originScreen: Vec = { x: 0, y: 0 }
  private created: string | null = null
  constructor(private c: ToolContext) {}

  private style() {
    const { state } = this.c
    const u = unit(this.c)
    return {
      kind: state.shapeKind.peek(),
      color: state.color.peek(),
      fill: state.fill.peek(),
      text: '',
      size: state.strokeSize.peek() * u,
      dash: state.dash.peek(),
      fontSize: LABEL_SIZES[state.textSize.peek()] * u,
      align: state.align.peek(),
    }
  }

  onPointerDown(p: PointerInfo) {
    this.origin = p.world
    this.originScreen = p.screen
    this.created = null
    this.state = 'pointing'
  }
  onPointerMove(p: PointerInfo) {
    if (this.state === 'idle') return
    if (this.state === 'pointing') {
      if (dist(p.screen, this.originScreen) < DRAG_THRESHOLD_PX) return
      this.c.board.stopCapturing()
      this.created = this.c.board.create({ type: 'shape', x: this.origin.x, y: this.origin.y, w: 1, h: 1, ...this.style() })
      this.state = 'sizing'
    }
    let pt = p.world
    if (!p.meta) {
      const { renderer, camera, board, state } = this.c
      const targets = [...renderer.index.query(camera.viewportWorld())]
        .filter((id) => id !== this.created)
        .map((id) => board.get(id))
        .filter((i): i is Item => !!i && i.type !== 'arrow' && i.type !== 'ink' && !renderer.aroundFocus(i) && !renderer.outsidePage(i) && !renderer.hidden(i.id))
        .map(itemBox)
      const r = snapPoint(pt, targets, 6 / camera.z, state.grid.peek() ? GRID : 0)
      pt = r.p
      state.guides.value = r.guides
    }
    const b = boxFromPoints(this.origin, pt)
    if (p.shift) {
      const s = Math.max(b.w, b.h)
      if (p.world.x < this.origin.x) b.x = this.origin.x - s
      if (p.world.y < this.origin.y) b.y = this.origin.y - s
      b.w = b.h = s
    }
    if (p.alt) {
      b.x = this.origin.x - b.w
      b.y = this.origin.y - b.h
      b.w *= 2
      b.h *= 2
    }
    this.c.board.update(this.created!, { ...b, w: Math.max(1, b.w), h: Math.max(1, b.h) })
  }
  onPointerUp(p: PointerInfo) {
    const { board, state, setTool } = this.c
    if (this.state === 'sizing') this.onPointerMove(p)
    state.guides.value = []
    if (this.state === 'pointing') {
      // A click places a default-size shape, centred on the click.
      board.stopCapturing()
      const k = state.shapeKind.peek()
      const u = unit(this.c)
      const w = (k === 'rect' ? 160 : 140) * u
      const h = (k === 'rect' ? 100 : 120) * u
      this.created = board.create({ type: 'shape', x: p.world.x - w / 2, y: p.world.y - h / 2, w, h, ...this.style() })
    }
    board.stopCapturing()
    this.state = 'idle'
    setTool('select')
    if (this.created) state.select([this.created])
  }
  cancel() {
    this.state = 'idle'
  }
}

/** An arrow end that is staying where it is while the other one is placed. */
interface FixedEnd {
  bind: string | null
  at: Anchor | null
  p: Vec
}

const holds = (outer: Item, inner: Item) => boxContainsBox(itemBox(outer), itemBox(inner))

/**
 * Put one end of an arrow at the pointer and attach it to what is there.
 * Shared by the arrow tool and the end handles. Cmd/Ctrl attaches to nothing,
 * Alt to the exact spot inside an item, Shift keeps to 15 degree steps.
 * `other` is the far end as it was when the drag began.
 */
export const placeArrowEnd = (c: ToolContext, id: string, end: 'start' | 'end', p: PointerInfo, other: FixedEnd) => {
  const { board, renderer, state } = c
  const ar = board.get(id) as ArrowItem | undefined
  if (!ar) return
  const farItem = other.bind ? board.get(other.bind) : undefined
  // An end on a whole item aims from its middle.
  const from = farItem && !other.at ? frameCenter(farItem) : end === 'start' ? ar.b : ar.a
  const pt = p.shift ? snapAngle(from, p.world) : p.world
  let hit = p.meta ? null : renderer.attachAt(pt, { inside: p.alt, touch: p.pointerType === 'touch' })
  let far = other.at
  const target = hit?.id ? board.get(hit.id) : undefined
  if (hit && target && farItem) {
    // Both ends in one item, or one item sitting inside the other: "the whole
    // item" would send the arrow out to its edge, so keep to the exact spots.
    const same = target.id === farItem.id
    if (hit.mode === 'item' && (same || holds(target, farItem))) hit = { ...hit, mode: 'inside', at: anchorInside(target, pt), point: pt }
    if (!far && (same || holds(farItem, target))) far = anchorInside(farItem, other.p)
  }
  state.attach.value = hit
  const bind = hit?.id ?? null
  const at = hit?.at ?? null
  const patch: Partial<ArrowItem> = end === 'start' ? { start: pt, startBind: bind, startAt: at, endAt: far } : { end: pt, endBind: bind, endAt: at, startAt: far }
  // A dragged elbow segment belonged to the old way round.
  if (ar.route === 'elbow' && ar.bend && bind !== (end === 'start' ? ar.startBind : ar.endBind)) patch.bend = 0
  board.update(id, patch)
}

const DEFAULT_ARROW = 160

/**
 * Press and drag from one place to the other, or click once at each. The item
 * under the pointer lights up before anything is pressed, so you can see
 * where the arrow will start.
 */
export class ArrowTool implements Tool {
  readonly cursor = 'crosshair'
  state: 'idle' | 'pointing' | 'dragging' | 'placing' | 'landing' = 'idle'
  private created: string | null = null
  private originScreen: Vec = { x: 0, y: 0 }
  private from: FixedEnd = { bind: null, at: null, p: { x: 0, y: 0 } }
  private clickedAt = 0

  constructor(
    private c: ToolContext,
    readonly id: 'arrow' | 'line',
  ) {}

  private attachAt(p: PointerInfo) {
    return p.meta ? null : this.c.renderer.attachAt(p.world, { inside: p.alt, touch: p.pointerType === 'touch' })
  }

  onHover(p: PointerInfo) {
    if (this.state === 'placing') this.follow(p)
    else if (this.state === 'idle') this.c.state.attach.value = this.attachAt(p)
  }

  onPointerDown(p: PointerInfo) {
    if (this.state === 'placing') {
      // The second click: this is where it ends.
      this.state = 'landing'
      this.follow(p)
      return
    }
    const hit = this.attachAt(p)
    this.from = { bind: hit?.id ?? null, at: hit?.at ?? null, p: p.world }
    this.c.state.attachFrom.value = hit ?? { id: null, mode: 'free', at: null, point: p.world, side: -1 }
    this.c.state.attach.value = null
    this.originScreen = p.screen
    this.clickedAt = p.timeStamp
    this.created = null
    this.state = 'pointing'
  }

  private create() {
    const { board, state } = this.c
    const { p, bind, at } = this.from
    const u = unit(this.c)
    board.beginGesture()
    this.created = board.create({
      type: 'arrow',
      x: p.x,
      y: p.y,
      w: 1,
      h: 1,
      start: p,
      end: p,
      a: p,
      b: p,
      startBind: bind,
      endBind: null,
      startAt: at,
      endAt: null,
      startHead: this.id === 'arrow' ? state.startHead.peek() : 'none',
      endHead: this.id === 'arrow' ? state.endHead.peek() : 'none',
      color: state.color.peek(),
      size: state.strokeSize.peek() * u,
      dash: state.dash.peek(),
      route: state.route.peek(),
      bend: 0,
      u,
      fontSize: ARROW_LABEL_SIZES[state.textSize.peek()] * u,
      text: '',
    })
  }

  /** Bring the end to the pointer, once it has really moved. */
  private follow(p: PointerInfo) {
    if (!this.created) {
      if (dist(p.screen, this.originScreen) < DRAG_THRESHOLD_PX) return
      this.create()
    }
    const { board } = this.c
    placeArrowEnd(this.c, this.created!, 'end', p, this.from)
    const ar = board.get(this.created!) as ArrowItem | undefined
    if (ar?.route === 'curve') board.update(ar.id, { bend: defaultBend(this.from.p, ar.end) })
  }

  onPointerMove(p: PointerInfo) {
    if (this.state === 'idle') return
    this.follow(p)
    if (this.created && this.state === 'pointing') this.state = 'dragging'
  }

  onPointerUp(p: PointerInfo) {
    if (this.state === 'idle') return
    this.onPointerMove(p)
    if (this.state === 'pointing') {
      // Just a click: the arrow now follows the pointer until the next one.
      this.state = 'placing'
      return
    }
    if (!this.created) {
      if (p.timeStamp - this.clickedAt > DOUBLE_CLICK_MS * 2) {
        // Clicked the same spot again: nothing to draw yet.
        this.state = 'placing'
        return
      }
      // A double-click makes a default-length arrow pointing right.
      this.create()
      const end = { x: this.from.p.x + DEFAULT_ARROW * unit(this.c), y: this.from.p.y }
      this.c.board.update(this.created!, { end })
    }
    const made = this.created!
    this.created = null
    this.reset()
    this.c.board.endGesture()
    this.c.setTool('select')
    this.c.state.select([made])
  }

  private reset() {
    this.c.state.attach.value = null
    this.c.state.attachFrom.value = null
    this.state = 'idle'
  }

  /** Esc, another tool, or a pinch: an unfinished arrow goes away. */
  cancel() {
    if (this.created) this.c.board.endGesture(false)
    this.created = null
    this.reset()
  }
}

export class TextTool implements Tool {
  readonly id = 'text'
  readonly cursor = 'text'
  state: 'idle' = 'idle'
  constructor(private c: ToolContext) {}
  onPointerDown() {}
  onPointerMove() {}
  onPointerUp(p: PointerInfo) {
    createTextAt(this.c, p.world)
    this.c.setTool('select')
  }
  cancel() {}
}

export const createTextAt = (c: ToolContext, at: Vec) => {
  const { board, state } = c
  const u = unit(c)
  const fontSize = TEXT_SIZES[state.textSize.peek()] * u
  board.stopCapturing()
  const id = board.create({ type: 'text', x: at.x, y: at.y - fontSize * 0.65, w: 24 * u, h: fontSize * 1.3, text: '', color: state.color.peek(), fontSize, align: 'start' })
  state.select([id])
  state.editing.value = id
  return id
}

export const NOTE_COLORS = ['#fff3a3', '#ffd6e0', '#c9f2d6', '#cfe4ff']

export class NoteTool implements Tool {
  readonly id = 'note'
  readonly cursor = 'crosshair'
  state: 'idle' = 'idle'
  constructor(private c: ToolContext) {}
  onPointerDown() {}
  onPointerMove() {}
  onPointerUp(p: PointerInfo) {
    const { board, state, setTool } = this.c
    board.stopCapturing()
    const u = unit(this.c)
    const id = board.create({ type: 'note', x: p.world.x - 100 * u, y: p.world.y - 100 * u, w: 200 * u, h: 200 * u, s: u, text: '', color: NOTE_COLORS[0] })
    board.stopCapturing()
    setTool('select')
    state.select([id])
    state.editing.value = id
  }
  cancel() {}
}
