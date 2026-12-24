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
  /** Two quick fingers on the screen without moving: undo. */
  onTwoFingerTap: (() => void) | null = null
  /** One finger held still: open the context menu there. */
  onLongPress: ((clientX: number, clientY: number) => void) | null = null
  private tap: { t: number; moved: number } | null = null
  private longPress: { timer: number; start: Vec } | null = null
  /** Recent pan positions for momentum, in screen px with timestamps. */
  private panTrail: { x: number; y: number; t: number }[] = []
  private momentumRaf = 0
  /** Set when the current touch gesture became a pinch, until every finger lifts. */
  private wasPinch = false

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
    on('pointerleave', () => {
      if (this.toolPointer === null) this.state.hover.value = null
    })
    on('wheel', (e) => this.wheel(e), { passive: false })
    on('contextmenu', (e) => e.preventDefault())
    // Safari trackpad pinch. On an iPhone or iPad a two-finger touch fires
    // these too, but the touch pointers already pinch: zooming here as well
    // would zoom twice and fight the fingers.
    let gStart = 1
    on('gesturestart' as any, (e: any) => {
      e.preventDefault()
      gStart = this.camera.z
    })
    on('gesturechange' as any, (e: any) => {
      e.preventDefault()
      if (this.touches.size) return
      this.camera.zoomAt(this.toScreen(e), gStart * e.scale)
    })
    // Safari on iPhone ignores user-scalable=no: a pinch on Riff's own bars
    // would zoom the whole page and strand it there.
    const noPageZoom = (e: Event) => e.preventDefault()
    document.addEventListener('gesturestart', noPageZoom)
    this.disposers.push(() => document.removeEventListener('gesturestart', noPageZoom))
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

  /** A document's checkbox: ticking it is the click's whole job, no selecting or dragging. */
  private onDocCheckbox(e: Event) {
    const t = e.target as HTMLElement | null
    return !!t?.closest?.('.riff-doc ul[data-type="taskList"] > li > label')
  }

  /** A click on a link to something in Riff, in text on the board or in a document. */
  onLink?: (href: string) => void
  private link: { href: string; x: number; y: number } | null = null

  private down(e: PointerEvent) {
    if (this.insideEditing(e) || this.onDocCheckbox(e)) return
    // Pressing a link can still be the start of a drag: it is followed on letting go in the same spot.
    const href = e.button === 0 && !e.shiftKey && this.state.tool.peek() === 'select' ? (e.target as HTMLElement | null)?.closest?.('.riff-item a[href^="riff:"]')?.getAttribute('href') : null
    this.link = href ? { href, x: e.clientX, y: e.clientY } : null
    // Clicking the margin of an open page keeps you writing, like any document editor.
    const page = this.state.page.peek()
    if (page && this.state.editing.peek() === page && this.state.tool.peek() === 'select' && e.button === 0 && e.pointerType !== 'touch') {
      e.preventDefault()
      return
    }
    if (this.state.editing.peek()) this.state.editing.value = null
    this.renderer.root.focus({ preventScroll: true })
    this.measure()
    this.stopMomentum()
    this.state.hover.value = null

    if (e.pointerType === 'pen') {
      this.penDown = true
      this.state.penSeen.value = true
    }
    if (e.pointerType === 'touch') {
      if (this.penDown) return // palm rejection
      this.touches.set(e.pointerId, this.toScreen(e))
      if (this.touches.size === 1) this.startLongPress(e)
      else this.cancelLongPress()
      if (this.touches.size === 2) {
        this.tap = { t: e.timeStamp, moved: 0 }
        // Second finger: whatever the first finger started becomes a pinch.
        if (this.toolPointer !== null) {
          this.getTool().cancel()
          this.toolPointer = null
        }
        this.panPointer = null
        this.pinch = this.pinchState()
        this.wasPinch = true
        this.panTrail = []
        this.capture(e)
        return
      }
      if (this.touches.size > 2) {
        this.tap = null
        return
      }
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
      if (this.longPress && Math.hypot(this.toScreen(e).x - this.longPress.start.x, this.toScreen(e).y - this.longPress.start.y) > 8) this.cancelLongPress()
      if (this.pinch && this.touches.size === 2) {
        const next = this.pinchState()
        if (this.tap) this.tap.moved += Math.hypot(next.center.x - this.pinch.center.x, next.center.y - this.pinch.center.y) + Math.abs(next.dist - this.pinch.dist)
        this.trackPan(next.center, e.timeStamp)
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
      if (e.pointerType === 'touch') this.trackPan(p, e.timeStamp)
      return
    }
    if (this.toolPointer === e.pointerId) this.getTool().onPointerMove(this.info(e))
    else if (this.toolPointer === null && e.pointerType !== 'touch' && e.buttons === 0) this.getTool().onHover?.(this.info(e))
  }

  private startLongPress(e: PointerEvent) {
    this.cancelLongPress()
    const { clientX, clientY } = e
    const start = this.toScreen(e)
    this.longPress = {
      start,
      timer: window.setTimeout(() => {
        this.longPress = null
        if (this.touches.size !== 1) return
        if (this.toolPointer !== null) {
          this.getTool().cancel()
          this.toolPointer = null
        }
        this.panPointer = null
        this.onLongPress?.(clientX, clientY)
      }, 550),
    }
  }

  private cancelLongPress() {
    if (this.longPress) clearTimeout(this.longPress.timer)
    this.longPress = null
  }

  private trackPan(p: Vec, t: number) {
    this.panTrail.push({ x: p.x, y: p.y, t })
    while (this.panTrail.length > 2 && t - this.panTrail[0].t > 80) this.panTrail.shift()
  }

  /** Keep a flicked touch pan gliding, slowing down like a scroll view. */
  private startMomentum(now: number) {
    const tr = this.panTrail
    this.panTrail = []
    if (tr.length < 2) return
    const a = tr[0]
    const b = tr[tr.length - 1]
    const dt = b.t - a.t
    if (dt <= 0 || now - b.t > 60) return
    let vx = (b.x - a.x) / dt
    let vy = (b.y - a.y) / dt
    if (Math.hypot(vx, vy) < 0.3) return
    let last = performance.now()
    const step = (t: number) => {
      const ms = Math.min(32, t - last)
      last = t
      this.camera.panBy(vx * ms, vy * ms)
      const k = Math.pow(0.995, ms)
      vx *= k
      vy *= k
      this.momentumRaf = Math.hypot(vx, vy) > 0.02 ? requestAnimationFrame(step) : 0
    }
    this.momentumRaf = requestAnimationFrame(step)
  }

  stopMomentum() {
    if (this.momentumRaf) cancelAnimationFrame(this.momentumRaf)
    this.momentumRaf = 0
  }

  private up(e: PointerEvent, cancelled = false) {
    if (e.pointerType === 'pen') this.penDown = false
    if (e.pointerType === 'touch') {
      this.touches.delete(e.pointerId)
      this.cancelLongPress()
      if (this.touches.size < 2) this.pinch = null
      if (this.touches.size === 0) {
        const tap = this.tap
        const wasPinch = this.wasPinch
        this.tap = null
        this.wasPinch = false
        if (tap && !cancelled && e.timeStamp - tap.t < 300 && tap.moved < 12) {
          this.panTrail = []
          this.onTwoFingerTap?.()
        } else if (wasPinch || this.panPointer?.id === e.pointerId) this.startMomentum(e.timeStamp)
      }
    }
    if (this.panPointer?.id === e.pointerId) {
      this.panPointer = null
      this.renderer.root.classList.remove('panning')
    }
    if (this.toolPointer === e.pointerId) {
      this.toolPointer = null
      if (cancelled) this.getTool().cancel()
      else this.getTool().onPointerUp(this.info(e))
      const l = this.link
      this.link = null
      if (l && !cancelled && Math.hypot(e.clientX - l.x, e.clientY - l.y) < 5) this.onLink?.(l.href)
    }
  }

  private wheel(e: WheelEvent) {
    const zoom = e.ctrlKey || e.metaKey
    // Pinching over the open page zooms the board too (never the browser page), so you can zoom out of it.
    if (this.insideEditing(e) && !zoom) return
    e.preventDefault()
    // An open page scrolls like a page, wherever the pointer is.
    const page = this.state.page.peek()
    if (page && !zoom) {
      const body = this.renderer.getElement(page)?.querySelector('.riff-doc-body')
      if (body) {
        const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
        body.scrollBy({ top: e.deltaY * k, behavior: 'instant' as ScrollBehavior })
        return
      }
    }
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
