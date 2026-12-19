import type { Camera } from '../core/camera'
import type { Vec } from '../core/geom'
import type { AppState } from '../core/state'
import type { Renderer } from '../render/renderer'
import type { PointerInfo, Tool } from './types'

/**
 * Turns raw pointer, wheel and gesture events into camera moves and tool
 * calls. Handles the input-device differences in one place:
 *  - trackpad: two-finger scroll pans, pinch (ctrl+wheel) zooms
 *  - mouse: wheel pans, ctrl/cmd+wheel zooms, middle button drags pan
 *  - touch: one finger uses the tool (or pans once a pen has been used),
 *    two fingers pan and pinch
 *  - pen: pressure-sensitive ink, and touches are ignored while it is down
 */
export class InputManager {
  private rect = { left: 0, top: 0 }
  private touches = new Map<number, Vec>()
  private pinch: { dist: number; center: Vec } | null = null
  private panPointer: { id: number; last: Vec } | null = null
  private toolPointer: number | null = null
  private penDown = false
  spaceHeld = false
  private disposers: (() => void)[] = []

  constructor(
    private renderer: Renderer,
    private camera: Camera,
    private state: AppState,
    private getTool: () => Tool,
  ) {
    const root = renderer.root
    const on = <K extends keyof HTMLElementEventMap>(
      t: K,
      fn: (e: HTMLElementEventMap[K]) => void,
      opts?: AddEventListenerOptions,
    ) => {
      root.addEventListener(t, fn as EventListener, opts)
      this.disposers.push(() => root.removeEventListener(t, fn as EventListener, opts))
    }
    on('pointerdown', (e) => this.down(e))
    on('pointermove', (e) => this.move(e))
    on('pointerup', (e) => this.up(e))
    on('pointercancel', (e) => this.up(e, true))
    on('wheel', (e) => this.wheel(e), { passive: false })
    on('contextmenu', (e) => e.preventDefault())
    // Safari trackpad pinch.
    let gStart = 1
    on('gesturestart' as any, (e: any) => {
      e.preventDefault()
      gStart = this.camera.z
    })
    on('gesturechange' as any, (e: any) => {
      e.preventDefault()
      this.camera.zoomAt(this.toScreen(e), gStart * e.scale)
    })
    const ro = new ResizeObserver(() => this.measure())
    ro.observe(root)
    this.disposers.push(() => ro.disconnect())
    this.measure()
  }

  private measure() {
    const r = this.renderer.root.getBoundingClientRect()
    this.rect = { left: r.left, top: r.top }
  }

  private toScreen(e: { clientX: number; clientY: number }): Vec {
    return { x: e.clientX - this.rect.left, y: e.clientY - this.rect.top }
  }

  private info(e: PointerEvent): PointerInfo {
    const screen = this.toScreen(e)
    const coalesced = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : []
    const src = coalesced.length ? coalesced : [e]
    const predicted = typeof e.getPredictedEvents === 'function' ? e.getPredictedEvents() : []
    return {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      screen,
      world: this.camera.screenToWorld(screen),
      pressure: e.pressure,
      button: e.button,
      shift: e.shiftKey,
      alt: e.altKey,
      meta: e.metaKey || e.ctrlKey,
      timeStamp: e.timeStamp,
      samples: src.map((c) => ({
        world: this.camera.screenToWorld(this.toScreen(c)),
        pressure: c.pressure,
        timeStamp: c.timeStamp,
      })),
      predicted: predicted.map((c) => ({ world: this.camera.screenToWorld(this.toScreen(c)), pressure: c.pressure })),
      target: e.target,
    }
  }

  /** Is this event inside the item currently being edited? Then it isn't ours. */
  private insideEditing(e: Event) {
    const id = this.state.editing.peek()
    if (!id) return false
    const el = this.renderer.getElement(id)
    return !!el && el.contains(e.target as Node)
  }

  private down(e: PointerEvent) {
    if (this.insideEditing(e)) return
    if (this.state.editing.peek()) this.state.editing.value = null
    this.renderer.root.focus({ preventScroll: true })
    this.measure()

    if (e.pointerType === 'pen') {
      this.penDown = true
      this.state.penSeen.value = true
    }
    if (e.pointerType === 'touch') {
      if (this.penDown) return // palm rejection
      this.touches.set(e.pointerId, this.toScreen(e))
      if (this.touches.size === 2) {
        // Second finger: whatever the first finger started becomes a pinch.
        if (this.toolPointer !== null) {
          this.getTool().cancel()
          this.toolPointer = null
        }
        this.panPointer = null
        this.pinch = this.pinchState()
        this.capture(e)
        return
      }
      if (this.touches.size > 2) return
      if (this.state.penSeen.peek()) {
        this.panPointer = { id: e.pointerId, last: this.toScreen(e) }
        this.capture(e)
        return
      }
    }
    if (e.button === 1 || (e.button === 0 && this.spaceHeld)) {
      e.preventDefault()
      this.panPointer = { id: e.pointerId, last: this.toScreen(e) }
      this.renderer.root.classList.add('panning')
      this.capture(e)
      return
    }
    if (e.button !== 0 && e.pointerType === 'mouse') return
    if (this.toolPointer !== null) return
    e.preventDefault()
    this.camera.stopAnimation()
    this.toolPointer = e.pointerId
    this.capture(e)
    this.getTool().onPointerDown(this.info(e))
  }

  private capture(e: PointerEvent) {
    try {
      this.renderer.root.setPointerCapture(e.pointerId)
    } catch {
      /* pointer already gone */
    }
  }

  private pinchState() {
    const [a, b] = [...this.touches.values()]
    return { dist: Math.hypot(a.x - b.x, a.y - b.y), center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
  }

  private move(e: PointerEvent) {
    if (e.pointerType === 'touch' && this.touches.has(e.pointerId)) {
      this.touches.set(e.pointerId, this.toScreen(e))
      if (this.pinch && this.touches.size === 2) {
        const next = this.pinchState()
        this.camera.panBy(next.center.x - this.pinch.center.x, next.center.y - this.pinch.center.y)
        if (this.pinch.dist > 0) this.camera.zoomBy(next.center, next.dist / this.pinch.dist)
        this.pinch = next
        return
      }
    }
    if (this.panPointer?.id === e.pointerId) {
      const p = this.toScreen(e)
      this.camera.panBy(p.x - this.panPointer.last.x, p.y - this.panPointer.last.y)
      this.panPointer.last = p
      return
    }
    if (this.toolPointer === e.pointerId) this.getTool().onPointerMove(this.info(e))
  }

  private up(e: PointerEvent, cancelled = false) {
    if (e.pointerType === 'pen') this.penDown = false
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId)
      if (this.touches.size < 2) this.pinch = null
    }
    if (this.panPointer?.id === e.pointerId) {
      this.panPointer = null
      this.renderer.root.classList.remove('panning')
    }
    if (this.toolPointer === e.pointerId) {
      this.toolPointer = null
      if (cancelled) this.getTool().cancel()
      else this.getTool().onPointerUp(this.info(e))
    }
  }

  private wheel(e: WheelEvent) {
    if (this.insideEditing(e)) return
    e.preventDefault()
    this.measure()
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
    const dx = e.deltaX * k
    const dy = e.deltaY * k
    if (e.ctrlKey || e.metaKey) {
      // Trackpad pinch arrives as ctrl+wheel with small deltas; a mouse wheel notch is ~100.
      const delta = Math.max(-60, Math.min(60, dy))
      this.camera.zoomBy(this.toScreen(e), Math.exp(-delta * 0.012))
    } else if (e.shiftKey && dx === 0) {
      this.camera.panBy(-dy, 0)
    } else {
      this.camera.panBy(-dx, -dy)
    }
  }

  dispose() {
    for (const d of this.disposers) d()
  }
}
