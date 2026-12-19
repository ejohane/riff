import type { Board, Item } from '../core/board'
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
const EDITABLE = new Set(['note', 'doc', 'embed'])
const MIN_SIZE = 24

export class SelectTool implements Tool {
  readonly id = 'select'
  readonly cursor = 'default'
  state: 'idle' | 'pointing_item' | 'dragging' | 'pointing_canvas' | 'brushing' | 'resizing' = 'idle'
  private origin: Vec = { x: 0, y: 0 }
  private originScreen: Vec = { x: 0, y: 0 }
  private startPositions = new Map<string, Vec>()
  private pressed: Item | null = null
  private lastClick = { id: '', t: 0 }
  private brushBase = new Set<string>()
  private resizeStart: Item | null = null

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
    const hit = renderer.hitTest(p.world)
    if (hit) {
      const now = performance.now()
      if (this.lastClick.id === hit.id && now - this.lastClick.t < DOUBLE_CLICK_MS && EDITABLE.has(hit.type)) {
        state.select([hit.id])
        state.editing.value = hit.id
        this.lastClick = { id: '', t: 0 }
        this.state = 'idle'
        return
      }
      this.lastClick = { id: hit.id, t: now }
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
        for (const id of state.selection.peek()) {
          const it = board.get(id)
          if (it) this.startPositions.set(id, { x: it.x, y: it.y })
        }
        this.state = 'dragging'
      // falls through
      case 'dragging': {
        const dx = p.world.x - this.origin.x
        const dy = p.world.y - this.origin.y
        const patches = new Map<string, Partial<Item>>()
        for (const [id, s] of this.startPositions) patches.set(id, { x: s.x + dx, y: s.y + dy })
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

  onPointerUp() {
    if (this.state === 'dragging' || this.state === 'resizing') this.c.board.stopCapturing()
    this.c.state.brush.value = null
    this.state = 'idle'
    this.pressed = null
  }

  cancel() {
    this.onPointerUp()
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

export class RectTool implements Tool {
  readonly id = 'rect'
  readonly cursor = 'crosshair'
  state: 'idle' | 'pointing' | 'sizing' = 'idle'
  private origin: Vec = { x: 0, y: 0 }
  private originScreen: Vec = { x: 0, y: 0 }
  private created: string | null = null
  constructor(private c: ToolContext) {}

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
      this.created = this.c.board.create({ type: 'rect', x: this.origin.x, y: this.origin.y, w: 1, h: 1, color: this.c.state.color.peek() })
      this.state = 'sizing'
    }
    const b = boxFromPoints(this.origin, p.world)
    if (p.shift) b.w = b.h = Math.max(b.w, b.h)
    this.c.board.update(this.created!, b)
  }
  onPointerUp(p: PointerInfo) {
    const { board, state, setTool } = this.c
    if (this.state === 'pointing') {
      // A click places a default-size box.
      board.stopCapturing()
      this.created = board.create({ type: 'rect', x: p.world.x - 80, y: p.world.y - 60, w: 160, h: 120, color: state.color.peek() })
    }
    board.stopCapturing()
    if (this.created) state.select([this.created])
    this.state = 'idle'
    setTool('select')
  }
  cancel() {
    this.state = 'idle'
  }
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
