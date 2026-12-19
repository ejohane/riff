import type { ArrowItem, Board, Item } from '../core/board'
import { snapAngle } from '../core/arrows'
import type { Camera } from '../core/camera'
import { boxFromPoints, dist, type Vec } from '../core/geom'
import type { AppState, ToolId } from '../core/state'
import { normalizeInk } from '../render/ink'
import type { Renderer } from '../render/renderer'
import type { PointerInfo, Tool } from './types'

export interface ToolContext {
  board: Board
  camera: Camera
  state: AppState
  renderer: Renderer
  setTool: (t: ToolId) => void
}

const DRAG_THRESHOLD_PX = 3
const DOUBLE_CLICK_MS = 350
const EDITABLE = new Set(['note', 'doc', 'embed', 'shape', 'arrow', 'text'])
const MIN_SIZE = 24

export class SelectTool implements Tool {
  readonly id = 'select'
  readonly cursor = 'default'
  state: 'idle' | 'pointing_item' | 'dragging' | 'pointing_canvas' | 'brushing' | 'resizing' | 'dragging_arrow_end' = 'idle'
  private arrowEnd: { id: string; end: 'start' | 'end'; other: Vec } | null = null
  private lastCanvasClick = 0
  private pendingEdit = false
  private origin: Vec = { x: 0, y: 0 }
  private originScreen: Vec = { x: 0, y: 0 }
  private startPositions = new Map<string, Vec>()
  private pressed: Item | null = null
  private lastClick = { id: '', t: 0 }
  private brushBase = new Set<string>()
  private resizeStart: Item | null = null
  private arrowStarts = new Map<string, { start: Vec; end: Vec }>()

  constructor(private c: ToolContext) {}

  onPointerDown(p: PointerInfo) {
    const { state, renderer, board } = this.c
    this.origin = p.world
    this.originScreen = p.screen
    if (p.target === renderer.handle) {
      const id = [...state.selection.peek()][0]
      this.resizeStart = board.get(id) ?? null
      if (this.resizeStart) {
        board.stopCapturing()
        this.state = 'resizing'
        return
      }
    }
    const endEl = p.target as HTMLElement | null
    if (endEl?.classList?.contains('riff-arrow-handle')) {
      const id = [...state.selection.peek()][0]
      const ar = board.get(id)
      if (ar?.type === 'arrow') {
        const end = endEl.dataset.end as 'start' | 'end'
        board.stopCapturing()
        this.arrowEnd = { id, end, other: end === 'start' ? ar.b : ar.a }
        this.state = 'dragging_arrow_end'
        return
      }
    }
    const hit = renderer.hitTest(p.world)
    if (hit) {
      const now = performance.now()
      // A second press on the same item: if it is released without moving, it's a double-click.
      this.pendingEdit = this.lastClick.id === hit.id && now - this.lastClick.t < DOUBLE_CLICK_MS && EDITABLE.has(hit.type)
      this.lastClick = this.pendingEdit ? { id: '', t: 0 } : { id: hit.id, t: now }
      const sel = state.selection.peek()
      if (p.shift) {
        const next = new Set(sel)
        next.has(hit.id) ? next.delete(hit.id) : next.add(hit.id)
        state.select(next)
      } else if (!sel.has(hit.id)) state.select([hit.id])
      this.pressed = hit
      this.state = 'pointing_item'
    } else {
      this.lastClick = { id: '', t: 0 }
      const now = performance.now()
      if (now - this.lastCanvasClick < DOUBLE_CLICK_MS && !p.shift) {
        // Double-click on empty canvas: start typing there.
        this.lastCanvasClick = 0
        createTextAt(this.c, p.world)
        this.state = 'idle'
        return
      }
      this.lastCanvasClick = now
      this.brushBase = p.shift ? new Set(state.selection.peek()) : new Set()
      if (!p.shift) state.select([])
      this.state = 'pointing_canvas'
    }
  }

  onPointerMove(p: PointerInfo) {
    const { state, renderer, board } = this.c
    const moved = dist(p.screen, this.originScreen) > DRAG_THRESHOLD_PX
    switch (this.state) {
      case 'pointing_item':
        if (!moved) return
        board.stopCapturing()
        this.startPositions.clear()
        this.arrowStarts.clear()
        for (const id of state.selection.peek()) {
          const it = board.get(id)
          if (!it) continue
          this.startPositions.set(id, { x: it.x, y: it.y })
          // Unbound ends start where they are drawn; bound ends keep their raw point.
          if (it.type === 'arrow')
            this.arrowStarts.set(id, {
              start: it.startBind && state.selection.peek().has(it.startBind) ? it.start : it.a,
              end: it.endBind && state.selection.peek().has(it.endBind) ? it.end : it.b,
            })
        }
        this.state = 'dragging'
      // falls through
      case 'dragging': {
        const dx = p.world.x - this.origin.x
        const dy = p.world.y - this.origin.y
        const patches = new Map<string, Partial<Item>>()
        const moving = new Set(this.startPositions.keys())
        for (const [id, s] of this.startPositions) {
          const it = board.get(id)
          if (it?.type === 'arrow') {
            // Arrows move by their ends. An end stays attached only if its shape moves too.
            const o = this.arrowStarts.get(id)!
            patches.set(id, {
              start: { x: o.start.x + dx, y: o.start.y + dy },
              end: { x: o.end.x + dx, y: o.end.y + dy },
              startBind: it.startBind && moving.has(it.startBind) ? it.startBind : null,
              endBind: it.endBind && moving.has(it.endBind) ? it.endBind : null,
            })
          } else patches.set(id, { x: s.x + dx, y: s.y + dy })
        }
        board.updateMany(patches)
        return
      }
      case 'pointing_canvas':
        if (!moved) return
        this.state = 'brushing'
      // falls through
      case 'brushing': {
        state.brush.value = boxFromPoints(this.originScreen, p.screen)
        const hits = renderer.itemsInBox(boxFromPoints(this.origin, p.world))
        state.select(new Set([...this.brushBase, ...hits]))
        return
      }
      case 'dragging_arrow_end': {
        const e = this.arrowEnd!
        dragArrowEnd(this.c, e.id, e.end, p, e.other)
        return
      }
      case 'resizing': {
        const s = this.resizeStart!
        const w = Math.max(MIN_SIZE, s.w + p.world.x - this.origin.x)
        let h = Math.max(MIN_SIZE, s.h + p.world.y - this.origin.y)
        if (p.shift) h = (w * s.h) / s.w
        board.update(s.id, { w, h })
        return
      }
    }
  }

  onPointerUp(p: PointerInfo) {
    // Apply the release position too: a fast flick can end before its last move arrives.
    if (this.state === 'dragging' || this.state === 'brushing' || this.state === 'resizing' || this.state === 'dragging_arrow_end') this.onPointerMove(p)
    if (this.state === 'pointing_item' && this.pendingEdit && this.pressed) {
      this.c.state.select([this.pressed.id])
      this.c.state.editing.value = this.pressed.id
    }
    this.pendingEdit = false
    if (this.state === 'dragging' || this.state === 'resizing' || this.state === 'dragging_arrow_end') this.c.board.stopCapturing()
    this.c.state.brush.value = null
    this.c.state.bindHover.value = null
    this.arrowEnd = null
    this.state = 'idle'
    this.pressed = null
  }

  cancel() {
    this.state = 'idle'
    this.pendingEdit = false
    this.c.state.brush.value = null
    this.c.state.bindHover.value = null
    this.arrowEnd = null
    this.pressed = null
    this.c.board.stopCapturing()
  }

  get pressedItem() {
    return this.pressed
  }
}

export class DrawTool implements Tool {
  readonly id = 'draw'
  readonly cursor = 'crosshair'
  state: 'idle' | 'drawing' = 'idle'
  private pointerType = 'mouse'

  constructor(private c: ToolContext) {}

  onPointerDown(p: PointerInfo) {
    const { renderer, state } = this.c
    this.pointerType = p.pointerType
    renderer.liveInk.begin({
      color: state.color.peek(),
      size: state.inkSize.peek(),
      simulatePressure: p.pointerType !== 'pen',
    })
    this.state = 'drawing'
    this.addSamples(p)
  }

  private addSamples(p: PointerInfo) {
    const live = this.c.renderer.liveInk
    const pen = this.pointerType === 'pen'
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
    const size = state.inkSize.peek()
    const n = normalizeInk(pts, size)
    board.stopCapturing()
    board.create({
      type: 'ink',
      ...n,
      color: state.color.peek(),
      size,
      simulatePressure: this.pointerType !== 'pen',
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
    return { kind: state.shapeKind.peek(), color: state.color.peek(), fill: state.fill.peek(), text: '' }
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
    const b = boxFromPoints(this.origin, p.world)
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
    if (this.state === 'pointing') {
      // A click places a default-size shape, centred on the click.
      board.stopCapturing()
      const k = state.shapeKind.peek()
      const w = k === 'rect' ? 160 : 140
      const h = k === 'rect' ? 100 : 120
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

/** Shared by the select tool's arrow handles and the arrow tool: move one end and (re)bind it. */
export const dragArrowEnd = (c: ToolContext, id: string, end: 'start' | 'end', p: PointerInfo, from?: Vec) => {
  const { board, renderer, state } = c
  const target = p.alt ? undefined : renderer.bindTargetAt(p.world)
  const ar = board.get(id) as ArrowItem | undefined
  const otherBind = ar ? (end === 'start' ? ar.endBind : ar.startBind) : null
  // An arrow can't attach both ends to the same shape.
  const bind = target && target.id !== otherBind ? target.id : null
  let pt = p.world
  if (p.shift && from) pt = snapAngle(from, pt)
  state.bindHover.value = bind
  board.update(id, end === 'start' ? { start: pt, startBind: bind } : { end: pt, endBind: bind })
}

export class ArrowTool implements Tool {
  readonly cursor = 'crosshair'
  state: 'idle' | 'pointing' | 'dragging' = 'idle'
  private created: string | null = null
  private originScreen: Vec = { x: 0, y: 0 }
  private origin: Vec = { x: 0, y: 0 }

  constructor(
    private c: ToolContext,
    readonly id: 'arrow' | 'line',
  ) {}

  onPointerDown(p: PointerInfo) {
    this.origin = p.world
    this.originScreen = p.screen
    this.created = null
    this.state = 'pointing'
  }

  private create(p: PointerInfo) {
    const { board, state, renderer } = this.c
    board.stopCapturing()
    const startTarget = p.alt ? undefined : renderer.bindTargetAt(this.origin)
    this.created = board.create({
      type: 'arrow',
      x: this.origin.x,
      y: this.origin.y,
      w: 1,
      h: 1,
      start: this.origin,
      end: this.origin,
      a: this.origin,
      b: this.origin,
      startBind: startTarget?.id ?? null,
      endBind: null,
      startHead: 'none',
      endHead: this.id === 'arrow' ? 'arrow' : 'none',
      color: state.color.peek(),
      size: 2.5,
      text: '',
    })
  }

  onPointerMove(p: PointerInfo) {
    if (this.state === 'idle') return
    if (this.state === 'pointing') {
      if (dist(p.screen, this.originScreen) < DRAG_THRESHOLD_PX) return
      this.create(p)
      this.state = 'dragging'
    }
    dragArrowEnd(this.c, this.created!, 'end', p, this.origin)
  }

  onPointerUp(p: PointerInfo) {
    const { board, state, setTool } = this.c
    if (this.state === 'dragging') this.onPointerMove(p)
    if (this.state === 'pointing') {
      // A click makes a default-length arrow pointing right.
      this.create(p)
      board.update(this.created!, { end: { x: this.origin.x + 160, y: this.origin.y } })
    }
    state.bindHover.value = null
    board.stopCapturing()
    this.state = 'idle'
    setTool('select')
    if (this.created) state.select([this.created])
  }

  cancel() {
    this.c.state.bindHover.value = null
    this.state = 'idle'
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
  const fontSize = 24
  board.stopCapturing()
  const id = board.create({ type: 'text', x: at.x, y: at.y - fontSize * 0.65, w: 24, h: fontSize * 1.3, text: '', color: state.color.peek(), fontSize })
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
    const id = board.create({ type: 'note', x: p.world.x - 100, y: p.world.y - 100, w: 200, h: 200, text: '', color: NOTE_COLORS[0] })
    board.stopCapturing()
    setTool('select')
    state.select([id])
    state.editing.value = id
  }
  cancel() {}
}
