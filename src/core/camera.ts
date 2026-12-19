import { signal, type Signal } from '@preact/signals-core'
import { clamp, type Box, type Vec } from './geom'

/** Wide enough to go several boards deep: 1% out to 20,000% in. */
export const MIN_ZOOM = 0.01
export const MAX_ZOOM = 200

/**
 * Size unit for new items at zoom z, a power of two: items drawn while zoomed
 * far in are made small, so they look the usual size on screen.
 */
export const unitFor = (z: number) => Math.pow(2, Math.round(Math.log2(1 / z)))

export interface CameraState {
  /** World coordinate shown at the viewport's top-left corner is (-x, -y). */
  x: number
  y: number
  z: number
}

/**
 * The camera is a single transform: screen = (world + (x, y)) * z.
 * Changing it never touches items; the renderer applies it to one container.
 */
export class Camera {
  readonly state: Signal<CameraState> = signal({ x: 0, y: 0, z: 1 })
  /** Viewport size in CSS pixels. */
  readonly viewport: Signal<{ w: number; h: number }> = signal({ w: 1, h: 1 })
  private anim: number | null = null

  get x() {
    return this.state.peek().x
  }
  get y() {
    return this.state.peek().y
  }
  get z() {
    return this.state.peek().z
  }

  set(next: CameraState) {
    const z = clamp(next.z, MIN_ZOOM, MAX_ZOOM)
    const cur = this.state.peek()
    if (cur.x === next.x && cur.y === next.y && cur.z === z) return
    this.state.value = { x: next.x, y: next.y, z }
  }

  screenToWorld(p: Vec): Vec {
    const { x, y, z } = this.state.peek()
    return { x: p.x / z - x, y: p.y / z - y }
  }

  worldToScreen(p: Vec): Vec {
    const { x, y, z } = this.state.peek()
    return { x: (p.x + x) * z, y: (p.y + y) * z }
  }

  /** The world-space box currently visible. */
  viewportWorld(): Box {
    const { x, y, z } = this.state.peek()
    const { w, h } = this.viewport.peek()
    return { x: -x, y: -y, w: w / z, h: h / z }
  }

  panBy(dxScreen: number, dyScreen: number) {
    this.stopAnimation()
    const { x, y, z } = this.state.peek()
    this.set({ x: x + dxScreen / z, y: y + dyScreen / z, z })
  }

  /** Zoom to `nextZ`, keeping the world point under screen point `p` fixed. */
  zoomAt(p: Vec, nextZ: number) {
    this.stopAnimation()
    const { x, y, z } = this.state.peek()
    const z2 = clamp(nextZ, MIN_ZOOM, MAX_ZOOM)
    // world point under p stays under p: p/z - x = p/z2 - x2
    this.set({ x: x + p.x / z2 - p.x / z, y: y + p.y / z2 - p.y / z, z: z2 })
  }

  zoomBy(p: Vec, factor: number) {
    this.zoomAt(p, this.z * factor)
  }

  /** Camera state that fits `box` in the viewport with padding. */
  fitState(box: Box, padding = 64, maxZ = 1): CameraState {
    const { w, h } = this.viewport.peek()
    const z = clamp(
      Math.min((w - padding * 2) / Math.max(box.w, 1), (h - padding * 2) / Math.max(box.h, 1), maxZ),
      MIN_ZOOM,
      MAX_ZOOM,
    )
    return { x: -box.x + (w / z - box.w) / 2, y: -box.y + (h / z - box.h) / 2, z }
  }

  animateTo(target: CameraState, ms = 220) {
    const from = this.state.peek()
    const ease = (t: number) => 1 - Math.pow(1 - t, 3)
    // Interpolate in screen-stable terms: lerp zoom logarithmically, centre linearly.
    const { w, h } = this.viewport.peek()
    const c0 = { x: w / 2 / from.z - from.x, y: h / 2 / from.z - from.y }
    const c1 = { x: w / 2 / target.z - target.x, y: h / 2 / target.z - target.y }
    this.animate(ms, (t) => {
      const k = ease(t)
      const z = Math.exp(Math.log(from.z) + (Math.log(target.z) - Math.log(from.z)) * k)
      const cx = c0.x + (c1.x - c0.x) * k
      const cy = c0.y + (c1.y - c0.y) * k
      return { x: w / 2 / z - cx, y: h / 2 / z - cy, z }
    })
  }

  /** Run a camera animation: `frame` maps progress 0..1 to a camera. Counts as animating, not as a hand zoom. */
  animate(ms: number, frame: (t: number) => CameraState) {
    this.stopAnimation()
    const t0 = performance.now()
    const step = () => {
      const t = Math.min(1, (performance.now() - t0) / ms)
      this.set(frame(t))
      this.anim = t < 1 ? requestAnimationFrame(step) : null
    }
    this.anim = requestAnimationFrame(step)
  }

  get isAnimating() {
    return this.anim !== null
  }

  stopAnimation() {
    if (this.anim !== null) cancelAnimationFrame(this.anim)
    this.anim = null
  }
}
