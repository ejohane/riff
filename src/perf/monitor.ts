/**
 * Frame and latency measurements. Runs a rAF loop only while someone is
 * watching (the overlay or the benchmark) so it costs nothing otherwise.
 */
export interface PerfStats {
  fps: number
  /** Median frame interval, ms. Tells us the display's refresh rate. */
  frameMedian: number
  frameP95: number
  frameMax: number
  /** Frames that took more than 1.5x the refresh interval. */
  longFrames: number
  frames: number
  inkP50: number
  inkP95: number
  inkSamples: number
}

const percentile = (arr: number[], p: number) => {
  if (!arr.length) return 0
  const s = [...arr].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]
}

class PerfMonitor {
  private frames: number[] = []
  private ink: number[] = []
  private last = 0
  private raf: number | null = null
  private watchers = 0
  /** Keep this many seconds of frame history. */
  windowMs = 2000
  /** Unbounded recording for benchmarks. */
  private recording: { frames: number[]; ink: number[] } | null = null
  counters: Record<string, number> = {}

  watch() {
    this.watchers++
    if (this.raf === null) {
      this.last = performance.now()
      const loop = (t: number) => {
        const dt = t - this.last
        this.last = t
        this.frames.push(dt)
        this.recording?.frames.push(dt)
        let sum = 0
        for (let i = this.frames.length - 1; i >= 0; i--) {
          sum += this.frames[i]
          if (sum > this.windowMs) {
            this.frames.splice(0, i)
            break
          }
        }
        this.raf = requestAnimationFrame(loop)
      }
      this.raf = requestAnimationFrame(loop)
    }
    return () => {
      this.watchers--
      if (this.watchers <= 0 && this.raf !== null) {
        cancelAnimationFrame(this.raf)
        this.raf = null
        this.watchers = 0
      }
    }
  }

  recordInkLatency(ms: number) {
    this.ink.push(ms)
    if (this.ink.length > 300) this.ink.shift()
    this.recording?.ink.push(ms)
  }

  startRecording() {
    this.recording = { frames: [], ink: [] }
  }

  stopRecording(): PerfStats {
    const r = this.recording ?? { frames: [], ink: [] }
    this.recording = null
    return this.compute(r.frames.slice(1), r.ink)
  }

  stats(): PerfStats {
    return this.compute(this.frames.slice(1), this.ink)
  }

  private compute(frames: number[], ink: number[]): PerfStats {
    const median = percentile(frames, 50) || 16.7
    const total = frames.reduce((a, b) => a + b, 0)
    return {
      fps: total ? (frames.length * 1000) / total : 0,
      frameMedian: median,
      frameP95: percentile(frames, 95),
      frameMax: frames.length ? Math.max(...frames) : 0,
      longFrames: frames.filter((f) => f > median * 1.5).length,
      frames: frames.length,
      inkP50: percentile(ink, 50),
      inkP95: percentile(ink, 95),
      inkSamples: ink.length,
    }
  }
}

export const perf = new PerfMonitor()
