import { effect } from '@preact/signals-core'
import type { App } from '../app'
import { canDive } from '../core/itemTypes'
import { frameAABB } from '../core/rotation'

export const ICON_OPEN = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9"/></svg>`
export const ICON_FULLSCREEN = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10"/></svg>`
export const ICON_EXIT_FULLSCREEN = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5"/></svg>`
export const ICON_CONNECTIONS = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="8" cy="8" r="2.2"/><circle cx="2.8" cy="3.4" r="1.3"/><circle cx="13.2" cy="4" r="1.3"/><circle cx="11.6" cy="13.2" r="1.3"/><path d="M3.8 4.3 6.2 6.5M12 4.7 9.9 6.8M9.1 9.9l1.8 2.2"/></svg>`

/**
 * The visible way into an item: a small pill beside a selected note,
 * document, embed or board. "Open" glides in like a double-click; the other
 * buttons go full screen and follow what it connects to.
 */
export class ExpandButton {
  readonly el: HTMLDivElement
  private pressing = false
  private queued = false

  constructor(
    container: HTMLElement,
    private app: App,
  ) {
    const el = (this.el = document.createElement('div'))
    el.className = 'riff-expand'
    el.dataset.testid = 'expand'
    el.hidden = true
    el.innerHTML =
      `<button data-testid="expand-open" title="Open (Enter)" aria-label="Open">${ICON_OPEN}<span>Open</span></button>` +
      `<button data-testid="expand-fullscreen" title="Full screen (F)" aria-label="Full screen">${ICON_FULLSCREEN}</button>` +
      `<button data-testid="expand-connections" title="Follow connections (X)" aria-label="Follow connections">${ICON_CONNECTIONS}</button>`
    el.addEventListener('pointerdown', (e) => e.stopPropagation())
    el.addEventListener('dblclick', (e) => e.stopPropagation())
    const [open, full, connections] = el.querySelectorAll('button')
    open.addEventListener('click', () => this.id && app.diveInto(this.id))
    full.addEventListener('click', () => this.id && app.enterFullscreen(this.id))
    connections.addEventListener('click', () => this.id && void app.travel.open())
    container.append(el)

    // Out of the way while dragging, resizing or drawing.
    app.renderer.root.addEventListener('pointerdown', () => {
      this.pressing = true
      this.schedule()
    })
    window.addEventListener('pointerup', () => {
      this.pressing = false
      this.schedule()
    })
    app.board.onChange(() => this.schedule())
    const { state, camera } = app
    effect(() => {
      void state.selection.value
      void state.focus.value
      void state.editing.value
      void state.fullscreen.value
      void state.tool.value
      void camera.state.value
      this.schedule()
    })
  }

  private get id(): string | null {
    const s = this.app.state.selection.peek()
    return s.size === 1 ? [...s][0] : null
  }

  private schedule() {
    if (this.queued) return
    this.queued = true
    requestAnimationFrame(() => {
      this.queued = false
      this.update()
    })
  }

  private update() {
    const { state, board, camera } = this.app
    const id = this.id
    const it = id ? board.get(id) : undefined
    const show =
      !!it && canDive(it) && !it.locked && !this.pressing &&
      state.tool.peek() === 'select' && state.focus.peek() !== it.id &&
      state.editing.peek() !== it.id && !state.fullscreen.peek()
    this.el.hidden = !show
    if (!show) return
    // Just outside the top-right corner, clear of the resize and rotate handles.
    const b = frameAABB({ x: it.x, y: it.y, w: it.w, h: it.h, rot: it.rot ?? 0 })
    const tl = camera.worldToScreen({ x: b.x, y: b.y })
    const br = camera.worldToScreen({ x: b.x + b.w, y: b.y + b.h })
    const { w: vw, h: vh } = camera.viewport.peek()
    const pw = this.el.offsetWidth
    const ph = this.el.offsetHeight
    // Beside the item if there's room, otherwise under it (or over it), right-aligned.
    let x = br.x + 12
    let y = tl.y
    if (x + pw > vw - 8) x = tl.x - pw - 12
    if (x < 8) {
      x = br.x - pw
      y = br.y + 14 + ph <= vh - 8 ? br.y + 14 : tl.y - ph - 40
    }
    x = Math.min(vw - pw - 8, Math.max(8, x))
    y = Math.min(vh - ph - 8, Math.max(8, y))
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`
  }
}
