import { effect } from '@preact/signals-core'
import { IndexeddbPersistence } from 'y-indexeddb'
import { Board } from './core/board'
import { Camera } from './core/camera'
import { looksLikeUrl, resolveEmbed } from './core/embeds'
import { AppState, type ToolId } from './core/state'
import { perf } from './perf/monitor'
import { PerfOverlay } from './perf/overlay'
import { Renderer } from './render/renderer'
import { seedBench, seedWelcome } from './seed'
import { InputManager } from './tools/input'
import { DrawTool, EraserTool, HandTool, NOTE_COLORS, NoteTool, RectTool, SelectTool, type ToolContext } from './tools/tools'
import type { Tool } from './tools/types'
import { Toolbar } from './ui/toolbar'

export interface AppOptions {
  boardName: string
  bench?: { n: number; embeds: number; embedUrl: string }
}

export class App {
  readonly board = new Board()
  readonly camera = new Camera()
  readonly state = new AppState()
  renderer!: Renderer
  input!: InputManager
  tools!: Record<ToolId, Tool>
  persistence!: IndexeddbPersistence
  overlay!: PerfOverlay
  /** ms from navigation start until the board was on screen and taking input. */
  openMs = 0

  constructor(
    private container: HTMLElement,
    private opts: AppOptions,
  ) {}

  async start() {
    this.persistence = new IndexeddbPersistence(`riff:${this.opts.boardName}`, this.board.doc)
    await this.persistence.whenSynced
    // Loading from disk is not an undoable edit.
    this.board.undo.clear()
    if (this.board.size === 0) {
      if (this.opts.bench) seedBench(this.board, this.opts.bench.n, this.opts.bench.embeds, this.opts.bench.embedUrl)
      else seedWelcome(this.board)
      this.board.undo.clear()
    }

    this.renderer = new Renderer(this.container, this.board, this.camera, this.state)
    const ctx: ToolContext = {
      board: this.board,
      camera: this.camera,
      state: this.state,
      renderer: this.renderer,
      setTool: (t) => (this.state.tool.value = t),
    }
    this.tools = {
      select: new SelectTool(ctx),
      draw: new DrawTool(ctx),
      eraser: new EraserTool(ctx),
      hand: new HandTool(ctx),
      rect: new RectTool(ctx),
      note: new NoteTool(ctx),
    }
    this.input = new InputManager(this.renderer, this.camera, this.state, () => this.tools[this.state.tool.value])

    let prevTool: ToolId = this.state.tool.peek()
    effect(() => {
      const t = this.state.tool.value
      if (t !== prevTool) this.tools[prevTool].cancel()
      prevTool = t
      this.renderer.root.dataset.tool = t
      if (t !== 'select') this.state.editing.value = null
    })

    this.overlay = new PerfOverlay(() => ({
      items: this.board.size,
      rendered: this.renderer.stats.mounted,
      'live embeds': this.renderer.stats.liveEmbeds,
      zoom: Math.round(this.camera.z * 100) + '%',
      'board open': this.openMs ? this.openMs.toFixed(0) + ' ms' : '–',
    }))
    this.container.append(this.overlay.el)
    if (new URLSearchParams(location.search).has('perf') || this.opts.bench) this.overlay.toggle(true)

    new Toolbar(this.container, this)
    this.bindKeys()
    this.bindPaste()

    // Fit the board on first open.
    await new Promise((r) => requestAnimationFrame(r))
    const b = this.renderer.contentBounds()
    if (this.opts.bench) this.camera.set(this.camera.fitState({ x: -960, y: -600, w: 1920, h: 1200 }, 20, 1))
    else if (b) this.camera.set(this.camera.fitState(b, 80, 1))
    this.renderer.flush()
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    this.openMs = performance.now()
    document.body.dataset.ready = 'true'
  }

  zoomToFit() {
    const b = this.renderer.contentBounds()
    if (b) this.camera.animateTo(this.camera.fitState(b, 80, 1))
  }

  zoomStep(dir: 1 | -1) {
    const { w, h } = this.camera.viewport.peek()
    const levels = [0.1, 0.25, 0.5, 1, 2, 4, 8]
    const z = this.camera.z
    const next = dir > 0 ? (levels.find((l) => l > z + 1e-3) ?? 8) : ([...levels].reverse().find((l) => l < z - 1e-3) ?? 0.1)
    const c = this.camera.screenToWorld({ x: w / 2, y: h / 2 })
    this.camera.animateTo({ x: w / 2 / next - c.x, y: h / 2 / next - c.y, z: next })
  }

  resetZoom() {
    const { w, h } = this.camera.viewport.peek()
    const c = this.camera.screenToWorld({ x: w / 2, y: h / 2 })
    this.camera.animateTo({ x: w / 2 - c.x, y: h / 2 - c.y, z: 1 })
  }

  viewportCenter() {
    const { w, h } = this.camera.viewport.peek()
    return this.camera.screenToWorld({ x: w / 2, y: h / 2 })
  }

  addEmbed(url: string) {
    const info = resolveEmbed(url)
    if (!info) return null
    const c = this.viewportCenter()
    this.board.stopCapturing()
    const id = this.board.create({ type: 'embed', x: c.x - info.w / 2, y: c.y - info.h / 2, w: info.w, h: info.h + 28, url, title: info.title })
    this.board.stopCapturing()
    this.state.tool.value = 'select'
    this.state.select([id])
    return id
  }

  addDoc() {
    const c = this.viewportCenter()
    this.board.stopCapturing()
    const id = this.board.create({ type: 'doc', x: c.x - 220, y: c.y - 160, w: 440, h: 320 })
    this.board.stopCapturing()
    this.state.tool.value = 'select'
    this.state.select([id])
    this.state.editing.value = id
    return id
  }

  undo() {
    this.board.undo.undo()
    this.pruneSelection()
  }

  redo() {
    this.board.undo.redo()
    this.pruneSelection()
  }

  private pruneSelection() {
    const sel = [...this.state.selection.peek()].filter((id) => this.board.has(id))
    this.state.select(sel)
  }

  deleteSelection() {
    const sel = this.state.selection.peek()
    if (!sel.size) return
    this.board.stopCapturing()
    this.board.delete(sel)
    this.board.stopCapturing()
    this.state.select([])
  }

  /** Save the whole board, document text included, as one binary file. */
  async saveToFile() {
    const blob = new Blob([this.board.encode() as BlobPart], { type: 'application/octet-stream' })
    const w = window as any
    if (w.showSaveFilePicker) {
      try {
        const handle = await w.showSaveFilePicker({ suggestedName: `${this.opts.boardName}.riff`, types: [{ description: 'Riff board', accept: { 'application/octet-stream': ['.riff'] } }] })
        const s = await handle.createWritable()
        await s.write(blob)
        await s.close()
        return
      } catch (e) {
        if ((e as Error).name === 'AbortError') return
      }
    }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${this.opts.boardName}.riff`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  async openFile(file: File) {
    const bytes = new Uint8Array(await file.arrayBuffer())
    this.board.delete(this.board.ids())
    this.board.load(bytes)
    this.board.undo.clear()
    this.zoomToFit()
  }

  private bindKeys() {
    const isTyping = () => {
      const a = document.activeElement as HTMLElement | null
      return !!a && (a.isContentEditable || a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')
    }
    const toolKeys: Record<string, ToolId> = { v: 'select', d: 'draw', p: 'draw', e: 'eraser', h: 'hand', r: 'rect', n: 'note' }
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.state.editing.peek()) this.state.editing.value = null
        else if (this.state.tool.peek() !== 'select') this.state.tool.value = 'select'
        else this.state.select([])
        ;(document.activeElement as HTMLElement | null)?.blur?.()
        this.renderer.root.focus({ preventScroll: true })
        return
      }
      if (isTyping()) return
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (mod && k === 'z') {
        e.preventDefault()
        e.shiftKey ? this.redo() : this.undo()
      } else if (mod && k === 'y') {
        e.preventDefault()
        this.redo()
      } else if (mod && k === 'a') {
        e.preventDefault()
        this.state.select(this.board.ids())
      } else if (mod && (k === '=' || k === '+')) {
        e.preventDefault()
        this.zoomStep(1)
      } else if (mod && k === '-') {
        e.preventDefault()
        this.zoomStep(-1)
      } else if (mod && k === '0') {
        e.preventDefault()
        this.resetZoom()
      } else if (mod && k === 's') {
        e.preventDefault()
        void this.saveToFile()
      } else if (e.shiftKey && e.code === 'Digit1') {
        this.zoomToFit()
      } else if (k === 'delete' || k === 'backspace') {
        this.deleteSelection()
      } else if (k === ']') {
        this.board.bringToFront([...this.state.selection.peek()])
      } else if (k === '[') {
        this.board.sendToBack([...this.state.selection.peek()])
      } else if (k === '`') {
        this.overlay.toggle()
      } else if (e.code === 'Space' && !e.repeat) {
        this.input.spaceHeld = true
        this.renderer.root.classList.add('space')
      } else if (!mod && !e.altKey && toolKeys[k]) {
        this.state.tool.value = toolKeys[k]
      }
    })
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.input.spaceHeld = false
        this.renderer.root.classList.remove('space')
      }
    })
  }

  private bindPaste() {
    window.addEventListener('paste', (e) => {
      if (this.state.editing.peek()) return
      const text = e.clipboardData?.getData('text/plain')?.trim()
      if (!text) return
      e.preventDefault()
      if (looksLikeUrl(text)) this.addEmbed(text)
      else {
        const c = this.viewportCenter()
        const id = this.board.create({ type: 'note', x: c.x - 110, y: c.y - 110, w: 220, h: 220, text, color: NOTE_COLORS[0] })
        this.state.select([id])
      }
    })
  }
}

export { perf }
