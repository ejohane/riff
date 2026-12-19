import type { Box } from '../core/geom'
import { itemBox } from '../core/board'
import type { ToolContext } from '../tools/tools'
import type { PointerInfo, Tool } from '../tools/types'
import type { CommentLayer } from './ui'

const DRAG_PX = 5

/**
 * The comment tool: click an item to comment on it, drag around an area to
 * comment on everything in it, or click an empty spot. Works at any depth:
 * inside a nested board the comment belongs to that board.
 */
export class CommentTool implements Tool {
  readonly id = 'comment'
  readonly cursor = 'crosshair'
  state: 'idle' | 'pressing' | 'dragging' = 'idle'
  private start = { x: 0, y: 0 }
  private startScreen = { x: 0, y: 0 }

  constructor(
    private c: ToolContext,
    private layer: () => CommentLayer,
  ) {}

  onPointerDown(p: PointerInfo) {
    this.state = 'pressing'
    this.start = p.world
    this.startScreen = p.screen
  }

  onPointerMove(p: PointerInfo) {
    if (this.state === 'idle') return
    const dx = p.screen.x - this.startScreen.x
    const dy = p.screen.y - this.startScreen.y
    if (this.state === 'pressing' && Math.hypot(dx, dy) > DRAG_PX) this.state = 'dragging'
    if (this.state === 'dragging')
      this.c.state.brush.value = { x: Math.min(p.screen.x, this.startScreen.x), y: Math.min(p.screen.y, this.startScreen.y), w: Math.abs(dx), h: Math.abs(dy) }
  }

  onPointerUp(p: PointerInfo) {
    const was = this.state
    this.state = 'idle'
    this.c.state.brush.value = null
    if (was === 'idle') return
    const focus = this.c.state.focus.peek()
    if (was === 'dragging') {
      const area: Box = { x: Math.min(p.world.x, this.start.x), y: Math.min(p.world.y, this.start.y), w: Math.abs(p.world.x - this.start.x), h: Math.abs(p.world.y - this.start.y) }
      this.layer().startDraft({ anchor: 'region', x: area.x + area.w, y: area.y, area, parentId: focus })
      return
    }
    const hit = this.c.renderer.hitTest(p.world, 6, { includeLocked: true })
    if (hit && hit.id !== focus) {
      this.layer().startDraft({ anchor: 'item', itemId: hit.id, x: p.world.x, y: p.world.y, area: itemBox(hit), parentId: focus })
      return
    }
    // A spot: what is around it, about a third of the screen.
    const side = Math.min(this.c.camera.viewport.peek().w, this.c.camera.viewport.peek().h) / 3 / this.c.camera.z
    this.layer().startDraft({ anchor: 'spot', x: p.world.x, y: p.world.y, area: { x: p.world.x - side / 2, y: p.world.y - side / 2, w: side, h: side }, parentId: focus })
  }

  cancel() {
    this.state = 'idle'
    this.c.state.brush.value = null
  }
}
