import { effect } from '@preact/signals-core'
import { itemTypeOf } from '../core/itemTypes'
import { holders } from '../core/nested'
import { itemBox, type Item } from '../core/board'
import { boxContainsBox, boxIntersects, type Box } from '../core/geom'
import type { Navigator } from './navigator'
import { itemTitle } from './search'

const W = 216
const MIN_H = 84
const MAX_H = 168
const STORE = 'riff:minimap'

/**
 * A small map of the board you're in, bottom right. It shows the whole board
 * (or, once you've dived in, the board you're inside) with a frame for what's
 * on screen. Click to go somewhere; drag the frame to pan.
 *
 * Items are drawn once into a cached layer whenever the board changes; moving
 * the camera only redraws the frame, so it costs next to nothing while you pan.
 */
export class Minimap {
  readonly el: HTMLDivElement
  readonly canvas: HTMLCanvasElement
  private label: HTMLSpanElement
  private layer: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private dpr = Math.min(2, window.devicePixelRatio || 1)
  private scope: { focus: string | null; bounds: Box; k: number; ox: number; oy: number } | null = null
  private layerDirty = true
  private raf = 0
  private lastLayer = 0
  visible: boolean
  /** Timings for the proof page: ms to draw the item layer, and a camera-only frame. */
  readonly stats = { layerMs: 0, frameMs: 0, layers: 0, frames: 0, items: 0 }

  constructor(
    container: HTMLElement,
    private nav: Navigator,
  ) {
    this.el = document.createElement('div')
    this.el.className = 'riff-minimap'
    this.el.dataset.testid = 'minimap'
    this.canvas = document.createElement('canvas')
    this.ctx = this.canvas.getContext('2d')!
    this.layer = document.createElement('canvas')
    this.setHeight(120)
    const head = document.createElement('div')
    head.className = 'riff-minimap-head'
    this.label = document.createElement('span')
    const hide = document.createElement('button')
    hide.textContent = '✕'
    hide.title = 'Hide the map (M)'
    hide.setAttribute('aria-label', hide.title)
    hide.addEventListener('click', () => this.toggle(false))
    head.append(this.label, hide)
    this.el.append(head, this.canvas)
    container.append(this.el)

    this.visible = localStorage.getItem(STORE) !== '0'
    this.el.hidden = !this.visible
    this.bindPointer()

    const app = nav.app
    app.board.onChange(() => this.invalidate())
    nav.bookmarks.onChange(() => this.invalidate())
    effect(() => {
      void app.state.focus.value
      void app.camera.viewport.value
      this.invalidate()
    })
    effect(() => {
      void app.camera.state.value
      this.schedule()
    })
  }

  /** Map height in CSS pixels: it takes the shape of the board, within limits. */
  H = 120

  private setHeight(h: number) {
    h = Math.round(h)
    if (h === this.H && this.canvas.style.height === h + 'px') return
    this.H = h
    this.canvas.width = this.layer.width = W * this.dpr
    this.canvas.height = this.layer.height = h * this.dpr
    this.canvas.style.width = W + 'px'
    this.canvas.style.height = h + 'px'
  }

  toggle(on = !this.visible) {
    this.visible = on
    this.el.hidden = !on
    localStorage.setItem(STORE, on ? '1' : '0')
    if (on) this.invalidate()
  }

  private invalidate() {
    this.layerDirty = true
    this.schedule()
  }

  private schedule() {
    if (!this.visible || this.raf) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.draw()
    })
  }

  /** The items the map shows, and the area it covers. */
  private computeScope() {
    const app = this.nav.app
    const focus = app.state.focus.peek()
    const fi = focus ? app.board.get(focus) : undefined
    let items: Item[]
    let bounds: Box | null
    if (fi) {
      items = app.board.withDescendants([fi.id]).filter((id) => id !== fi.id).map((id) => app.board.get(id)!).filter(Boolean)
      bounds = app.renderer.viewBox(fi)
    } else {
      items = app.board.all()
      bounds = app.renderer.contentBounds()
    }
    if (!bounds) bounds = app.camera.viewportWorld()
    const pad = Math.max(bounds.w, bounds.h) * 0.06
    bounds = { x: bounds.x - pad, y: bounds.y - pad, w: bounds.w + pad * 2, h: bounds.h + pad * 2 }
    this.setHeight(Math.min(MAX_H, Math.max(MIN_H, (W * bounds.h) / bounds.w)))
    const H = this.H
    const k = Math.min(W / bounds.w, H / bounds.h)
    const ox = (W - bounds.w * k) / 2 - bounds.x * k
    const oy = (H - bounds.h * k) / 2 - bounds.y * k
    this.scope = { focus: fi?.id ?? null, bounds, k, ox, oy }
    this.label.textContent = fi ? itemTitle(app.board, fi) : 'Board'
    return items
  }

  private drawLayer() {
    const t0 = performance.now()
    const items = this.computeScope().sort((a, b) => a.z - b.z)
    const { k, ox, oy } = this.scope!
    const H = this.H
    const g = this.layer.getContext('2d')!
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    g.clearRect(0, 0, W, H)
    const r = (b: Box) => [b.x * k + ox, b.y * k + oy, Math.max(1, b.w * k), Math.max(1, b.h * k)] as const
    // As on the board: what is in a nested board you are not in shows only within its frame.
    const inside = new Set(this.scope!.focus ? [this.scope!.focus, ...this.nav.app.board.ancestors(this.scope!.focus).map((a) => a.id)] : [])
    let framed = false
    for (const it of items) {
      if (framed) g.restore()
      framed = false
      const b = itemBox(it)
      const frames = holders(this.nav.app.board, it.id).filter((a) => !inside.has(a.id)).map(itemBox).filter((f) => !boxContainsBox(f, b))
      if (frames.length) {
        if (frames.some((f) => !boxIntersects(f, b))) continue
        framed = true
        g.save()
        for (const f of frames) {
          g.beginPath()
          g.rect(...r(f))
          g.clip()
        }
      }
      const [x, y, w, h] = r(b)
      if (x > W || y > H || x + w < 0 || y + h < 0) continue
      // Item types that give their own colour: the note, extensions' types.
      const spec = itemTypeOf(it)
      if (spec) {
        g.fillStyle = spec.color?.(it) ?? '#d8d8dc'
        g.fillRect(x, y, w, h)
        continue
      }
      switch (it.type) {
        case 'board':
          g.fillStyle = mix(it.color, 0.12)
          g.fillRect(x, y, w, h)
          g.strokeStyle = mix(it.color, 0.6)
          g.lineWidth = 1
          g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
          break
        case 'doc':
        case 'pdf':
        case 'file':
        case 'link':
          g.fillStyle = '#fff'
          g.fillRect(x, y, w, h)
          g.strokeStyle = '#c8c8cc'
          g.lineWidth = 1
          g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
          break
        case 'embed':
        case 'media':
          g.fillStyle = '#2a2a2e'
          g.fillRect(x, y, w, h)
          break
        case 'image':
          g.fillStyle = '#9db4d6'
          g.fillRect(x, y, w, h)
          break
        case 'shape':
          g.fillStyle = it.fill === 'none' ? 'rgba(0,0,0,0)' : mix(it.color, it.fill === 'solid' ? 0.9 : 0.25)
          g.fillRect(x, y, w, h)
          g.strokeStyle = it.color
          g.lineWidth = 1
          g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
          break
        case 'arrow':
          g.strokeStyle = it.color
          g.lineWidth = 1
          g.beginPath()
          g.moveTo(it.a.x * k + ox, it.a.y * k + oy)
          g.lineTo(it.b.x * k + ox, it.b.y * k + oy)
          g.stroke()
          break
        case 'ink':
          g.fillStyle = it.highlight ? mix(it.color, 0.3) : mix(it.color, 0.55)
          g.fillRect(x, y, w, h)
          break
        case 'text':
          g.fillStyle = mix(it.color, 0.5)
          g.fillRect(x, y + h * 0.3, w, Math.max(1, h * 0.4))
          break
      }
    }
    if (framed) g.restore()
    // Bookmarks made at this level, as small markers.
    for (const bm of this.nav.bookmarks.list()) {
      if ((bm.focus ?? null) !== this.scope!.focus) continue
      const cx = (bm.view.x + bm.view.w / 2) * k + ox
      const cy = (bm.view.y + bm.view.h / 2) * k + oy
      g.fillStyle = '#f5a524'
      g.strokeStyle = '#fff'
      g.lineWidth = 1.5
      g.beginPath()
      g.moveTo(cx - 3.5, cy - 5)
      g.lineTo(cx + 3.5, cy - 5)
      g.lineTo(cx + 3.5, cy + 5)
      g.lineTo(cx, cy + 2.5)
      g.lineTo(cx - 3.5, cy + 5)
      g.closePath()
      g.stroke()
      g.fill()
    }
    this.layerDirty = false
    this.stats.items = items.length
    this.stats.layerMs = performance.now() - t0
    this.stats.layers++
  }

  /** The visible area, in map pixels. */
  viewRect() {
    const { k, ox, oy } = this.scope!
    const v = this.nav.app.camera.viewportWorld()
    return { x: v.x * k + ox, y: v.y * k + oy, w: v.w * k, h: v.h * k }
  }

  draw() {
    if (!this.visible) return
    // On a big board the item layer can take a few ms: while items are being
    // dragged, redraw it at most ten times a second.
    if (!this.scope || (this.layerDirty && (this.stats.layerMs < 4 || performance.now() - this.lastLayer > 100))) {
      this.drawLayer()
      this.lastLayer = performance.now()
    } else if (this.layerDirty) setTimeout(() => this.schedule(), 100)
    const t0 = performance.now()
    const g = this.ctx
    const H = this.H
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, this.canvas.width, this.canvas.height)
    g.drawImage(this.layer, 0, 0)
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    // Dim everything but what's on screen, then frame it.
    const v = this.viewRect()
    const x = Math.max(-2, v.x)
    const y = Math.max(-2, v.y)
    const w = Math.min(W + 2, v.x + v.w) - x
    const h = Math.min(H + 2, v.y + v.h) - y
    g.fillStyle = 'rgba(246,246,244,0.55)'
    g.beginPath()
    g.rect(0, 0, W, H)
    if (w > 0 && h > 0) g.rect(x, y, w, h)
    g.fill('evenodd')
    if (w > 0 && h > 0) {
      g.strokeStyle = '#0b7cff'
      g.lineWidth = 1.5
      g.strokeRect(x + 0.75, y + 0.75, Math.max(2, w - 1.5), Math.max(2, h - 1.5))
    }
    this.stats.frameMs = performance.now() - t0
    this.stats.frames++
  }

  private toWorld(e: PointerEvent) {
    const r = this.canvas.getBoundingClientRect()
    const { k, ox, oy } = this.scope!
    return { x: (e.clientX - r.left - ox) / k, y: (e.clientY - r.top - oy) / k }
  }

  private bindPointer() {
    let drag: { dx: number; dy: number } | null = null
    const cam = this.nav.app.camera
    const centreOn = (p: { x: number; y: number }, animate: boolean) => {
      const { w, h } = cam.viewport.peek()
      const z = cam.z
      const target = { x: w / 2 / z - p.x, y: h / 2 / z - p.y, z }
      if (animate) cam.animateTo(target, 240)
      else cam.set(target)
    }
    this.canvas.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      e.preventDefault()
      if (!this.scope) return
      this.canvas.setPointerCapture(e.pointerId)
      const p = this.toWorld(e)
      const v = cam.viewportWorld()
      const inside = p.x >= v.x && p.y >= v.y && p.x <= v.x + v.w && p.y <= v.y + v.h
      const c = { x: v.x + v.w / 2, y: v.y + v.h / 2 }
      if (inside) drag = { dx: c.x - p.x, dy: c.y - p.y }
      else {
        // Click somewhere else: glide there, then keep dragging from the centre.
        centreOn(p, true)
        drag = { dx: 0, dy: 0 }
      }
      this.canvas.classList.add('dragging')
    })
    this.canvas.addEventListener('pointermove', (e) => {
      if (!drag || !this.scope) return
      const p = this.toWorld(e)
      cam.stopAnimation()
      centreOn({ x: p.x + drag.dx, y: p.y + drag.dy }, false)
    })
    const end = () => {
      drag = null
      this.canvas.classList.remove('dragging')
    }
    this.canvas.addEventListener('pointerup', end)
    this.canvas.addEventListener('pointercancel', end)
    this.el.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true })
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation())
  }
}

/** A colour mixed with white: amount 1 is the colour, 0 is white. */
const mix = (hex: string, amount: number) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!m) return hex
  const n = parseInt(m[1], 16)
  const ch = (v: number) => Math.round(255 + (v - 255) * amount)
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`
}
