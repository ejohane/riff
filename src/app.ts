import { effect, signal } from '@preact/signals-core'
import { IndexeddbPersistence } from 'y-indexeddb'
import { canDive, isCustomType, itemTypeNamed, itemTypeOf } from './core/itemTypes'
import { Board } from './core/board'
import { Camera, MAX_ZOOM, unitFor, type CameraState } from './core/camera'

/** How big a page's text is when you open a document: 110%, so 16px body text reads at about 17.6px. */
const PAGE_TEXT_SCALE = 1.1
import { resolveEmbed } from './core/embeds'
import { ARROW_LABEL_SIZES, AppState, LABEL_SIZES, NUMBERED_TOOLS, TEXT_SIZES, type TextSize, type ToolId } from './core/state'
import { alignPatches, distributePatches, type AlignKind } from './core/arrange'
import { boxUnion } from './core/geom'
import { movePatches } from './core/transform'
import { itemBox, type Align, type ArrowHead, type ArrowRoute, type Dash } from './core/board'
import { exportSvg, svgToPng } from './export/svg'
import { ContextMenu, ShortcutSheet } from './ui/menu'
import { Mold } from './mold/mold'
import { perf } from './perf/monitor'
import { PerfOverlay } from './perf/overlay'
import { Renderer } from './render/renderer'
import { seedBench, seedDive, seedWelcome } from './seed'
import { InputManager } from './tools/input'
import { ArrowTool, DrawTool, EraserTool, HandTool, NoteTool, SelectTool, ShapeTool, TextTool, type ToolContext } from './tools/tools'
import type { Item, NewItem } from './core/board'
import { defaultBend, type ShapeKind } from './core/arrows'
import type { Tool } from './tools/types'
import { Toolbar } from './ui/toolbar'
import { ExpandButton, ICON_EXIT_FULLSCREEN, ICON_FULLSCREEN } from './ui/expand'
import { PageBar } from './ui/pageBar'
import { DocBar } from './ui/docBar'
import { docMarkdown } from './agent/docRead'
import { docKeysUsed, loadDocEditor } from './doc/shared'
import { LiveSync } from './sync/live'
import { Library, boardUrl, libraryUrl, onLibraryEvent, touchBoard } from './library/store'
import { LibraryScreen } from './ui/library'
import { BoardChip } from './ui/boardChip'
import { Ingest } from './ingest/ingest'
import { Navigator } from './nav/navigator'
import { Travel } from './graph/travel'
import { CommentLayer } from './comments/ui'
import { CommentTool } from './comments/tool'
import { Buddy } from './buddy/buddy'
import { Commands } from './buddy/commands'
import { AppHost } from './apps/host'
import { setAppServices } from './render/items/app'
import { writeClipboardText } from './core/clipboard'
import { clearAttr, markOn, runsOf, setMark, storedRuns, type Mark } from './core/richText'
import { activeRich, shortcutMark, sizeStep } from './render/items/richEdit'

const REOPEN_CHAT = 'riff:reopen-chat'

/** Which field holds the name of a thing you can be inside, when the breadcrumb can rename it. */
const crumbNameKey = (it: Item): 'text' | 'title' | 'name' | null =>
  it.type === 'board' ? 'text' : it.type === 'doc' || it.type === 'embed' ? 'title' : it.type === 'media' ? 'name' : null

export interface AppOptions {
  boardName: string
  /** Sync with the Riff server that served this page, so agents can work on the board too. */
  live?: boolean
  /** Leave a new board empty instead of adding the welcome items. */
  blank?: boolean
  bench?: { n: number; embeds: number; embedUrl: string }
  /** Where the boards are, for the library screen. */
  library?: Library
}

export class App {
  readonly board = new Board()
  readonly camera = new Camera()
  readonly state = new AppState()
  renderer!: Renderer
  input!: InputManager
  tools!: Record<ToolId, Tool>
  persistence?: IndexeddbPersistence
  live?: LiveSync
  overlay!: PerfOverlay
  menu!: ContextMenu
  sheet!: ShortcutSheet
  /** Paste and drop: pictures, PDFs, video, files, links and text. */
  ingest!: Ingest
  /** Search, minimap, links and bookmarks. */
  nav!: Navigator
  /** Following connections from thing to thing, across every board. */
  travel!: Travel
  /** Comments you and the agent talk in, pinned on the board. */
  comments!: CommentLayer
  /** Your companion: the glowing cursor you talk to, which can use the whole app. */
  buddy?: Buddy
  /** Everything the person can do, by name, for the companion's agent. */
  commands?: Commands
  /** Your settings and extensions, from ~/.riff. */
  mold!: Mold
  /** ms from navigation start until the board was on screen and taking input. */
  openMs = 0
  library?: LibraryScreen
  /** This tab stopped showing its board: it was renamed or deleted from the library. */
  private left = false

  constructor(
    private container: HTMLElement,
    private opts: AppOptions,
  ) {}

  async start() {
    // The document editor is its own chunk: fetch it alongside the board.
    const docEditor = loadDocEditor()
    // The browser always keeps its own copy: it opens at once, and work done
    // while the server is away isn't lost.
    this.persistence = new IndexeddbPersistence(`riff:${this.opts.boardName}`, this.board.doc)
    await this.persistence.whenSynced
    let synced = true
    if (this.opts.live) {
      this.live = new LiveSync(this, this.opts.boardName)
      // Nothing here yet: wait for the server's copy, or carry on without it.
      if (this.board.size === 0) synced = await Promise.race([this.live.ready.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))])
    }
    // Things that are on other boards too: show them as they are now, not as this board last had them.
    if (this.live) await this.live.things.ready(this.board.thingIds())
    // Loading from disk is not an undoable edit.
    this.board.undo.clear()
    // A board made in the library starts empty; only a brand-new unnamed board gets the welcome items.
    const madeOnPurpose = this.board.doc.getMap('meta').has('created')
    if (this.board.size === 0 && synced && !this.opts.blank && !madeOnPurpose) {
      if (this.opts.bench) seedBench(this.board, this.opts.bench.n, this.opts.bench.embeds, this.opts.bench.embedUrl)
      else if (new URLSearchParams(location.search).get('demo') === 'dive') seedDive(this.board, new URL('demo-site.html', location.href).href)
      else seedWelcome(this.board)
      this.board.undo.clear()
    }

    // Documents show their text from the first frame.
    if (this.board.all().some((i) => i.type === 'doc')) await docEditor
    this.renderer = new Renderer(this.container, this.board, this.camera, this.state)
    const ctx: ToolContext = {
      board: this.board,
      camera: this.camera,
      state: this.state,
      renderer: this.renderer,
      setTool: (t) => (this.state.tool.value = t),
      dive: (id) => this.diveInto(id),
    }
    this.tools = {
      select: new SelectTool(ctx),
      draw: new DrawTool(ctx),
      highlight: new DrawTool(ctx, 'highlight'),
      eraser: new EraserTool(ctx),
      hand: new HandTool(ctx),
      shape: new ShapeTool(ctx),
      arrow: new ArrowTool(ctx, 'arrow'),
      line: new ArrowTool(ctx, 'line'),
      text: new TextTool(ctx),
      note: new NoteTool(ctx),
      comment: new CommentTool(ctx, () => this.comments),
    }
    this.input = new InputManager(this.renderer, this.camera, this.state, () => this.tools[this.state.tool.value])

    let prevTool: ToolId = this.state.tool.peek()
    effect(() => {
      const t = this.state.tool.value
      if (t !== prevTool) this.tools[prevTool].cancel()
      prevTool = t
      this.renderer.root.dataset.tool = t
      this.state.hover.value = null
      if (t !== 'select') {
        // Picking a creation tool lets go of the selection, so style changes
        // made for the next shape don't restyle the last one.
        this.state.editing.value = null
        this.state.select([])
      }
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

    // Leaving an empty text item deletes it, like closing an empty text box.
    let prevEditing: string | null = null
    effect(() => {
      const id = this.state.editing.value
      if (prevEditing && prevEditing !== id) {
        const it = this.board.get(prevEditing)
        if (it?.type === 'text' && !it.text.trim()) {
          this.board.delete([it.id])
          this.pruneSelection()
        }
      }
      prevEditing = id
    })

    new Toolbar(this.container, this)
    this.buildLibrary()
    if (this.live) {
      this.container.append(this.live.status)
      this.live.watchView()
    }
    this.watchZoomForDive()
    this.watchPage()
    this.watchFullscreen()
    this.buildBreadcrumb()
    new ExpandButton(this.container, this)
    new DocBar(this.container, this)
    new PageBar(this.container, this)
    effect(() => {
      // Whatever you make while dived into something belongs to it.
      this.board.defaultParent = this.state.focus.value
    })
    this.menu = new ContextMenu(this.container, this)
    this.sheet = new ShortcutSheet(this.container)
    this.mold = new Mold(this, this.container)
    // Before the rest: while it is open, its keys come first.
    this.travel = new Travel(this.container, this)
    this.nav = new Navigator(this, this.container)
    setAppServices(new AppHost(this))
    this.comments = new CommentLayer(this, this.container)
    if (!this.opts.bench || new URLSearchParams(location.search).has('buddy')) {
      this.buddy = new Buddy(this, this.container)
      this.commands = new Commands(this, this.buddy)
      const live = this.live
      if (live) this.buddy.send = (m) => live.sendJson(m)
      if (live?.buddyState) this.buddy.update(live.buddyState)
      this.buddy.setConnected(!!live && live.status.dataset.state === 'live')
    }
    this.followAgentLinks()
    this.renderer.root.addEventListener('contextmenu', (e) => {
      e.preventDefault()
      this.openContextMenu(e.clientX, e.clientY)
    })
    this.input.onTwoFingerTap = () => this.undo()
    this.input.onLongPress = (x, y) => this.openContextMenu(x, y)
    this.bindKeys()
    this.ingest = new Ingest(this)

    // Your settings and extensions, before the board shows (but never held up for long).
    await Promise.race([this.mold.start(), new Promise((r) => setTimeout(r, 1500))])

    // Fit the board on first open.
    await new Promise((r) => requestAnimationFrame(r))
    const b = this.renderer.contentBounds()
    if (this.opts.bench) this.camera.set(this.camera.fitState({ x: -960, y: -600, w: 1920, h: 1200 }, 20, 1))
    else if (b) this.camera.set(this.camera.fitState(b, 80, 1))
    this.renderer.flush()
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    this.openMs = performance.now()
    // A link to an item or bookmark in the address: go straight there.
    if (this.nav.arrive() || this.nav.openFromHash()) await new Promise((r) => setTimeout(r, this.nav.lastFlightMs + 50))
    document.body.dataset.ready = 'true'
  }

  /**
   * Links in the agent's answers (chat and comments) to items, as
   * riff://<board>/<item>: on this board the view flies to the item; on
   * another board that board opens at the item, with the chat still open.
   */
  private followAgentLinks() {
    document.addEventListener('click', (e) => {
      const a = (e.target as Element | null)?.closest?.('a.riff-ref') as HTMLAnchorElement | null
      if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const board = a.dataset.board ?? ''
      const item = a.dataset.item
      if (board === this.opts.boardName) {
        e.preventDefault()
        if (this.library?.isOpen) this.library.close()
        if (item) this.nav.goToItem(item)
        return
      }
      // Another board: let the link load it. The conversation lives on the server; reopen the chat there.
      if (this.buddy?.chatOpen) sessionStorage.setItem(REOPEN_CHAT, '1')
    }, true)
    if (sessionStorage.getItem(REOPEN_CHAT)) {
      sessionStorage.removeItem(REOPEN_CHAT)
      requestAnimationFrame(() => this.buddy?.openChat())
    }
  }

  /** The board button (top left): the logo opens the library, the name renames the board in place. */
  private buildLibrary() {
    const lib = this.opts.library
    if (!lib || this.opts.bench) return
    touchBoard(this.opts.boardName, 'opened')
    let editTimer = 0
    this.board.onChange((c) => {
      if (!c.local || this.left) return
      clearTimeout(editTimer)
      editTimer = window.setTimeout(() => touchBoard(this.opts.boardName, 'edited'), 400)
    })
    const chip = (this.chip = new BoardChip(this.opts.boardName, {
      openLibrary: () => void this.library?.open(),
      rename: (to) => this.renameHere(to),
    }))
    this.container.append(chip.el)
    effect(() => {
      chip.el.hidden = !!this.state.focus.value
    })
    this.library = new LibraryScreen(this.container, {
      library: lib,
      current: this.opts.boardName,
      overBoard: true,
      onClose: () => {
        // The board behind was renamed or deleted: open what it is now, or the library page.
        if (this.left) location.replace(this.renamedTo ? boardUrl(this.renamedTo) : libraryUrl())
        else this.renderer.root.focus({ preventScroll: true })
      },
      onCurrentGone: (to) => this.leaveBoard(to),
    })
    onLibraryEvent((e) => {
      if (this.renamingFrom) return
      if (e.event === 'renamed' && e.from === this.opts.boardName) this.boardGone(e.to)
      else if (e.event === 'deleted' && e.name === this.opts.boardName) this.boardGone(null)
    })
  }

  private chip?: BoardChip
  private renamedTo: string | null = null
  /** This tab is renaming its own board: it keeps the board open under the new name. */
  private renamingFrom: string | null = null
  /** The rename under way is this tab's own (so the server's "renamed" notice is not a reason to leave). */
  ownRename = () => this.renamingFrom !== null

  /**
   * Rename the open board without leaving it: the file (or the browser's copy)
   * takes the new name, and this tab carries on with the same board, view and
   * selection, now saved and synced under the new name. Throws with a message
   * the person can read when the name can't be used.
   */
  async renameHere(raw: string): Promise<string> {
    const lib = this.opts.library
    const from = this.opts.boardName
    if (!lib || this.left) return from
    this.renamingFrom = from
    try {
      const to = await lib.rename(from, raw)
      if (to === from) return to
      // The browser's copy moved to the new name; keep saving there from now on.
      await this.persistence?.destroy()
      this.persistence = new IndexeddbPersistence(`riff:${to}`, this.board.doc)
      this.opts.boardName = to
      this.live?.retarget(to)
      history.replaceState(history.state, '', boardUrl(to) + location.hash)
      this.library?.setCurrent(to)
      touchBoard(to, 'opened')
      return to
    } finally {
      this.renamingFrom = null
    }
  }

  /**
   * Stop showing this board: it was renamed (to `to`) or deleted, here or in
   * another tab. The tab lets go of the old name for good, so nothing it does
   * can bring the old board back.
   */
  leaveBoard(to: string | null) {
    if (!this.left) {
      this.left = true
      this.live?.stop()
      void this.persistence?.destroy()
    }
    this.renamedTo = to
    history.replaceState(null, '', to ? boardUrl(to) : libraryUrl())
    this.chip?.setName(to ?? '')
  }

  /** The board changed under this tab: follow it if nobody is looking at the library here. */
  boardGone(to: string | null) {
    if (this.renamingFrom) return
    this.leaveBoard(to)
    if (!this.library?.isOpen) location.replace(to ? boardUrl(to) : libraryUrl())
  }

  /** Everything on the board you are in: the nested board you are inside, or the root board. */
  zoomToFit() {
    const inside = this.renderer.focusedBoard()
    if (inside) {
      this.camera.animateTo(this.diveView(this.board.get(inside)!), 420)
      return
    }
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

  /**
   * The size unit for a new item that is `w` wide at the board's own scale:
   * unitFor the zoom, and on a phone halved until the item fits the screen,
   * which would otherwise get a document wider than itself.
   */
  unitToFit(w: number, h = 0) {
    const { w: vw, h: vh } = this.camera.viewport.peek()
    const z = this.camera.z
    let u = unitFor(z)
    if (vw >= 640) return u
    while (u > 1 / 64 && (w * u * z > vw * 0.92 || h * u * z > vh * 0.8)) u /= 2
    return u
  }

  /** The name of the board this tab shows. */
  get boardName() {
    return this.opts.boardName
  }

  /** Where all your boards are, when there is more than this one. */
  get boards() {
    return this.opts.library
  }

  viewportCenter() {
    const { w, h } = this.camera.viewport.peek()
    return this.camera.screenToWorld({ x: w / 2, y: h / 2 })
  }

  addEmbed(url: string) {
    const info = resolveEmbed(url)
    if (!info) return null
    const c = this.viewportCenter()
    const u = this.unitToFit(info.w, info.h + 28)
    this.board.stopCapturing()
    const id = this.board.create({ type: 'embed', x: c.x - (info.w / 2) * u, y: c.y - (info.h / 2) * u, w: info.w * u, h: (info.h + 28) * u, s: u, url, title: info.title })
    this.board.stopCapturing()
    this.state.tool.value = 'select'
    this.state.select([id])
    return id
  }

  /** A document's text as markdown, the same text an agent reads. */
  readDocMarkdown(id: string) {
    return docMarkdown(this.board.docContent(id))
  }

  /** Replace a document's text with markdown (one undo step). */
  async setDocMarkdown(id: string, md: string) {
    const f = this.board.docContent(id)
    if (f) (await import('./agent/docText')).setDocMarkdown(f, md)
  }

  addDoc() {
    const c = this.viewportCenter()
    this.board.stopCapturing()
    // A phone's page is narrower: a document begun there is as wide as the phone reads it, at full size.
    const vw = this.camera.viewport.peek().w
    const dw = vw < 640 ? Math.max(280, Math.round((vw - 20) / PAGE_TEXT_SCALE)) : 440
    const u = this.unitToFit(dw, 320)
    const id = this.board.create({ type: 'doc', x: c.x - (dw / 2) * u, y: c.y - 160 * u, w: dw * u, h: 320 * u, s: u })
    this.board.stopCapturing()
    this.state.tool.value = 'select'
    // On a phone a document sized for the board is wider than the screen: open it as a page to write in.
    if (this.camera.viewport.peek().w < 640) {
      this.diveInto(id)
      return id
    }
    this.state.select([id])
    this.state.editing.value = id
    return id
  }

  /** A new item of an extension's type, in the middle of the view (or at a point). */
  addCustom(type: string, data: Record<string, unknown> = {}, at?: { x: number; y: number }) {
    if (!isCustomType(type)) throw new Error(`"${type}" is one of Riff's own item types, not an extension's.`)
    const spec = itemTypeNamed(type)
    const size = spec?.size ?? { w: 240, h: 180 }
    const u = this.unitToFit(size.w, size.h)
    const c = at ?? this.viewportCenter()
    this.board.stopCapturing()
    const id = this.board.create({ type: 'custom', custom: type, x: c.x - (size.w / 2) * u, y: c.y - (size.h / 2) * u, w: size.w * u, h: size.h * u, s: u, data: { ...structuredClone(spec?.data ?? {}), ...data } })
    this.board.stopCapturing()
    this.state.tool.value = 'select'
    this.state.select([id])
    return id
  }

  /** A new, empty board inside this one, sized to fill most of the screen. */
  addBoard() {
    const c = this.viewportCenter()
    const u = this.unitToFit(960, 600)
    this.board.stopCapturing()
    const id = this.board.create({ type: 'board', x: c.x - 480 * u, y: c.y - 300 * u, w: 960 * u, h: 600 * u, s: u, text: 'New board', color: '#0b7cff' })
    this.board.stopCapturing()
    this.state.tool.value = 'select'
    this.state.select([id])
    return id
  }

  /** Camera positions to return to, one per level dived. */
  private diveStack: { id: string; cam: CameraState }[] = []

  /**
   * Glide into an item until it fills the screen. While inside, new ink,
   * shapes and notes belong to it. Documents and embeds take input directly.
   */
  diveInto(id: string) {
    const it = this.board.get(id)
    if (!it || !canDive(it)) return
    const cur = this.state.focus.peek()
    if (cur !== id) this.diveStack.push({ id, cam: { ...this.camera.state.peek() } })
    this.camera.animateTo(this.diveView(it), 420)
    this.state.focus.value = id
    this.state.select([])
    if (it.type === 'doc') this.openPage(it)
    if (it.type !== 'board' && this.state.tool.peek() === 'select') this.state.editing.value = id
  }

  /** Camera for being inside an item: room around documents for notes in the margin; boards fill the screen with everything on them. */
  diveView(it: Item) {
    if (it.type === 'doc') return this.pageView(it)
    const { w, h } = this.camera.viewport.peek()
    const pad = it.type === 'board' ? Math.max(56, Math.min(w, h) * 0.06) : Math.max(56, Math.min(w, h) * 0.1)
    return this.camera.fitState(this.renderer.viewBox(it), pad, MAX_ZOOM)
  }

  /**
   * Camera for a document opened as a page: its text at reading size (never
   * larger than 110%), centred, its top just under the breadcrumb. Nothing
   * reflows: it is the same document you see on the board, only closer.
   */
  pageView(it: Item): CameraState {
    const { w: vw } = this.camera.viewport.peek()
    const s = it.s ?? 1
    const narrow = vw < 640
    const side = narrow ? 10 : 48
    const k = Math.min(PAGE_TEXT_SCALE, (vw - side * 2) / (it.w / s))
    const z = k / s
    const top = narrow ? 58 : 68
    return { x: (vw - it.w * z) / 2 / z - it.x, y: top / z - it.y, z }
  }

  /** Show a document as a page: the board steps back and the page reaches the bottom of the window. */
  private openPage(it: Item) {
    const cam = this.pageView(it)
    const { h: vh } = this.camera.viewport.peek()
    const k = cam.z * (it.s ?? 1)
    this.state.pageHeight.value = Math.ceil((vh - (it.y + cam.y) * cam.z) / k)
    this.state.page.value = it.id
  }

  /**
   * The page follows the camera: zoom out from it and the board comes back
   * around the document; zoom back in and it is a page again.
   */
  private watchPage() {
    effect(() => {
      const f = this.state.focus.value
      const { z } = this.camera.state.value
      const it = f ? this.board.get(f) : undefined
      const page = this.state.page.peek()
      if (!it || it.type !== 'doc') {
        if (page) this.state.page.value = null
        return
      }
      if (this.camera.isAnimating) return
      const pz = this.pageView(it).z
      if (page === f && z < pz * 0.85) this.state.page.value = null
      else if (page !== f && z >= pz * 0.88) this.openPage(it)
    })
    // The window changed size: stay a page.
    effect(() => {
      void this.camera.viewport.value
      const p = this.state.page.peek()
      const it = p ? this.board.get(p) : undefined
      if (!it || this.camera.isAnimating) return
      this.camera.set(this.pageView(it))
      this.openPage(it)
    })
  }

  /** Back to writing in the open page (from a markup tool). */
  writeOnPage() {
    const p = this.state.page.peek()
    if (!p) return
    this.state.tool.value = 'select'
    this.state.editing.value = p
  }

  /**
   * Camera for full screen: edge to edge. Notes and documents stop growing
   * once their text is comfortably large; the space around them takes their
   * colour, so their edges disappear either way.
   */
  private fullscreenView(it: Item) {
    if (it.type === 'doc') return this.pageView(it)
    const cap = itemTypeOf(it)?.maxZoom?.(it) ?? MAX_ZOOM
    return this.camera.fitState(this.renderer.viewBox(it), 0, cap)
  }

  /**
   * Be inside an item (or on the root board, for null) without moving the
   * camera: search, links and bookmarks fly the camera there themselves.
   * Esc then backs out to the board around it.
   */
  setFocus(id: string | null) {
    this.exitFullscreen(false)
    this.state.editing.value = null
    this.diveStack = []
    this.state.focus.value = id
  }

  /** True when full screen dived in by itself, so leaving it backs out too. */
  private fsDived = false

  /** The item full screen or the expand button acts on: one selected item, or the one you are in. */
  expandTarget(): string | null {
    const sel = [...this.state.selection.peek()]
    if (sel.length === 1) {
      const it = this.board.get(sel[0])
      if (it && canDive(it)) return it.id
    }
    return sel.length ? null : this.state.focus.peek()
  }

  /** Make an item take the whole window, with nothing of the board around it. */
  enterFullscreen(id = this.expandTarget()) {
    const it = id ? this.board.get(id) : undefined
    if (!it || !canDive(it)) return
    this.fsDived = this.state.focus.peek() !== it.id
    if (this.fsDived) this.diveInto(it.id)
    this.state.select([])
    this.state.fullscreen.value = true
    this.camera.animateTo(this.fullscreenView(it), 420)
    document.documentElement.requestFullscreen?.().catch(() => {})
  }

  /** Back to the board: where you were before, or the normal view of the item you were in. */
  exitFullscreen(restore = true) {
    if (!this.state.fullscreen.peek()) return
    this.state.fullscreen.value = false
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
    if (!restore) return
    const f = this.state.focus.peek()
    const it = f ? this.board.get(f) : undefined
    if (this.fsDived) this.exitFocus()
    else if (it) this.camera.animateTo(this.diveView(it), 420)
  }

  toggleFullscreen() {
    if (this.state.fullscreen.peek()) this.exitFullscreen()
    else this.enterFullscreen()
  }

  private watchFullscreen() {
    // Leaving the item any other way (zooming out of a document, the breadcrumb) ends full screen.
    let fsId: string | null = null
    effect(() => {
      const on = this.state.fullscreen.value
      const f = this.state.focus.value
      if (on && fsId && f !== fsId) this.exitFullscreen(false)
      fsId = this.state.fullscreen.peek() ? f : null
    })
    // The window changed size (or the browser went full screen): stay edge to edge.
    effect(() => {
      void this.camera.viewport.value
      const f = this.state.focus.peek()
      const it = f ? this.board.get(f) : undefined
      if (this.state.fullscreen.peek() && it) this.camera.set(this.fullscreenView(it))
    })
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement) this.exitFullscreen()
    })
  }

  /** Back out one level: to the board around this item, where you were before diving. */
  exitFocus(animate = true) {
    const id = this.state.focus.peek()
    if (!id) return
    this.state.editing.value = null
    const top = this.diveStack.length && this.diveStack[this.diveStack.length - 1].id === id ? this.diveStack.pop() : undefined
    const parent = this.board.ancestors(id).find((a) => canDive(a))
    this.state.focus.value = parent?.id ?? null
    this.state.select([id])
    if (!animate) return
    if (top) this.camera.animateTo(top.cam, 420)
    else {
      const b = parent ? this.renderer.viewBox(parent) : this.renderer.contentBounds()
      if (b) this.camera.animateTo(this.camera.fitState(b, 60, MAX_ZOOM), 420)
    }
  }

  /** Jump out to a level in the breadcrumb (null is the root board). */
  exitTo(id: string | null) {
    while (this.state.focus.peek() && this.state.focus.peek() !== id) this.exitFocus(false)
    if (id) {
      const it = this.board.get(id)
      if (it) this.camera.animateTo(this.camera.fitState(this.renderer.viewBox(it), 40, MAX_ZOOM), 420)
    } else this.zoomToFit()
  }

  /**
   * Zooming by hand: once a document, embed or board under the middle of the
   * screen fills most of it, snap into it. Zoom back out of a document, embed
   * or note and you are on the board it sits on. A nested board is infinite,
   * so zooming never leaves one: Esc or the breadcrumb does.
   */
  private watchZoomForDive() {
    let lastZ = this.camera.z
    let timer = 0
    let zoomedIn = false
    effect(() => {
      const { z } = this.camera.state.value
      if (z === lastZ) return
      zoomedIn = z > lastZ
      lastZ = z
      if (this.camera.isAnimating) return
      const { w, h } = this.camera.viewport.peek()
      const fillOf = (b: { w: number; h: number }) => Math.max((b.w * z) / w, (b.h * z) / h)
      const fill = (it: Item) => fillOf(it)
      // Leaving: the item you are in has shrunk well below the screen.
      const f = this.state.focus.peek()
      const fi = f ? this.board.get(f) : undefined
      // A page sits at reading size, often narrower than the window, so it leaves by zoom instead.
      const away = fi && fi.type !== 'board' && (fi.type === 'doc' ? z < this.pageView(fi).z * 0.6 : fill(fi) < 0.5)
      if (fi && away) {
        this.diveStack = this.diveStack.filter((d) => d.id !== f)
        this.state.editing.value = null
        this.state.focus.value = this.board.ancestors(f!).find((a) => canDive(a))?.id ?? null
      }
      clearTimeout(timer)
      if (!zoomedIn) return
      timer = window.setTimeout(() => {
        if (this.camera.isAnimating) return
        const c = this.viewportCenter()
        const z2 = this.camera.z
        const hits = this.renderer.index
          .query({ x: c.x - 0.5 / z2, y: c.y - 0.5 / z2, w: 1 / z2, h: 1 / z2 })
        let best: Item | undefined
        const f2 = this.state.focus.peek()
        const inside = new Set(f2 ? this.board.ancestors(f2).map((a) => a.id) : [])
        for (const id of hits) {
          const it = this.board.get(id)
          if (!it || !canDive(it) || it.id === this.state.focus.peek()) continue
          // Already inside it: the board around the open item is not somewhere to dive.
          if (inside.has(it.id)) continue
          // Nor is anything outside the board you are in: it isn't showing.
          if (this.renderer.outsidePage(it)) continue
          if (this.renderer.hidden(it.id) || !this.renderer.showsAt(it.id, c)) continue
          const b = itemBox(it)
          if (c.x < b.x || c.y < b.y || c.x > b.x + b.w || c.y > b.y + b.h) continue
          if (!best || it.z > best.z) best = it
        }
        // A document opens once it reaches its page size, even when that is narrower than the window.
        const ready = (it: Item) => fill(it) >= 0.6 || (it.type === 'doc' && z2 >= this.pageView(it).z * 0.88)
        if (best && ready(best)) this.diveInto(best.id)
      }, 220)
    })
  }

  /** "Board › Launch plan › Research": where you are, and a way back out. */
  private buildBreadcrumb() {
    const el = document.createElement('nav')
    el.className = 'riff-crumbs'
    el.dataset.testid = 'crumbs'
    el.hidden = true
    el.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.container.append(el)
    const tick = signal(0)
    this.board.onChange(() => tick.value++)
    let renaming = false
    effect(() => {
      const f = this.state.focus.value
      const fs = this.state.fullscreen.value
      void tick.value
      // Mid-rename, a change elsewhere (the agent, another tab) must not take the field away.
      if (renaming && f && this.board.has(f) && el.querySelector('input')) return
      renaming = false
      el.hidden = !f
      if (!f) return
      const it = this.board.get(f)
      if (!it) return
      const chain = [...this.board.ancestors(f).filter((a) => canDive(a)).reverse(), it]
      el.innerHTML = ''
      const crumb = (label: string, id: string | null) => {
        const b = document.createElement('button')
        b.textContent = label
        b.dataset.target = id ?? 'board'
        // Where you are now: its name is a title you click to rename.
        const key = id === f ? crumbNameKey(it) : null
        if (key) {
          b.className = 'riff-crumb-name'
          b.dataset.testid = 'crumb-name'
          b.title = `Rename ${it.type === 'board' ? 'board' : it.type === 'doc' ? 'document' : 'item'}`
        }
        b.addEventListener('click', () => {
          if (key) {
            renaming = true
            return this.renameCrumb(b, it.id, key, () => {
              renaming = false
              tick.value++
            })
          }
          this.exitFullscreen(false)
          id === f ? this.diveInto(f) : this.exitTo(id)
        })
        return b
      }
      el.append(crumb('Board', null))
      for (const a of chain) {
        const sep = document.createElement('i')
        sep.textContent = '›'
        el.append(sep, crumb(this.renderer.cardTitle(a), a.id))
      }
      const t = document.createElement('button')
      t.className = 'riff-fs-toggle'
      t.dataset.testid = 'fs-toggle'
      t.title = fs ? 'Exit full screen (Esc)' : 'Full screen (F)'
      t.setAttribute('aria-label', t.title)
      t.innerHTML = fs ? ICON_EXIT_FULLSCREEN : ICON_FULLSCREEN
      t.addEventListener('click', () => this.toggleFullscreen())
      el.append(t)
    })
  }

  /**
   * The current breadcrumb becomes a field holding the name, all of it
   * selected. Enter or clicking away keeps it, Esc puts the old one back. A
   * document left with no name goes back to being called by its first line.
   */
  private renameCrumb(btn: HTMLButtonElement, id: string, key: 'text' | 'title' | 'name', done: () => void) {
    const it = this.board.get(id)
    if (!it) return done()
    const current = ((it as unknown as Record<string, unknown>)[key] as string | undefined) ?? ''
    const input = document.createElement('input')
    input.className = 'riff-crumb-input'
    input.dataset.testid = 'crumb-name-input'
    input.value = current || (it.type === 'doc' ? '' : btn.textContent ?? '')
    input.placeholder = btn.textContent ?? ''
    input.spellcheck = false
    input.maxLength = 120
    input.setAttribute('aria-label', it.type === 'board' ? 'Board name' : it.type === 'doc' ? 'Document name' : 'Name')
    const fit = () => {
      const probe = document.createElement('span')
      probe.className = 'riff-crumb-probe'
      probe.textContent = input.value || input.placeholder || ' '
      input.parentElement?.append(probe)
      input.style.width = `${Math.ceil(probe.getBoundingClientRect().width) + 22}px`
      probe.remove()
    }
    let closed = false
    const close = (keep: boolean) => {
      if (closed) return
      closed = true
      const to = input.value.replace(/\s+/g, ' ').trim()
      const live = this.board.get(id)
      if (keep && live && to !== current && (to || it.type === 'doc')) {
        this.board.stopCapturing()
        this.board.update(id, { [key]: to } as Partial<Item>)
        this.board.stopCapturing()
      }
      if (input.isConnected) input.replaceWith(btn)
      done()
      ;(document.querySelector('.riff-viewport') as HTMLElement | null)?.focus({ preventScroll: true })
    }
    input.addEventListener('input', fit)
    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') {
        e.preventDefault()
        close(true)
      } else if (e.key === 'Escape') {
        e.preventDefault()
        close(false)
      }
    })
    input.addEventListener('blur', () => close(true))
    btn.replaceWith(input)
    fit()
    input.focus({ preventScroll: true })
    input.select()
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
    this.board.delete(this.board.withDescendants(sel))
    this.board.stopCapturing()
    this.state.select([])
    if (this.state.focus.peek() && !this.board.has(this.state.focus.peek()!)) this.state.focus.value = null
  }

  /** Whether things can be put on several boards: only where Riff keeps the boards, not in a plain browser copy. */
  get canShare() {
    return !!this.live && !!this.boards?.hosted
  }

  /** Save the whole board, document text included, as one binary file. */
  async saveToFile() {
    const blob = new Blob([this.board.encodeAlone() as BlobPart], { type: 'application/octet-stream' })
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

  /** Set a style on the tool defaults and on everything selected that has it. */
  setColor(color: string) {
    // Typing: the colour goes on the selected words (or what you type next).
    const rich = this.typingRich()
    if (rich) {
      // The item's own colour is "no colour of its own".
      const own = this.board.get([...this.state.selection.peek()][0] ?? '')
      rich.setAttr('color', own && 'color' in own && own.type !== 'note' && own.color === color ? undefined : color)
      return
    }
    this.state.color.value = color
    // A whole item's new colour replaces colours given to some of its words.
    this.applyToSelection((it) => {
      if (!('color' in it) || it.type === 'note') return null
      const runs = 'runs' in it && it.runs ? storedRuns(clearAttr(runsOf(it as never), 'color')) : undefined
      return runs !== undefined ? ({ color, runs } as Partial<Item>) : { color }
    })
  }

  /** The rich text being typed in, when it takes formatting. */
  typingRich() {
    const rich = activeRich.peek()
    return rich?.isEditing && rich.canFormat ? rich : null
  }

  /** Make the selected words (or the selected items' text) a size bigger or smaller. */
  stepTextSize(dir: 1 | -1) {
    const rich = this.typingRich()
    const order: TextSize[] = ['S', 'M', 'L', 'XL']
    if (rich) {
      const cur = rich.attr('size')
      const i = order.indexOf(cur === null ? 'M' : (cur ?? 'M'))
      const next = order[Math.max(0, Math.min(order.length - 1, i + dir))]
      rich.setAttr('size', next === 'M' ? undefined : next)
      return true
    }
    const it = this.formattable().find((i) => i.type !== 'note' && 'fontSize' in i)
    if (!it) return false
    const table = it.type === 'shape' ? LABEL_SIZES : it.type === 'arrow' ? ARROW_LABEL_SIZES : TEXT_SIZES
    const cur = order.reduce((b, k) => (Math.abs(table[k] - (it as { fontSize: number }).fontSize) < Math.abs(table[b] - (it as { fontSize: number }).fontSize) ? k : b), 'M' as TextSize)
    this.setTextSize(order[Math.max(0, Math.min(order.length - 1, order.indexOf(cur) + dir))])
    return true
  }

  setFill(fill: 'none' | 'tint' | 'solid') {
    this.state.fill.value = fill
    this.applyToSelection((it) => (it.type === 'shape' ? { fill } : null))
  }

  setShapeKind(kind: ShapeKind) {
    this.state.shapeKind.value = kind
    this.applyToSelection((it) => (it.type === 'shape' ? { kind } : null))
  }

  setStrokeSize(size: number) {
    this.state.strokeSize.value = size
    this.applyToSelection((it) => {
      if (it.type === 'shape' || it.type === 'arrow') return { size }
      if (it.type === 'ink') return { size: size * (it.highlight ? 7 : 2.4) }
      return null
    })
  }

  setDash(dash: Dash) {
    this.state.dash.value = dash
    this.applyToSelection((it) => (it.type === 'shape' || it.type === 'arrow' ? { dash } : null))
  }

  setTextSize(size: TextSize) {
    // Typing: the size goes on the selected words, relative to the item's own.
    const rich = this.typingRich()
    if (rich) {
      rich.setAttr('size', size === 'M' ? undefined : size)
      return
    }
    this.state.textSize.value = size
    this.applyToSelection((it) => {
      if (it.type === 'shape') return { fontSize: LABEL_SIZES[size] }
      if (it.type === 'arrow') return { fontSize: ARROW_LABEL_SIZES[size] }
      if (it.type === 'text') return { fontSize: TEXT_SIZES[size] }
      return null
    })
  }

  setAlign(align: Align) {
    this.state.align.value = align
    this.applyToSelection((it) => (it.type === 'shape' || it.type === 'text' ? { align } : null))
  }

  /** Items whose text can be formatted, from the selection. */
  private formattable(): (Item & { text: string })[] {
    return this.selectedItems().filter((i): i is Item & { text: string } => (i.type === 'shape' || i.type === 'arrow' || i.type === 'text' || i.type === 'note') && !i.locked && !!i.text)
  }

  /**
   * Bold, italic, underline, strikethrough, code or highlight. While typing it
   * formats the selected words (or what you type next); otherwise it formats
   * all the text of the selected items, off when all of it already has it.
   */
  toggleTextMark(mark: Mark): boolean {
    const rich = activeRich.peek()
    if (rich?.isEditing && rich.canFormat) {
      rich.toggle(mark)
      return true
    }
    const items = this.formattable()
    if (!items.length) return false
    const on = !this.textMarkOn(mark)
    this.applyToSelection((it) => {
      if (!items.includes(it as never)) return null
      const runs = runsOf(it as never)
      return { runs: storedRuns(setMark(runs, mark, on, 0, (it as { text: string }).text.length)) } as Partial<Item>
    })
    return true
  }

  /** Does all the selected text (or the text being typed in) have this mark? */
  textMarkOn(mark: Mark): boolean {
    const rich = activeRich.peek()
    if (rich?.isEditing) return rich.isOn(mark)
    const items = this.formattable()
    return items.length > 0 && items.every((it) => markOn(runsOf(it), mark, 0, it.text.length))
  }

  setRoute(route: ArrowRoute) {
    this.state.route.value = route
    this.applyToSelection((it) => (it.type === 'arrow' ? { route, bend: route === 'curve' ? defaultBend(it.a, it.b) : 0 } : null))
  }

  setHead(end: 'start' | 'end', head: ArrowHead) {
    ;(end === 'start' ? this.state.startHead : this.state.endHead).value = head
    this.applyToSelection((it) => (it.type === 'arrow' ? (end === 'start' ? { startHead: head } : { endHead: head }) : null))
  }

  selectedItems(): Item[] {
    return [...this.state.selection.peek()].map((id) => this.board.get(id)).filter((i): i is Item => !!i)
  }

  commit(patches: Map<string, Partial<Item>>) {
    if (!patches.size) return
    this.board.stopCapturing()
    this.board.updateMany(patches)
    this.board.stopCapturing()
  }

  alignSelection(kind: AlignKind) {
    this.commit(alignPatches(this.selectedItems(), kind))
  }

  distributeSelection(axis: 'x' | 'y') {
    this.commit(distributePatches(this.selectedItems(), axis))
  }

  /** Group the selection: clicking any member then selects them all. */
  group() {
    const items = this.selectedItems()
    if (items.length < 2) return
    const gid = 'g' + Math.random().toString(36).slice(2, 10)
    this.commit(new Map(items.map((i) => [i.id, { groupId: gid }])))
  }

  ungroup() {
    this.commit(new Map(this.selectedItems().filter((i) => i.groupId).map((i) => [i.id, { groupId: null }])))
  }

  /** Lock the selection, or unlock it if everything in it is already locked. */
  toggleLock() {
    const items = this.selectedItems()
    if (!items.length) return
    const lock = !items.every((i) => i.locked)
    this.commit(new Map(items.map((i) => [i.id, { locked: lock }])))
    if (lock) this.state.select([])
  }

  unlockAll() {
    const locked = this.board.all().filter((i) => i.locked)
    this.commit(new Map(locked.map((i) => [i.id, { locked: false }])))
    this.state.select(locked.map((i) => i.id))
  }

  bringToFront() {
    this.board.stopCapturing()
    this.board.bringToFront(this.board.withDescendants(this.state.selection.peek()))
    this.board.stopCapturing()
  }

  sendToBack() {
    this.board.stopCapturing()
    // Send the selection back but keep what belongs to it just above it.
    const ids = this.board.withDescendants(this.state.selection.peek())
    this.board.sendToBack(ids)
    this.board.stopCapturing()
  }

  zoomToSelection() {
    const b = boxUnion(this.selectedItems().map(itemBox))
    if (b) this.camera.animateTo(this.camera.fitState(b, 80, 2))
    else this.zoomToFit()
  }

  toggleGrid() {
    this.state.grid.value = !this.state.grid.peek()
  }

  /** The selection, or the whole board when nothing is selected, as an SVG document. */
  exportSvg(scope: 'auto' | 'all' = 'auto') {
    const sel = scope === 'all' ? [] : this.selectedItems()
    // Picked items come out whole, even when the board they are in shows only part of them from outside.
    const picked = new Set(sel.map((i) => i.id))
    const inside = new Set(sel.flatMap((i) => this.board.ancestors(i.id).map((a) => a.id)).filter((id) => !picked.has(id)))
    return exportSvg(this.board, sel.length ? sel : undefined, { inside })
  }

  async exportImage(format: 'svg' | 'png', scope: 'auto' | 'all' = 'auto') {
    const { svg, width, height } = this.exportSvg(scope)
    const blob = format === 'svg' ? new Blob([svg], { type: 'image/svg+xml' }) : await svgToPng(svg, width, height, 2)
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${this.opts.boardName}.${format}`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    return blob
  }

  async copyAsPng() {
    const { svg, width, height } = this.exportSvg()
    const blob = await svgToPng(svg, width, height, 2)
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])
      return true
    } catch {
      return false
    }
  }

  /** Right-click: select what's under the pointer (unless it's already selected), then show the menu. */
  openContextMenu(clientX: number, clientY: number) {
    const r = this.renderer.root.getBoundingClientRect()
    const world = this.camera.screenToWorld({ x: clientX - r.left, y: clientY - r.top })
    const hit = this.renderer.hitTest(world, 6, { includeLocked: true })
    this.state.tool.value = 'select'
    if (hit && !this.state.selection.peek().has(hit.id)) {
      const ids = hit.groupId ? this.board.all().filter((i) => i.groupId === hit.groupId).map((i) => i.id) : [hit.id]
      this.state.select(ids)
    } else if (!hit) this.state.select([])
    this.menu.open(clientX, clientY)
  }

  private applyToSelection(fn: (it: Item) => Partial<Item> | null) {
    const patches = new Map<string, Partial<Item>>()
    for (const id of this.state.selection.peek()) {
      const it = this.board.get(id)
      const p = it && fn(it)
      if (p) patches.set(id, p)
    }
    if (!patches.size) return
    this.board.stopCapturing()
    this.board.updateMany(patches)
    this.board.stopCapturing()
  }

  /** Snapshot the selection (arrows keep bindings only to shapes that come along). */
  private snapshotSelection(): Item[] {
    return this.board.withDescendants(this.state.selection.peek())
      .map((id) => this.board.get(id))
      .filter((it): it is Item => !!it)
      .sort((a, b) => a.z - b.z)
  }

  /** Add copies of items, offset, with new ids, re-linking arrows between copied shapes. */
  pasteItems(src: Item[], offset = { x: 24, y: 24 }) {
    if (!src.length) return
    // New ids up front, so items keep belonging to their copied parents.
    const ids = new Map<string, string>(src.map((i) => [i.id, Math.random().toString(36).slice(2, 12)]))
    const top: string[] = []
    this.board.stopCapturing()
    this.board.transact(() => {
      const parentOf = (it: Item) => (it.parentId && ids.get(it.parentId)) || undefined
      for (const it of src.filter((i) => i.type !== 'arrow')) {
        const { id, z, parentId, ...rest } = it as any
        const nid = ids.get(id)!
        const p = parentOf(it)
        this.board.create({ ...rest, id: nid, ...(p ? { parentId: p } : {}), x: it.x + offset.x, y: it.y + offset.y } as NewItem)
        if (!p) top.push(nid)
      }
      for (const it of src.filter((i) => i.type === 'arrow')) {
        if (it.type !== 'arrow') continue
        const { id, z, parentId, ...rest } = it as any
        const sb = it.startBind && ids.get(it.startBind)
        const eb = it.endBind && ids.get(it.endBind)
        const p = parentOf(it)
        this.board.create({
          ...rest,
          id: ids.get(id),
          ...(p ? { parentId: p } : {}),
          start: sb ? { x: it.start.x + offset.x, y: it.start.y + offset.y } : { x: it.a.x + offset.x, y: it.a.y + offset.y },
          end: eb ? { x: it.end.x + offset.x, y: it.end.y + offset.y } : { x: it.b.x + offset.x, y: it.b.y + offset.y },
          startBind: sb || null,
          endBind: eb || null,
          startAt: sb ? it.startAt : null,
          endAt: eb ? it.endAt : null,
        } as NewItem)
        if (!p) top.push(ids.get(id)!)
      }
    })
    this.board.stopCapturing()
    this.state.select(top)
  }

  duplicate() {
    this.pasteItems(this.snapshotSelection())
  }

  /** What Copy last put on the clipboard, for Paste from the menu where the page can't read the clipboard (phones, plain http). */
  private lastCopy = ''

  copy() {
    const items = this.snapshotSelection().filter((i) => i.type !== 'doc')
    if (!items.length) return
    this.lastCopy = this.ingest.clipboardText(items)
    void writeClipboardText(this.lastCopy)
  }

  canPaste() {
    return !!this.lastCopy || !!navigator.clipboard?.readText
  }

  /** Paste without a keyboard: the system clipboard when the browser lets us read it, else what was copied here. */
  async pasteFromMenu() {
    let text = ''
    try {
      text = (await navigator.clipboard?.readText?.()) ?? ''
    } catch {
      // Not allowed (insecure page, or the person said no).
    }
    await this.ingest.pasteText(text || this.lastCopy)
  }

  private bindKeys() {
    const isTyping = () => {
      const a = document.activeElement as HTMLElement | null
      return !!a && (a.isContentEditable || a.tagName === 'INPUT' || a.tagName === 'TEXTAREA')
    }
    const toolKeys: Record<string, ToolId> = { v: 'select', d: 'draw', p: 'draw', e: 'eraser', h: 'hand', a: 'arrow', l: 'line', t: 'text', n: 'note', c: 'comment' }
    const shapeKeys: Record<string, ShapeKind> = { r: 'rect', o: 'ellipse', g: 'diamond' }
    window.addEventListener('keydown', (e) => {
      // A document's own menu (the / menu) used this key.
      if (docKeysUsed.has(e)) return
      if (e.key === 'Escape') {
        if (this.comments?.isOpen) {
          this.comments.close()
          return
        }
        if (this.menu.isOpen || this.sheet.isOpen) {
          this.menu.close()
          this.sheet.close()
          return
        }
        if (this.state.fullscreen.peek()) {
          this.state.editing.value = null
          this.exitFullscreen()
        } else if (this.state.page.peek() && this.state.tool.peek() !== 'select') {
          // Done marking up: back to writing, caret and all.
          this.writeOnPage()
          return
        } else if (this.state.page.peek()) {
          // An open page closes in one step, like closing a document.
          this.state.editing.value = null
          this.exitFocus()
        } else if (this.state.editing.peek()) this.state.editing.value = null
        else if (this.state.tool.peek() !== 'select') this.state.tool.value = 'select'
        else if (this.state.selection.peek().size) this.state.select([])
        else if (this.state.focus.peek()) this.exitFocus()
        ;(document.activeElement as HTMLElement | null)?.blur?.()
        this.renderer.root.focus({ preventScroll: true })
        return
      }
      if (isTyping()) return
      // Your own keys (~/.riff) come before Riff's.
      if (this.mold?.handleKey(e)) return
      // Cmd+B and friends format the selected items' text.
      const fmt = shortcutMark(e)
      if (fmt && this.toggleTextMark(fmt)) {
        e.preventDefault()
        return
      }
      const step = sizeStep(e)
      if (step && this.stepTextSize(step)) {
        e.preventDefault()
        return
      }
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      const code = e.code
      // By position on the top row (French keyboards need Shift to type a digit), or whatever types a digit on a number pad.
      const digit = !mod && !e.altKey && !e.shiftKey ? (/^Digit(\d)$/.exec(code)?.[1] ?? (/^\d$/.test(e.key) ? e.key : undefined)) : undefined
      const nudge: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
      const altAlign: Record<string, AlignKind> = { KeyA: 'left', KeyD: 'right', KeyW: 'top', KeyS: 'bottom', KeyH: 'hcenter', KeyV: 'vcenter' }
      if (this.menu.isOpen) this.menu.close()
      if (e.key === '?' || (e.shiftKey && code === 'Slash')) {
        e.preventDefault()
        this.sheet.toggle()
      } else if (nudge[e.key] && !mod && this.state.selection.peek().size) {
        e.preventDefault()
        const [nx, ny] = nudge[e.key]
        const step = e.shiftKey ? 10 : 1
        const items = this.selectedItems().filter((i) => !i.locked)
        this.commit(movePatches(items, nx * step, ny * step))
      } else if (e.altKey && !mod && e.shiftKey && (code === 'KeyH' || code === 'KeyV')) {
        e.preventDefault()
        this.distributeSelection(code === 'KeyH' ? 'x' : 'y')
      } else if (e.altKey && !mod && altAlign[code]) {
        e.preventDefault()
        this.alignSelection(altAlign[code])
      } else if (mod && code === 'KeyG') {
        e.preventDefault()
        e.shiftKey ? this.ungroup() : this.group()
      } else if (mod && e.shiftKey && code === 'KeyL') {
        e.preventDefault()
        this.toggleLock()
      } else if (mod && code === 'Quote') {
        e.preventDefault()
        this.toggleGrid()
      } else if (mod && e.shiftKey && code === 'KeyE') {
        e.preventDefault()
        void this.exportImage('png')
      } else if (mod && e.shiftKey && code === 'KeyC') {
        e.preventDefault()
        void this.copyAsPng()
      } else if (e.shiftKey && !mod && code === 'Digit2') {
        this.zoomToSelection()
      } else if (e.shiftKey && !mod && code === 'KeyD') {
        this.state.tool.value = 'highlight'
      } else if (mod && k === 'z') {
        e.preventDefault()
        e.shiftKey ? this.redo() : this.undo()
      } else if (mod && k === 'y') {
        e.preventDefault()
        this.redo()
      } else if (mod && k === 'a') {
        e.preventDefault()
        // Inside a nested board, everything means everything on it.
        const inside = this.renderer.focusedBoard()
        this.state.select(inside ? this.board.ids().filter((i) => this.board.ancestors(i).some((a) => a.id === inside)) : this.board.ids())
      } else if (mod && (k === '=' || k === '+')) {
        e.preventDefault()
        this.zoomStep(1)
      } else if (mod && k === '-') {
        e.preventDefault()
        this.zoomStep(-1)
      } else if (mod && k === '0') {
        e.preventDefault()
        this.resetZoom()
      } else if (mod && k === 'o' && this.library) {
        e.preventDefault()
        void this.library.open()
      } else if (mod && k === 's') {
        e.preventDefault()
        void this.saveToFile()
      } else if (e.shiftKey && e.code === 'Digit1') {
        this.zoomToFit()
      } else if (k === 'delete' || k === 'backspace') {
        this.deleteSelection()
      } else if (k === ']') {
        this.bringToFront()
      } else if (k === '[') {
        this.sendToBack()
      } else if (k === '`') {
        this.overlay.toggle()
      } else if (e.code === 'Space' && !e.repeat) {
        this.input.spaceHeld = true
        this.renderer.root.classList.add('space')
      } else if (mod && k === 'd') {
        e.preventDefault()
        this.duplicate()
      } else if (mod && k === 'c') {
        this.copy()
      } else if (mod && k === 'x') {
        this.copy()
        this.deleteSelection()
      } else if (k === 'x' && !mod && !e.altKey && !e.shiftKey) {
        void this.travel.open()
      } else if (k === 'f' && !mod && !e.altKey && !e.shiftKey) {
        this.toggleFullscreen()
      } else if (k === 'enter' && this.state.selection.peek().size === 1) {
        // Enter does what double-click does: open a note, document, embed or
        // board, or edit the selected shape's label.
        const id = [...this.state.selection.peek()][0]
        const it = this.board.get(id)
        if (it && canDive(it) && !it.locked) {
          e.preventDefault()
          this.diveInto(id)
        } else if (it && it.type !== 'ink') {
          e.preventDefault()
          this.state.editing.value = id
        }
      } else if (digit) {
        this.state.tool.value = NUMBERED_TOOLS[(Number(digit) + 9) % 10]
      } else if (!mod && !e.altKey && shapeKeys[k]) {
        this.state.shapeKind.value = shapeKeys[k]
        this.state.tool.value = 'shape'
      } else if (!mod && !e.altKey && e.shiftKey && k === 'c' && this.state.selection.peek().size) {
        e.preventDefault()
        this.comments.commentOnSelection()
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
}

export { perf }

