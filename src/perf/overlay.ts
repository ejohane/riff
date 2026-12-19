import { perf } from './monitor'

/** A small frame-time readout with a live frame graph. Toggle with the ` key. */
export class PerfOverlay {
  readonly el: HTMLDivElement
  private graph: HTMLCanvasElement
  private text: HTMLDivElement
  private stop: (() => void) | null = null
  private timer: number | null = null

  constructor(private extra: () => Record<string, string | number>) {
    this.el = document.createElement('div')
    this.el.className = 'riff-perf'
    this.text = document.createElement('div')
    this.graph = document.createElement('canvas')
    this.graph.width = 240
    this.graph.height = 48
    this.el.append(this.text, this.graph)
    this.el.hidden = true
  }

  get visible() {
    return !this.el.hidden
  }

  toggle(on = this.el.hidden) {
    this.el.hidden = !on
    if (on && !this.stop) {
      this.stop = perf.watch()
      this.timer = window.setInterval(() => this.draw(), 250)
    } else if (!on && this.stop) {
      this.stop()
      this.stop = null
      if (this.timer) clearInterval(this.timer)
    }
  }

  private draw() {
    const s = perf.stats()
    const hz = Math.round(1000 / s.frameMedian)
    const rows: [string, string | number][] = [
      ['fps', `${s.fps.toFixed(0)} (display ~${hz} Hz)`],
      ['frame p95', `${s.frameP95.toFixed(1)} ms`],
      ['long frames', `${s.longFrames} / ${s.frames}`],
      ['ink latency', s.inkSamples ? `${s.inkP50.toFixed(1)} / ${s.inkP95.toFixed(1)} ms p50/p95` : '–'],
      ...Object.entries(this.extra()),
    ]
    this.text.innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')
    const frames = (perf as any).frames as number[]
    const g = this.graph.getContext('2d')!
    const { width: w, height: h } = this.graph
    g.clearRect(0, 0, w, h)
    const budget = s.frameMedian
    g.strokeStyle = 'rgba(255,255,255,0.25)'
    g.beginPath()
    g.moveTo(0, h - (budget / 50) * h)
    g.lineTo(w, h - (budget / 50) * h)
    g.stroke()
    const n = Math.min(frames.length, w / 2)
    for (let i = 0; i < n; i++) {
      const f = frames[frames.length - n + i]
      g.fillStyle = f > budget * 1.5 ? '#ff5c5c' : '#5ce08a'
      const bh = Math.min(h, (f / 50) * h)
      g.fillRect(i * 2, h - bh, 1.5, bh)
    }
  }
}
