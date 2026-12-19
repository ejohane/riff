import { getStroke } from 'perfect-freehand'
import type { Camera } from '../core/camera'
import { inkOptions, outlineToPath2D, toTriples } from './ink'
import { perf } from '../perf/monitor'

/**
 * The ink fast path. While the pen is down, the stroke is drawn on a
 * low-latency canvas above everything, in screen space, and nothing touches
 * the board or the DOM tree. On pen up the stroke is committed as a normal
 * item. Predicted pointer events extend the tip to hide the last bit of
 * latency; they are drawn but never saved.
 */
export class LiveInk {
  readonly canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private points: number[] = []
  private predicted: number[] = []
  private color = '#1d1d1f'
  private size = 6
  private simulatePressure = true
  private highlight = false
  private active = false
  private raf: number | null = null
  private oldestUnrenderedInput: number | null = null
  private dpr = 1

  constructor(private camera: Camera) {
    this.canvas = document.createElement('canvas')
    this.canvas.className = 'riff-live-ink'
    const ctx = this.canvas.getContext('2d', { desynchronized: true, alpha: true })
    if (!ctx) throw new Error('2D canvas unavailable')
    this.ctx = ctx
  }

  resize(w: number, h: number) {
    this.dpr = window.devicePixelRatio || 1
    this.canvas.width = Math.round(w * this.dpr)
    this.canvas.height = Math.round(h * this.dpr)
    this.canvas.style.width = w + 'px'
    this.canvas.style.height = h + 'px'
    if (this.active) this.schedule()
  }

  get isActive() {
    return this.active
  }

  begin(opts: { color: string; size: number; simulatePressure: boolean; highlight?: boolean }) {
    this.highlight = !!opts.highlight
    this.canvas.style.opacity = this.highlight ? '0.4' : ''
    this.color = opts.color
    this.size = opts.size
    this.simulatePressure = opts.simulatePressure
    this.points = []
    this.predicted = []
    this.active = true
  }

  /** Add world-space points. `eventTime` is the input event's timeStamp. */
  add(x: number, y: number, p: number, eventTime: number) {
    if (!this.active) return
    const n = this.points.length
    if (n >= 3 && this.points[n - 3] === x && this.points[n - 2] === y) return
    this.points.push(x, y, p)
    if (this.oldestUnrenderedInput === null) this.oldestUnrenderedInput = eventTime
    this.schedule()
  }

  setPredicted(flat: number[]) {
    this.predicted = flat
  }

  end(): number[] {
    const pts = this.points
    this.active = false
    this.points = []
    this.predicted = []
    this.oldestUnrenderedInput = null
    this.clear()
    return pts
  }

  cancel() {
    this.end()
  }

  /** Redraw at the current camera, e.g. after a pan during a stroke. */
  schedule() {
    if (this.raf !== null) return
    this.raf = requestAnimationFrame(() => {
      this.raf = null
      this.render()
    })
  }

  private clear() {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height)
  }

  private render() {
    this.clear()
    if (!this.active || this.points.length < 3) return
    const all = this.predicted.length ? this.points.concat(this.predicted) : this.points
    const outline = getStroke(toTriples(all), inkOptions(this.size, this.simulatePressure, false, this.highlight))
    const { x, y, z } = this.camera.state.peek()
    const k = this.dpr * z
    this.ctx.setTransform(k, 0, 0, k, k * x, k * y)
    this.ctx.fillStyle = this.color
    this.ctx.fill(outlineToPath2D(outline))
    if (this.oldestUnrenderedInput !== null) {
      perf.recordInkLatency(performance.now() - this.oldestUnrenderedInput)
      this.oldestUnrenderedInput = null
    }
  }
}
