import { effect } from '@preact/signals-core'
import type { Board, BoardChange, EmbedItem, Item } from '../core/board'
import { itemBox } from '../core/board'
import type { Camera } from '../core/camera'
import { boxContainsPoint, boxIntersects, distToSegment, type Box, type Vec } from '../core/geom'
import { arrowGeometry, arrowShape } from '../core/arrows'
import { attachTo, type Attach } from '../core/attach'
import { frameCenter, frameCorners, toLocal, toWorld } from '../core/rotation'
import { pointInShape } from '../core/shapes'
import { Overlay } from './overlay'
import { SpatialIndex } from '../core/spatial'
import { boardExtent, clipItem, holders, windowBox, windowHas, windowOf, type Window } from '../core/nested'
import type { AppState } from '../core/state'
import { LiveInk } from './liveInk'
import { DocView } from './items/doc'
import { EmbedView } from './items/embed'
import { InkView } from './items/ink'
import './items/note'
import './items/app'
import { PlaceholderView } from './items/custom'
import { onItemViewsChange, viewFactory } from './itemViews'
import { itemTypeOf, typeKey } from '../core/itemTypes'
import { ShapeView } from './items/shape'
import { ArrowView } from './items/arrow'
import { TextView } from './items/text'
import { BoardView } from './items/board'
import { FileView, ImageView, LinkView, MediaView, PdfView } from './items/media'
import type { ItemView } from './items/types'

/** Embeds narrower than this on screen show a placeholder instead of a live page. */
const LIVE_MIN_SCREEN_WIDTH = 220
/** Upper bound on simultaneously live iframes. */
export const MAX_LIVE_EMBEDS = 12
/** Render this much beyond each viewport edge, as a fraction of its size, to hide pop-in while panning. */
const OVERSCAN = 0.5
/** Always mount at least this many newly visible items per frame... */
const MOUNT_BATCH = 60
/** ...and keep mounting until this much of the frame is used. */
const MOUNT_BUDGET_MS = 5
/** Below this zoom, text and document bodies are hidden. */
const LOD_FAR = 0.2
/**
 * Semantic zoom: below these on-screen widths an item turns into a title
 * card, and whatever belongs to it is hidden until you zoom closer.
 */
export const CARD_WIDTH: Partial<Record<Item['type'], number>> = { doc: 160, embed: 160, board: 200, link: 140, file: 120, media: 140 }
/** Item types (the note, extensions' types) can set their own. */
export const cardWidth = (it: Item): number | undefined => CARD_WIDTH[it.type] ?? itemTypeOf(it)?.cardWidth
/** Grid spacing in world units. */
export const GRID = 20
/** Inside a nested board: how much of the window it fills when the board around it has fully gone... */
export const BOARD_PAGE_FULL = 0.75
/** ...and when zooming out leaves it, with the board around it fully back. */
export const BOARD_PAGE_LEAVE = 0.5
/** How long a nested board takes to open up to everything on it as you go in, and to close to its frame as you leave. */
const OPEN_MS = 260
const CARD_KIND: Partial<Record<Item['type'], string>> = { doc: 'Document', embed: 'Embed', link: 'Link', file: 'File', media: 'Video' }

export class Renderer {
  readonly root: HTMLDivElement
  readonly world: HTMLDivElement
  readonly overlay: HTMLDivElement
  readonly liveInk: LiveInk
  readonly index = new SpatialIndex()
  private views = new Map<string, ItemView>()
  private mounted = new Set<string>()
  private liveEmbeds = new Set<string>()
  private cullDirty = true
  private raf: number | null = null
  private settleTimer: number | null = null
  private lastZ = 1
  private disposers: (() => void)[] = []
  readonly overlayLayer: Overlay
  private gridEl: HTMLDivElement
  /** Items currently drawn as title cards. */
  private cards = new Set<string>()
  private fsShown: string | null = null
  private pageShown: string | null = null
  private pageFxTimer = 0
  /** The nested board drawn as the whole board right now (you dived into it). */
  private boardShown: string | null = null
  /** How far open each nested board is: 0 shows only what is in its frame, 1 everything on it. */
  private open = new Map<string, number>()
  private openAt = 0
  /** What shows of each item that sits in a nested board. Worked out once, until something moves. */
  private clips = new Map<string, ReturnType<typeof clipItem>>()
  private clipCss = new Map<string, string>()
  private clipsDirty = false
  private extents = new Map<string, Box>()
  /** Items being dragged: they show whole, over the edges of the boards they are in. */
  private lifted: ReadonlySet<string> = new Set()

  constructor(
    container: HTMLElement,
    readonly board: Board,
    readonly camera: Camera,
    readonly state: AppState,
  ) {
    this.root = document.createElement('div')
    // The board moves only with the camera: never let focusing or typing in an item scroll it.
    this.root.addEventListener('scroll', () => {
      this.root.scrollTop = 0
      this.root.scrollLeft = 0
    })
    this.root.className = 'riff-viewport'
    this.root.tabIndex = 0
    this.world = document.createElement('div')
    this.world.className = 'riff-world'
    this.liveInk = new LiveInk(camera)
    this.overlayLayer = new Overlay(board, camera, state, () => this.schedule())
    this.overlay = this.overlayLayer.el
    this.gridEl = document.createElement('div')
    this.gridEl.className = 'riff-grid'
    this.root.append(this.gridEl, this.world, this.liveInk.canvas, this.overlay)
    container.append(this.root)

    for (const item of board.all()) this.index.upsert(item.id, itemBox(item))
    this.disposers.push(board.onChange((c) => this.onBoardChange(c)))
    // An item type came or went (an extension loaded or reloaded): redraw its items.
    this.disposers.push(onItemViewsChange((type) => this.rebuildType(type)))

    this.disposers.push(
      effect(() => {
        const { x, y, z } = camera.state.value
        this.world.style.transform = `scale(${z}) translate(${x}px, ${y}px)`
        if (z !== this.lastZ) this.onZoom(z)
        this.cullDirty = true
        if (this.liveInk.isActive) this.liveInk.schedule()
        this.schedule()
      }),
    )
    this.disposers.push(
      effect(() => {
        const on = state.grid.value
        const { x, y, z } = camera.state.value
        this.gridEl.hidden = !on || z < 0.25
        if (on) {
          const step = GRID * z
          this.gridEl.style.backgroundSize = `${step}px ${step}px`
          this.gridEl.style.backgroundPosition = `${x * z - step / 2}px ${y * z - step / 2}px`
        }
      }),
    )
    this.disposers.push(
      effect(() => {
        void state.focus.value
        this.root.classList.toggle('fullscreen', state.fullscreen.value)
        this.cullDirty = true
        this.schedule()
      }),
    )
    this.disposers.push(effect(() => this.showPage(state.page.value, state.pageHeight.value)))
    this.disposers.push(effect(() => this.showBoardPage(this.focusedBoard(state.focus.value))))
    // How much of the board around a nested board you are in shows: none once
    // it fills the window, all of it by the time zooming out leaves it.
    this.disposers.push(
      effect(() => {
        void camera.state.value
        void camera.viewport.value
        this.showAway()
      }),
    )
    let prevEditing: string | null = null
    this.disposers.push(
      effect(() => {
        const id = state.editing.value
        if (prevEditing && prevEditing !== id) this.views.get(prevEditing)?.setEditing?.(false)
        if (id) {
          this.mountNow(id)
          this.views.get(id)?.setEditing?.(true)
        }
        prevEditing = id
        this.cullDirty = true
        this.schedule()
      }),
    )

    const measure = () => {
      const r = this.root.getBoundingClientRect()
      camera.viewport.value = { w: r.width, h: r.height }
      this.liveInk.resize(r.width, r.height)
      this.cullDirty = true
      this.schedule()
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(this.root)
    this.disposers.push(() => ro.disconnect())
  }

  get stats() {
    return { items: this.board.size, mounted: this.mounted.size, liveEmbeds: this.liveEmbeds.size }
  }

  private schedule() {
    if (this.raf !== null) return
    this.raf = requestAnimationFrame(() => {
      this.raf = null
      this.flush()
    })
  }

  /** Apply pending work now. Normally runs once per animation frame. */
  flush() {
    this.stepOpen()
    if (this.cullDirty) this.cull()
    this.overlayLayer.draw()
  }

  /**
   * Raster scale is fixed while the world layer is promoted, so after a zoom
   * settles we drop and restore the promotion once to re-raster text and ink
   * sharply at the new scale. During the zoom the cached raster is scaled,
   * which is what keeps it smooth.
   */
  /** Rendering strategy for the world layer; switchable for benchmarking. */
  promote = new URLSearchParams(location.search).get('promote') ?? 'none'

  private zoomSettleTimer: number | null = null

  private onZoom(z: number) {
    this.lastZ = z
    // Views that draw at screen resolution (PDF pages) sharpen once zooming stops.
    if (this.zoomSettleTimer) clearTimeout(this.zoomSettleTimer)
    this.zoomSettleTimer = window.setTimeout(() => {
      for (const id of this.mounted) this.views.get(id)?.zoomSettled?.()
    }, 200)
    this.world.classList.toggle('lod-far', z < LOD_FAR)
    if (this.promote === 'none') {
      this.world.style.willChange = 'auto'
      return
    }
    if (this.promote === 'always') return
    if (this.settleTimer) clearTimeout(this.settleTimer)
    this.settleTimer = window.setTimeout(() => {
      this.world.style.willChange = 'auto'
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          this.world.style.willChange = 'transform'
        }),
      )
    }, 160)
  }

  private onBoardChange(c: BoardChange) {
    this.staleClips()
    this.extents.clear()
    for (const id of c.removed) {
      this.index.remove(id)
      const v = this.views.get(id)
      v?.destroy()
      this.views.delete(id)
      this.clipCss.delete(id)
      this.mounted.delete(id)
      this.liveEmbeds.delete(id)
    }
    const changed = [...c.added, ...c.updated]
    for (const id of changed) {
      const item = this.board.get(id)
      if (!item) continue
      this.index.upsert(id, itemBox(item))
      this.views.get(id)?.update(item)
    }
    // Local additions (a just-finished stroke) mount in the same frame so the
    // committed ink replaces the live ink without a flicker.
    if (c.local) for (const id of c.added) if (this.isInOverscan(id)) this.mountNow(id)
    if (c.removed.size || changed.length) {
      // What is on the nested board you are in may reach further (or less far) now.
      this.showAway()
      this.cullDirty = true
      this.overlayLayer.invalidate()
      this.schedule()
    }
  }

  private createView(item: Item): ItemView {
    // Item types defined through the item-type interface: the note, and extensions' types.
    const make = viewFactory(typeKey(item))
    if (make) return make(item, { board: this.board })
    switch (item.type) {
      case 'ink':
        return new InkView(item)
      case 'shape':
        return new ShapeView(item, this.board)
      case 'arrow':
        return new ArrowView(item, this.board)
      case 'text':
        return new TextView(item, this.board)
      case 'custom':
      case 'note':
      case 'app':
        // Its type isn't here (an extension that isn't loaded): keep it, say what it needs.
        return new PlaceholderView(item)
      case 'embed':
        return new EmbedView(item)
      case 'doc':
        return new DocView(item, this.board)
      case 'board':
        return new BoardView(item, this.board)
      case 'image':
        return new ImageView(item, this.board)
      case 'pdf':
        return new PdfView(item, this.board)
      case 'media':
        return new MediaView(item, this.board)
      case 'file':
        return new FileView(item, this.board)
      case 'link':
        return new LinkView(item)
    }
  }

  /** Throw away the views of one item type and draw them again with whatever view it has now. */
  private rebuildType(type: string) {
    // A list first: mounting adds new views to the map being walked.
    const ids = [...this.views.keys()].filter((id) => {
      const it = this.board.get(id)
      return !!it && typeKey(it) === type
    })
    for (const id of ids) {
      const v = this.views.get(id)!
      const wasMounted = this.mounted.has(id)
      v.destroy()
      this.views.delete(id)
      this.clipCss.delete(id)
      this.mounted.delete(id)
      this.cards.delete(id)
      if (wasMounted) this.mountNow(id)
      // The editing effect only fires when the id changes, so hand the new view its state.
      if (this.state.editing.peek() === id) this.views.get(id)?.setEditing?.(true)
    }
    this.cullDirty = true
    this.schedule()
  }

  getView(id: string) {
    return this.views.get(id)
  }

  getElement(id: string) {
    return this.views.get(id)?.el
  }

  private mountNow(id: string) {
    if (this.mounted.has(id)) return
    const item = this.board.get(id)
    if (!item) return
    let v = this.views.get(id)
    if (!v) {
      v = this.createView(item)
      this.views.set(id, v)
    }
    if (v.el.parentNode !== this.world) this.world.append(v.el)
    else v.el.style.display = ''
    v.el.classList.toggle('page-off', this.offPage(id))
    this.mounted.add(id)
    this.applyClip(id)
    if (v instanceof DocView) v.ensureEditor()
  }

  /**
   * Off-screen items are hidden rather than removed, so scrolling back is a
   * style flip instead of rebuilding DOM.
   */
  private unmount(id: string) {
    const v = this.views.get(id)
    if (!v) return
    v.setLive?.(false)
    this.liveEmbeds.delete(id)
    v.el.style.display = 'none'
    this.mounted.delete(id)
  }

  private overscanBox(): Box {
    const vp = this.camera.viewportWorld()
    return {
      x: vp.x - vp.w * OVERSCAN,
      y: vp.y - vp.h * OVERSCAN,
      w: vp.w * (1 + 2 * OVERSCAN),
      h: vp.h * (1 + 2 * OVERSCAN),
    }
  }

  private isInOverscan(id: string) {
    const b = this.index.getBox(id)
    return !!b && boxIntersects(b, this.overscanBox())
  }

  private cull() {
    this.cullDirty = false
    const visible = this.index.query(this.overscanBox())
    const editing = this.state.editing.peek()
    if (editing) visible.add(editing)
    for (const id of visible) if (this.hidden(id)) visible.delete(id)
    // Full screen: only the item and what belongs to it.
    const fs = this.state.fullscreen.peek() ? this.state.focus.peek() : null
    if (fs) {
      const keep = new Set(this.board.withDescendants([fs]))
      for (const id of visible) if (!keep.has(id)) visible.delete(id)
      this.root.style.setProperty('--fs-bg', this.fullscreenBg(this.board.get(fs)))
    }
    for (const id of this.mounted) if (!visible.has(id)) this.unmount(id)
    const toMount: string[] = []
    for (const id of visible) if (!this.mounted.has(id)) toMount.push(id)
    if (toMount.length > MOUNT_BATCH) {
      // Zooming out can reveal thousands of items at once. Mount the ones
      // nearest the middle of the screen first and spread the rest over the
      // next frames, so the camera never stalls waiting for DOM work.
      const vp = this.camera.viewportWorld()
      const cx = vp.x + vp.w / 2
      const cy = vp.y + vp.h / 2
      const d = (id: string) => {
        const b = this.index.getBox(id)!
        return Math.abs(b.x + b.w / 2 - cx) + Math.abs(b.y + b.h / 2 - cy)
      }
      toMount.sort((a, b) => d(a) - d(b))
    }
    const t0 = performance.now()
    let i = 0
    for (; i < toMount.length; i++) {
      if (i >= MOUNT_BATCH && performance.now() - t0 > MOUNT_BUDGET_MS) break
      this.mountNow(toMount[i])
    }
    if (i < toMount.length) {
      this.cullDirty = true
      this.schedule()
    }
    if (this.fsShown !== fs) {
      if (this.fsShown) this.views.get(this.fsShown)?.el.classList.remove('fs')
      this.fsShown = null
    }
    if (fs && this.views.has(fs)) {
      this.views.get(fs)!.el.classList.add('fs')
      this.fsShown = fs
    }
    this.updateClips()
    this.updateCards()
    this.updateLiveEmbeds()
  }

  /**
   * While a document is open as a page, or you are inside a nested board,
   * everything but it and what belongs to it steps back.
   */
  private offPage(id: string) {
    const p = this.state.page.peek() ?? this.boardShown
    return !!p && id !== p && !this.board.ancestors(id).some((a) => a.id === p)
  }

  /** The nested board you are inside, if the item you are in is one. */
  focusedBoard(focus = this.state.focus.peek()): string | null {
    return focus && this.board.get(focus)?.type === 'board' ? focus : null
  }

  /**
   * Inside a nested board, it becomes the board: its edges, tint and title
   * bar go and the board around it fades away, as a document becomes a page.
   * Zoom out and the board around it comes back as you leave.
   */
  private showBoardPage(id: string | null) {
    const prev = this.boardShown
    if (prev === id) return
    if (prev) this.views.get(prev)?.el.classList.remove('page-board')
    this.boardShown = id
    this.root.classList.toggle('board-page', !!id)
    if (!id) this.root.style.removeProperty('--away')
    this.root.classList.add('page-fx')
    clearTimeout(this.pageFxTimer)
    this.pageFxTimer = window.setTimeout(() => this.root.classList.remove('page-fx'), 450)
    for (const m of this.mounted) this.views.get(m)?.el.classList.toggle('page-off', this.offPage(m))
    if (id) {
      this.mountNow(id)
      this.views.get(id)?.el.classList.add('page-board')
    }
    this.schedule()
  }

  private showAway() {
    const it = this.boardShown ? this.board.get(this.boardShown) : undefined
    if (!it) return
    const z = this.camera.z
    const { w, h } = this.camera.viewport.peek()
    const b = this.viewBox(it)
    const fill = Math.max((b.w * z) / w, (b.h * z) / h)
    const away = Math.min(1, Math.max(0, (BOARD_PAGE_FULL - fill) / (BOARD_PAGE_FULL - BOARD_PAGE_LEAVE)))
    this.root.style.setProperty('--away', away.toFixed(3))
  }

  /**
   * The item you are inside, and everything it sits in: the ground you are
   * drawing on, not something to select, snap to or attach an arrow to.
   */
  aroundFocus(it: Item) {
    const f = this.state.focus.peek()
    return !!f && (it.id === f || this.board.ancestors(f).some((a) => a.id === it.id))
  }

  /** Items outside the nested board you are in can't be picked, as in full screen. */
  outsidePage(it: Item) {
    const b = this.boardShown
    return !!b && !this.state.page.peek() && it.id !== b && !this.board.ancestors(it.id).some((a) => a.id === b)
  }

  /**
   * Open a document as a page, or (null) put it back on the board. The board
   * fades rather than disappears, so it reads as one world, not a new screen.
   */
  private showPage(id: string | null, height: number) {
    const prev = this.pageShown
    if (prev && prev !== id) {
      const v = this.views.get(prev)
      v?.el.classList.remove('page-doc')
      if (v instanceof DocView) v.setPageHeight(null)
    }
    this.pageShown = id
    this.root.classList.toggle('page', !!id)
    // Transitions only around the switch, so they never slow everyday editing.
    this.root.classList.add('page-fx')
    clearTimeout(this.pageFxTimer)
    this.pageFxTimer = window.setTimeout(() => this.root.classList.remove('page-fx'), 450)
    for (const m of this.mounted) this.views.get(m)?.el.classList.toggle('page-off', this.offPage(m))
    if (id) {
      this.mountNow(id)
      const v = this.views.get(id)
      v?.el.classList.add('page-doc')
      if (v instanceof DocView) v.setPageHeight(height)
    }
    this.schedule()
  }

  /** Is this item drawn as a title card at the current zoom? */
  isCard(it: Item) {
    const min = cardWidth(it)
    // What you are inside is never a card, however small its frame is next to everything on it.
    return min !== undefined && it.w * this.camera.z < min && !this.aroundFocus(it)
  }

  /** In full screen, everything but the item and what belongs to it is hidden. */
  outsideFullscreen(it: Item) {
    const fs = this.state.fullscreen.peek() ? this.state.focus.peek() : null
    return !!fs && it.id !== fs && !this.board.ancestors(it.id).some((a) => a.id === fs)
  }

  /** Items that belong to something shown as a card are hidden. */
  hiddenByCard(id: string) {
    const it = this.board.get(id)
    if (!it?.parentId) return false
    for (const a of this.board.ancestors(id)) if (this.isCard(a)) return true
    return false
  }

  // ---- Nested boards: windows from outside, infinite inside ----

  /** Everything there is to see in an item: a nested board and all that is on it, past its edges too. */
  viewBox(it: Item): Box {
    if (it.type !== 'board') return itemBox(it)
    let b = this.extents.get(it.id)
    if (!b) this.extents.set(it.id, (b = boardExtent(this.board, it.id)))
    return b
  }

  /** Open the nested boards you are inside, and close the others, a step at a time. */
  private stepOpen() {
    const f = this.state.focus.peek()
    const inside = new Set<string>()
    if (f) for (const it of [this.board.get(f), ...this.board.ancestors(f)]) if (it?.type === 'board') inside.add(it.id)
    const now = performance.now()
    const step = Math.min(50, now - this.openAt) / OPEN_MS
    this.openAt = now
    let changed = false
    for (const id of new Set([...this.open.keys(), ...inside])) {
      const from = this.open.get(id) ?? 0
      const to = inside.has(id) ? 1 : 0
      const next = from < to ? Math.min(to, from + step) : Math.max(to, from - step)
      if (next === from) continue
      changed = true
      if (next || to) this.open.set(id, next)
      else this.open.delete(id)
    }
    if (!changed) return
    this.staleClips()
    this.cullDirty = true
    this.schedule()
  }

  /** The windows an item shows through: the frames of the nested boards it sits in, unless you are inside them. */
  private windows(id: string): Window[] {
    const out: Window[] = []
    if (this.lifted.has(id)) return out
    for (const h of this.board.ancestors(id)) {
      if (this.lifted.has(h.id) && h.type !== 'board') break
      if (h.type !== 'board') continue
      const open = this.open.get(h.id) ?? 0
      if (open < 1) out.push(windowOf(h, open, open ? this.viewBox(h) : undefined))
      // A board being dragged still frames what is on it, but nothing frames the board.
      if (this.lifted.has(h.id)) break
    }
    return out
  }

  private clipOf(id: string): ReturnType<typeof clipItem> {
    const it = this.board.get(id)
    if (!it?.parentId) return 'all'
    let c = this.clips.get(id)
    if (!c) this.clips.set(id, (c = clipItem(it, this.windows(id))))
    return c
  }

  private applyClip(id: string) {
    const c = this.clipOf(id)
    const css = typeof c === 'object' ? `path("${c.path}")` : ''
    if ((this.clipCss.get(id) ?? '') === css) return
    this.views.get(id)!.el.style.clipPath = css
    if (css) this.clipCss.set(id, css)
    else this.clipCss.delete(id)
  }

  /** Something moved, or a nested board opened or closed: what shows of each item is worked out again. */
  private staleClips() {
    this.clips.clear()
    this.clipsDirty = true
  }

  /** Moving the camera never changes a clip, so panning and zooming skip this. */
  private updateClips() {
    if (!this.clipsDirty) return
    this.clipsDirty = false
    for (const id of this.mounted) this.applyClip(id)
  }

  /** Not showing: inside something drawn as a title card, or past the edge of a nested board you are not in. */
  hidden(id: string) {
    return this.hiddenByCard(id) || this.clipOf(id) === 'none'
  }

  /** Whether a point on an item (or, for `inside`, in it) shows from where you are. */
  showsAt(id: string, p: Vec, inside = false) {
    const it = this.board.get(id)
    if (!it) return true
    const ws = this.windows(id)
    const open = this.open.get(id) ?? 0
    if (inside && it.type === 'board' && open < 1) ws.push(windowOf(it, open, this.viewBox(it)))
    return ws.every((w) => windowHas(w, p))
  }

  /** Show these items whole while they are dragged, or (null) let their boards' edges hide them again. */
  lift(ids: Iterable<string> | null) {
    if (!ids && !this.lifted.size) return
    this.lifted = new Set(ids ?? [])
    this.staleClips()
    this.cullDirty = true
    this.schedule()
  }

  /**
   * The board an item belongs to when it is dropped at `p`: still its own,
   * or, dragged out past the edge of a board you are looking at from outside,
   * the one around it.
   */
  homeAt(it: Item, p: Vec): string | null {
    let home = it.parentId ?? null
    for (const h of holders(this.board, it.id)) if (!this.open.get(h.id) && !windowHas(windowOf(h), p)) home = h.parentId ?? null
    return home
  }

  private updateCards() {
    for (const id of this.mounted) {
      const it = this.board.get(id)
      if (!it || cardWidth(it) === undefined) continue
      const on = this.isCard(it)
      if (on === this.cards.has(id)) continue
      const el = this.views.get(id)!.el
      if (on) {
        this.cards.add(id)
        if (itemTypeOf(it)?.cardFace !== false) {
          let face = el.querySelector(':scope > .riff-cardface') as HTMLDivElement | null
          if (!face) {
            face = document.createElement('div')
            face.className = 'riff-cardface'
            el.append(face)
          }
          const n = this.board.withDescendants([id]).length - 1
          face.innerHTML = `<b></b><span></span>`
          face.firstElementChild!.textContent = this.cardTitle(it)
          face.lastElementChild!.textContent = it.type === 'board' ? `Board · ${n} item${n === 1 ? '' : 's'}` : CARD_KIND[it.type] ?? itemTypeOf(it)?.label ?? 'Embed'
        }
      } else this.cards.delete(id)
      el.classList.toggle('card', on)
    }
  }

  /** The colour around a full-screen item, so its edges disappear. */
  fullscreenBg(it?: Item): string {
    const own = it && itemTypeOf(it)?.color?.(it)
    if (own) return own
    if (it?.type === 'board') return `color-mix(in srgb, ${it.color} 6%, #fff)`
    if (it?.type === 'embed') return '#1c1c1e'
    if (it?.type === 'media') return '#000'
    return '#fff'
  }

  cardTitle(it: Item): string {
    const spec = itemTypeOf(it)
    if (spec?.title) return spec.title(it).slice(0, 40)
    if (it.type === 'board') return it.text || 'Untitled board'
    if (it.type === 'embed') return it.title || it.url
    if (it.type === 'link') return it.title || it.url
    if (it.type === 'file' || it.type === 'media' || it.type === 'pdf' || it.type === 'image') return it.name
    if (it.type === 'doc') {
      if (it.title) return it.title
      const f = this.board.docContent(it.id)
      const first = f?.toArray()[0]
      const t = first ? first.toString().replace(/<[^>]+>/g, '').trim() : ''
      return t || 'Untitled document'
    }
    return ''
  }

  /** Decide which embeds run live: on screen, big enough to use, biggest first, capped. */
  private updateLiveEmbeds() {
    const vp = this.camera.viewportWorld()
    const z = this.camera.z
    const editing = this.state.editing.peek()
    const candidates: { id: string; area: number }[] = []
    for (const id of this.mounted) {
      const item = this.board.get(id)
      if (!item || (item.type !== 'embed' && !itemTypeOf(item)?.live)) continue
      const onScreen = boxIntersects(itemBox(item), vp)
      const bigEnough = item.w * z >= LIVE_MIN_SCREEN_WIDTH && !this.cards.has(id)
      if (id === editing) candidates.push({ id, area: Infinity })
      else if (onScreen && bigEnough) candidates.push({ id, area: item.w * item.h })
    }
    candidates.sort((a, b) => b.area - a.area)
    const next = new Set(candidates.slice(0, MAX_LIVE_EMBEDS).map((c) => c.id))
    for (const id of this.liveEmbeds) if (!next.has(id)) this.views.get(id)?.setLive?.(false)
    for (const id of next) this.views.get(id)?.setLive?.(true)
    this.liveEmbeds = next
  }

  /** Topmost item under a world point, using each item's real geometry and rotation. */
  hitTest(p: Vec, tolerancePx = 6, opts: { includeLocked?: boolean } = {}): Item | undefined {
    const tol = tolerancePx / this.camera.z
    const ids = this.index.query({ x: p.x - tol, y: p.y - tol, w: tol * 2, h: tol * 2 })
    let best: Item | undefined
    for (const id of ids) {
      const it = this.board.get(id)
      if (!it || (best && best.z > it.z)) continue
      if (it.locked && !opts.includeLocked) continue
      // Inside a board you dived into, its empty space acts like the board around it.
      if (it.type === 'board' && it.id === this.state.focus.peek()) continue
      if (it.parentId && (this.hidden(it.id) || !this.showsAt(it.id, p))) continue
      if (this.outsideFullscreen(it) || this.outsidePage(it)) continue
      if (!itemHit(it, p, tol)) continue
      best = it
    }
    return best
  }

  /**
   * How an arrow end at a world point would attach: to the item under it, or
   * one whose edge is within reach. Of items inside one another the smallest
   * wins, so a box drawn around others doesn't get in the way of them.
   */
  attachAt(p: Vec, opts: { inside?: boolean; touch?: boolean } = {}): Attach | null {
    const px = 1 / this.camera.z
    const reach = opts.touch ? 22 : 12
    const r = reach * px
    const items = [...this.index.query({ x: p.x - r, y: p.y - r, w: r * 2, h: r * 2 })]
      .map((id) => this.board.get(id))
      .filter((it): it is Item => !!it && it.type !== 'ink' && it.type !== 'arrow' && !this.outsideFullscreen(it) && !this.outsidePage(it) && !this.aroundFocus(it) && this.showsAt(it.id, p))
      .sort((a, b) => b.z - a.z)
    let best: { hit: Attach; within: boolean; area: number } | null = null
    for (const it of items) {
      const hit = attachTo(it, p, px, reach, opts.inside)
      if (!hit) continue
      const { within, ...rest } = hit
      const area = it.w * it.h
      // Being in an item counts for more than being next to one, unless the one next to you is much smaller (it sits inside).
      const score = area * (within ? 1 : 2)
      if (!best || score < best.area * (best.within ? 1 : 2)) best = { hit: rest, within, area }
      // Nothing can be reached through an item you can't see through.
      if (within && !(it.type === 'shape' && it.fill === 'none')) break
    }
    return best?.hit ?? null
  }

  /** Unlocked items touched by a world-space brush rectangle. */
  itemsInBox(box: Box): string[] {
    const out: string[] = []
    for (const id of this.index.query(box)) {
      const it = this.board.get(id)
      if (!it || it.locked || this.outsideFullscreen(it) || this.outsidePage(it) || this.aroundFocus(it) || this.hidden(id)) continue
      if (it.parentId && !this.windows(id).every((w) => boxIntersects(windowBox(w), box))) continue
      if (it.type === 'ink') {
        if (!inkIntersectsBox(it, box)) continue
      } else if (it.type === 'arrow') {
        const g = arrowGeometry(arrowShape(it))
        if (!polylineIntersectsBox(g.samples, box)) continue
      } else if (it.rot) {
        if (!polylineIntersectsBox([...frameCorners(it), frameCorners(it)[0]], box) && !boxContainsPoint(box, frameCenter(it))) continue
      }
      out.push(id)
    }
    return out
  }

  /** Bounds of everything that shows on the root board. What is in a nested board is within its frame. */
  contentBounds(): Box | null {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity
    for (const it of this.board.all()) {
      if (holders(this.board, it.id).length) continue
      minX = Math.min(minX, it.x)
      minY = Math.min(minY, it.y)
      maxX = Math.max(maxX, it.x + it.w)
      maxY = Math.max(maxY, it.y + it.h)
    }
    return minX === Infinity ? null : { x: minX, y: minY, w: maxX - minX, h: maxY - minY }
  }

  embedIsLive(id: string) {
    return this.liveEmbeds.has(id)
  }

  dispose() {
    for (const d of this.disposers) d()
    for (const v of this.views.values()) v.destroy()
    this.root.remove()
  }
}

export const inkHit = (pts: number[], ox: number, oy: number, p: Vec, r: number) => {
  if (pts.length < 6) return Math.hypot(pts[0] + ox - p.x, pts[1] + oy - p.y) <= r
  for (let i = 3; i < pts.length; i += 3) {
    const a = { x: pts[i - 3] + ox, y: pts[i - 2] + oy }
    const b = { x: pts[i] + ox, y: pts[i + 1] + oy }
    if (distToSegment(p, a, b) <= r) return true
  }
  return false
}

/** Precise hit test for one item at a world point. */
export const itemHit = (it: Item, p: Vec, tol: number): boolean => {
  if (it.type === 'arrow') {
    const g = arrowGeometry(arrowShape(it))
    for (let i = 1; i < g.samples.length; i++) if (distToSegment(p, g.samples[i - 1], g.samples[i]) <= tol + it.size / 2 + 2) return true
    return false
  }
  const l = toLocal(it, p)
  if (it.type === 'ink') return inkHit(it.points, it.x, it.y, l, tol + it.size / 2)
  if (it.type === 'shape') return pointInShape(it.kind, it.w, it.h, { x: l.x - it.x, y: l.y - it.y }, tol)
  return l.x >= it.x - tol && l.y >= it.y - tol && l.x <= it.x + it.w + tol && l.y <= it.y + it.h + tol
}

const inkIntersectsBox = (it: Extract<Item, { type: 'ink' }>, box: Box) => {
  const pts = it.points
  for (let i = 0; i < pts.length; i += 3) {
    const q = toWorld(it, { x: pts[i] + it.x, y: pts[i + 1] + it.y })
    if (q.x >= box.x && q.x <= box.x + box.w && q.y >= box.y && q.y <= box.y + box.h) return true
  }
  return false
}

const polylineIntersectsBox = (pts: Vec[], box: Box) => {
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 8))
    for (let k = 0; k <= n; k++) {
      const x = a.x + ((b.x - a.x) * k) / n
      const y = a.y + ((b.y - a.y) * k) / n
      if (x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h) return true
    }
  }
  return pts.length === 1 && boxContainsPoint(box, pts[0])
}

export type { EmbedItem }
