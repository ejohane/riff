import type { App } from '../app'
import { itemBox, type Item } from '../core/board'
import type { Box, Vec } from '../core/geom'
import { TOOL_IDS, type TextSize, type ToolId } from '../core/state'
import type { AlignKind } from '../core/arrange'
import type { ShapeKind } from '../core/arrows'
import { itemTitle } from '../nav/search'
import { viaParam } from '../sync/via'
import { menuSections } from '../ui/menu'
import { APP_COMMANDS } from './commandList'
import type { Buddy } from './buddy'

/**
 * Runs the agent's `use_app` commands in this tab: the same calls the
 * toolbar, menus and shortcuts make, so the agent can do anything the person
 * can. Each one happens under the companion cursor.
 */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform)

export class CommandError extends Error {}

const need = <T>(v: T | undefined | null, what: string): T => {
  if (v === undefined || v === null || (v as unknown) === '') throw new CommandError(`Missing ${what}.`)
  return v
}

/** Short words for what it's doing, shown next to the cursor. */
const CAPTIONS: Record<string, string> = {
  run_command: 'Running your command',
  zoom_to_fit: 'Zooming out to everything',
  zoom_to_selection: 'Zooming to the selection',
  zoom_in: 'Zooming in',
  zoom_out: 'Zooming out',
  reset_zoom: 'Back to 100%',
  back: 'Going back',
  exit: 'Stepping out',
  exit_fullscreen: 'Leaving full screen',
  select_all: 'Selecting everything',
  delete_selection: 'Deleting',
  duplicate: 'Duplicating',
  make_separate: 'Making it separate',
  group: 'Grouping',
  ungroup: 'Ungrouping',
  lock: 'Locking',
  unlock_all: 'Unlocking everything',
  bring_to_front: 'To the front',
  send_to_back: 'To the back',
  undo: 'Undo',
  redo: 'Redo',
  add_doc: 'New document',
  add_board: 'New board',
  toggle_grid: 'Grid',
  toggle_map: 'Map',
  close_search: 'Closing search',
  comment: 'Commenting',
  open_library: 'Opening the library',
  close_library: 'Closing the library',
  save_file: 'Saving a copy',
  shortcuts: 'Shortcuts',
}

export class Commands {
  constructor(
    private app: App,
    private buddy: Buddy,
  ) {}

  private sel(): string[] {
    return [...this.app.state.selection.peek()]
  }

  /** The point on screen where something about these items happens. */
  private at(ids: string[]): Vec | null {
    const b = this.buddy.itemsBox(ids)
    return b ? this.buddy.pointFor(b) : null
  }

  /** Somewhere fitting for commands with no place of their own: the middle of the view, a little up. */
  private middle(): Vec {
    return { x: window.innerWidth / 2, y: window.innerHeight * 0.42 }
  }

  /** The toolbar button for a tool, so it reaches for it as you would. */
  private toolButton(tool: string): Vec | null {
    const b = document.querySelector<HTMLElement>(`.riff-toolbar [data-tool="${tool}"]`)
    if (!b) return null
    const r = b.getBoundingClientRect()
    return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null
  }

  async run(name: string, args: Record<string, any> = {}): Promise<Record<string, unknown>> {
    const { app } = this
    if (!(name in APP_COMMANDS)) throw new CommandError(`No command "${name}". Commands: ${Object.keys(APP_COMMANDS).join(', ')}.`)
    const b = this.buddy
    const simple = (fn: () => unknown, where: Vec | null = this.at(this.sel()) ?? this.middle()) => b.act(where, CAPTIONS[name] ?? name, fn)
    switch (name) {
      case 'run_command': {
        const id = String(args.id ?? '')
        const known = app.mold.commands().some((c) => c.id === id)
        const builtIn = menuSections(app).flat().find((e) => e.id === id)
        if (builtIn?.show && !builtIn.show()) throw new CommandError(`"${builtIn.label}" isn't available right now, the same as in the person's menu: it depends on what is selected and where they are. list_commands says which are.`)
        // An extension's command with a toolbar button: the cursor goes to the button.
        const btn = document.querySelector(`[data-testid="your-${CSS.escape(id)}"]`)?.getBoundingClientRect()
        let ok = false
        await simple(() => (ok = app.mold.runCommand(id)), btn?.width ? { x: btn.left + btn.width / 2, y: btn.top + btn.height / 2 } : this.middle())
        if (!ok) throw new CommandError(`No command "${id}". list_commands shows them all.`)
        return { ran: id, fromExtension: known }
      }
      case 'list_commands':
        return {
          commands: [
            ...menuSections(app).flat().map((e) => ({ id: e.id, label: e.label, ...(e.keys ? { keys: e.keys } : {}), available: !e.show || e.show() })),
            ...app.mold.commands().map((c) => ({ id: c.id, label: c.label, fromExtension: true })),
          ],
        }
      case 'zoom_to_fit':
        await simple(() => app.zoomToFit(), this.middle())
        break
      case 'zoom_to_selection':
        await simple(() => app.zoomToSelection())
        break
      case 'zoom_in':
        await simple(() => app.zoomStep(1), this.middle())
        break
      case 'zoom_out':
        await simple(() => app.zoomStep(-1), this.middle())
        break
      case 'reset_zoom':
        await simple(() => app.resetZoom(), this.middle())
        break
      case 'go_to': {
        const ids: string[] = (args.ids ?? []).filter((id: string) => app.board.has(id))
        if (ids.length === 1) await b.act(null, `Going to ${this.title(ids[0])}`, () => app.nav.goToItem(ids[0]))
        else if (ids.length) await b.act(null, `Going to ${ids.length} items`, () => app.nav.goToArea(this.box(ids), this.commonParent(ids)))
        else if (args.region) await b.act(null, 'Going there', () => app.nav.goToArea(args.region as Box, null))
        else throw new CommandError('Pass ids (that exist) or a region.')
        await sleep(app.nav.lastFlightMs || 450)
        if (ids.length) await b.flyTo(this.at(ids) ?? this.middle())
        break
      }
      case 'back':
        await simple(() => app.nav.back(), this.middle())
        break
      case 'dive': {
        const id = need(args.id, 'id')
        const it = this.item(id)
        await b.act(this.at([id]), `Opening ${this.title(id)}`, () => app.diveInto(it.id))
        await sleep(450)
        break
      }
      case 'exit':
        await simple(() => app.exitFocus(), this.middle())
        await sleep(450)
        break
      case 'exit_to':
        await b.act(this.middle(), 'Stepping out', () => app.exitTo(args.id ?? null))
        await sleep(450)
        break
      case 'fullscreen': {
        const id = args.id ? this.item(args.id).id : undefined
        await b.act(id ? this.at([id]) : this.middle(), 'Full screen', () => app.enterFullscreen(id))
        await sleep(450)
        break
      }
      case 'exit_fullscreen':
        await simple(() => app.exitFullscreen(), this.middle())
        break
      case 'select': {
        const ids: string[] = (args.ids ?? []).filter((id: string) => app.board.has(id))
        await b.act(ids.length ? this.at(ids) : null, ids.length ? `Selecting ${ids.length === 1 ? this.title(ids[0]) : ids.length + ' items'}` : 'Clearing the selection', () => app.state.select(ids))
        break
      }
      case 'select_all':
        await simple(() => app.state.select(app.board.ids()), this.middle())
        break
      case 'delete_selection':
        await simple(() => app.deleteSelection())
        break
      case 'make_separate': {
        const ids: string[] = Array.isArray(args.ids) ? args.ids.map(String) : app.selectedItems().map((i) => i.id)
        const ok = await b.act(this.at(ids), 'Making it separate', () => app.nav.separate(ids))
        if (!ok) throw new CommandError('None of those are on other boards.')
        break
      }
      case 'duplicate':
        await simple(() => app.duplicate())
        break
      case 'group':
        await simple(() => app.group())
        break
      case 'ungroup':
        await simple(() => app.ungroup())
        break
      case 'lock':
        await simple(() => app.toggleLock())
        break
      case 'unlock_all':
        await simple(() => app.unlockAll(), this.middle())
        break
      case 'bring_to_front':
        await simple(() => app.bringToFront())
        break
      case 'send_to_back':
        await simple(() => app.sendToBack())
        break
      case 'align':
        await b.act(this.at(this.sel()), `Aligning ${args.to}`, () => app.alignSelection(need(args.to, 'to') as AlignKind))
        break
      case 'distribute':
        await b.act(this.at(this.sel()), 'Spacing evenly', () => app.distributeSelection(args.axis === 'y' ? 'y' : 'x'))
        break
      case 'style':
        await b.act(this.at(this.sel()), 'Restyling', () => this.style(args))
        break
      case 'undo':
        await simple(() => app.undo(), this.middle())
        break
      case 'redo':
        await simple(() => app.redo(), this.middle())
        break
      case 'set_tool': {
        const tool = need(args.tool, 'tool') as ToolId
        if (!TOOL_IDS.includes(tool)) throw new CommandError(`Tools: ${TOOL_IDS.join(', ')}.`)
        await b.act(this.toolButton(tool), `Picking ${tool}`, () => (app.state.tool.value = tool))
        break
      }
      case 'add_doc':
        await simple(() => app.addDoc(), this.middle())
        break
      case 'add_board':
        await simple(() => app.addBoard(), this.middle())
        break
      case 'add_embed': {
        const url = need(args.url, 'url')
        const id = await b.act(this.middle(), 'Embedding', () => app.addEmbed(url))
        if (!id) throw new CommandError("That link can't be embedded.")
        return { ok: true, id, screen: this.screen() }
      }
      case 'type_text': {
        const text = String(need(args.text, 'text'))
        const a = document.activeElement as HTMLElement | null
        if (!a || !(a.isContentEditable || a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') || this.buddy.chat.contains(a))
          throw new CommandError('Nothing is being edited. Dive into a document or note (dive), or double-click a shape, first.')
        const r = a.getBoundingClientRect()
        const sel = window.getSelection()
        const caret = sel?.rangeCount ? sel.getRangeAt(0).getBoundingClientRect() : null
        const where = caret && caret.width + caret.height > 0 ? { x: caret.right + 4, y: caret.bottom } : { x: r.left + 20, y: r.top + 20 }
        await b.act(where, 'Typing', async () => {
          // A few characters at a time, so it reads as typing.
          const chunks = text.match(/[\s\S]{1,12}/g) ?? []
          for (const c of chunks) {
            document.execCommand('insertText', false, c)
            await sleep(chunks.length > 40 ? 5 : 25)
          }
        })
        break
      }
      case 'toggle_grid':
        await simple(() => app.toggleGrid(), this.middle())
        break
      case 'toggle_map':
        await simple(() => app.nav.minimap.toggle(), this.middle())
        break
      case 'search': {
        await b.act({ x: window.innerWidth / 2, y: 90 }, 'Searching', () => app.nav.finder.open('go', { query: args.query ?? '' }))
        break
      }
      case 'follow_connections': {
        const ok = await b.act(args.id && app.board.has(args.id) ? this.at([args.id]) : this.middle(), 'Following connections', () => app.travel.open({ board: args.board ?? app.boardName, id: args.id ?? '' }))
        if (!ok) throw new CommandError('That has no connections to follow: ink, arrows and shapes without text are drawings.')
        break
      }
      case 'close_search':
        await simple(() => app.nav.finder.close(), { x: window.innerWidth / 2, y: 90 })
        break
      case 'bookmark': {
        const bm = await b.act(this.middle(), 'Bookmarking this view', () => app.nav.addBookmark(args.name || undefined))
        return { ok: true, bookmark: { id: bm.id, name: bm.name }, screen: this.screen() }
      }
      case 'go_to_bookmark': {
        const want = String(need(args.name, 'name')).toLowerCase()
        const bm = app.nav.bookmarks.list().find((x) => x.name.toLowerCase() === want || x.id === args.name) ?? app.nav.bookmarks.list().find((x) => x.name.toLowerCase().includes(want))
        if (!bm) throw new CommandError(`No bookmark called "${args.name}". Bookmarks: ${app.nav.bookmarks.list().map((x) => x.name).join(', ') || 'none'}.`)
        await b.act(this.middle(), `Going to ${bm.name}`, () => app.nav.goToBookmark(bm.id))
        await sleep(app.nav.lastFlightMs || 450)
        break
      }
      case 'comment':
        await simple(() => app.comments.commentOnSelection())
        break
      case 'open_library':
        if (!app.library) throw new CommandError('The library is not available here.')
        await simple(() => app.library!.open(), { x: 40, y: 34 })
        await sleep(250)
        break
      case 'close_library':
        await simple(() => app.library?.close(), this.middle())
        break
      case 'open_board': {
        const name = String(need(args.name, 'name'))
        const list = await this.lib().list()
        if (!list.some((x) => x.name === name)) throw new CommandError(`No board called "${name}". Boards: ${list.map((x) => x.name).join(', ')}.`)
        // The page changes to the other board; reply first, then go.
        void b.act({ x: 40, y: 34 }, `Opening ${name}`, () => setTimeout(() => location.assign(boardHref(name)), 600))
        return { ok: true, opening: name, note: 'The tab is switching boards; call get_screen in a second to see it.' }
      }
      case 'new_board': {
        const created = await b.act({ x: 40, y: 34 }, 'New board', () => this.lib().create(String(need(args.name, 'name'))))
        if (args.open) setTimeout(() => location.assign(boardHref(created)), 600)
        else if (app.library?.isOpen) void app.library.refresh()
        return { ok: true, name: created, ...(args.open ? { opening: created } : {}) }
      }
      case 'rename_board': {
        const name = String(need(args.name, 'name'))
        const to = String(need(args.to, 'to'))
        // The board this tab shows: Riff reconnects the tab when its file moves, which would
        // cut this answer off, so answer first and rename it in place a moment later.
        if (name === this.current()) {
          void b.act({ x: 40, y: 34 }, 'Renaming this board', () => setTimeout(() => void app.renameHere(to).catch((e) => app.nav.toast((e as Error).message)), 300))
          return { ok: true, renaming: name, to, note: 'Renaming the open board in place; call get_screen in a second to see its new name.' }
        }
        const done = await b.act({ x: 40, y: 34 }, 'Renaming', () => this.lib().rename(name, to))
        if (app.library?.isOpen) void app.library.refresh()
        return { ok: true, name: done }
      }
      case 'delete_board': {
        const name = String(need(args.name, 'name'))
        if (!app.library) throw new CommandError('The library is not available here.')
        // Through the library screen, so the person sees it go and gets its Undo.
        const remove = async () => {
          if (!app.library!.isOpen) await app.library!.open()
          if (!(await app.library!.remove(name))) throw new CommandError(`Couldn't delete "${name}" (the library says why).`)
        }
        if (name === this.current()) {
          // Deleting the open board disconnects this tab: answer first.
          void b.act({ x: 40, y: 34 }, `Deleting ${name}`, () => setTimeout(() => void remove(), 300))
          return { ok: true, deleting: name, note: 'The library opens with an Undo.' }
        }
        await b.act({ x: 40, y: 34 }, `Deleting ${name}`, remove)
        return { ok: true, deleted: name, note: 'It is in the trash; the library is open and shows an Undo.' }
      }
      case 'export':
        await b.act(this.at(this.sel()) ?? this.middle(), 'Exporting a picture', () => app.exportImage(args.format === 'svg' ? 'svg' : 'png', args.scope === 'all' ? 'all' : 'auto'))
        break
      case 'save_file':
        await simple(() => app.saveToFile(), this.middle())
        break
      case 'shortcuts':
        await simple(() => app.sheet.toggle(), this.middle())
        break
      case 'keys':
        await this.keys(String(need(args.combo, 'combo')))
        break
      case 'pointer':
        return { ok: true, ...(await this.pointer(args)), screen: this.screen() }
    }
    return { ok: true, screen: this.screen() }
  }

  private current(): string {
    return (this.app as any).opts?.boardName
  }

  private lib() {
    const l = (this.app as any).opts?.library
    if (!l) throw new CommandError('The library is not available here.')
    return l as import('../library/store').Library
  }

  private item(id: string): Item {
    const it = this.app.board.get(id)
    if (!it) throw new CommandError(`No item "${id}". Use read_board or find_items for ids.`)
    return it
  }

  private title(id: string) {
    const it = this.app.board.get(id)
    if (!it) return id
    const t = itemTitle(this.app.board, it)
    return t ? `“${t.length > 28 ? t.slice(0, 26) + '…' : t}”` : `the ${it.type}`
  }

  private box(ids: string[]): Box {
    return this.buddy.itemsBox(ids) ?? { x: 0, y: 0, w: 1, h: 1 }
  }

  private commonParent(ids: string[]): string | null {
    const p = ids.map((id) => this.app.board.get(id)?.parentId ?? null)
    return p.every((x) => x === p[0]) ? p[0] : null
  }

  private style(a: Record<string, any>) {
    const app = this.app
    if (a.color) app.setColor(String(a.color))
    if (a.fill) app.setFill(a.fill)
    if (a.kind) app.setShapeKind(a.kind as ShapeKind)
    if (typeof a.size === 'number') app.setStrokeSize(a.size)
    if (a.dash) app.setDash(a.dash)
    if (a.textSize) app.setTextSize(a.textSize as TextSize)
    if (a.align) app.setAlign(a.align)
    if (a.route) app.setRoute(a.route)
    if (a.startHead) app.setHead('start', a.startHead)
    if (a.endHead) app.setHead('end', a.endHead)
  }

  // ------------------------------------------------------------ raw input

  /** Press a key or shortcut, as the person would. */
  async keys(combo: string) {
    const parts = combo.split('+').map((s) => s.trim()).filter(Boolean)
    const keyName = parts.pop() ?? ''
    const mods = new Set(parts.map((p) => p.toLowerCase()))
    const mod = mods.has('cmd') || mods.has('meta') || mods.has('ctrl') || mods.has('mod')
    const { key, code } = keyInfo(keyName)
    const init: KeyboardEventInit = {
      key,
      code,
      bubbles: true,
      cancelable: true,
      shiftKey: mods.has('shift'),
      altKey: mods.has('alt') || mods.has('option'),
      metaKey: mod && isMac(),
      ctrlKey: (mod && !isMac()) || mods.has('control'),
    }
    await this.buddy.act(null, combo, async () => {
      // Typing to the companion isn't where its keys should land: send them to the board
      // (and give the chat its caret back after). A document or search box keeps them.
      const active = document.activeElement as HTMLElement | null
      const inChat = !!active && this.buddy.chat.contains(active)
      if (inChat) this.app.renderer.root.focus({ preventScroll: true })
      const target = inChat ? this.app.renderer.root : (active ?? document.body)
      target.dispatchEvent(new KeyboardEvent('keydown', init))
      await sleep(30)
      target.dispatchEvent(new KeyboardEvent('keyup', init))
      if (inChat && document.activeElement === this.app.renderer.root && this.buddy.chatOpen) active!.focus({ preventScroll: true })
    })
  }

  /** Use the pointer with the current tool: click, double-click, right-click or drag along a path. */
  async pointer(a: Record<string, any>): Promise<Record<string, unknown>> {
    const action = String(a.action ?? 'click')
    const toClient = (p: { x: number; y: number } | [number, number]): Vec => {
      const v = Array.isArray(p) ? { x: p[0], y: p[1] } : p
      return a.screen ? v : this.buddy.toClient(v)
    }
    let pts: Vec[]
    if (a.on) pts = [this.buddy.toClient(center(itemBox(this.item(a.on))))]
    else if (Array.isArray(a.path) && a.path.length) pts = a.path.map(toClient)
    else if (a.at) pts = [toClient(a.at)]
    else throw new CommandError('Pass at, on or path.')
    const mods = { shiftKey: !!a.shift, altKey: !!a.alt, metaKey: !!a.meta && isMac(), ctrlKey: !!a.meta && !isMac() }
    const tool = this.app.state.tool.peek()
    const caption = action === 'drag' ? (tool === 'draw' || tool === 'highlight' ? 'Drawing' : tool === 'select' ? 'Dragging' : `Making a ${tool}`) : action.replace('_', '-')
    const b = this.buddy
    await b.act(pts[0], caption, async () => {
      if (action === 'drag') {
        const path = pts.length === 1 ? [pts[0], pts[0]] : pts
        // Even speed along the path: about 900 px a second, at one point per frame.
        const dense = resample(path, 14)
        fire('pointerdown', dense[0], 1, mods)
        for (const p of dense.slice(1)) {
          await nextFrame()
          b.moveTo(p)
          fire('pointermove', p, 1, mods)
        }
        await nextFrame()
        fire('pointerup', dense[dense.length - 1], 0, mods)
      } else if (action === 'right_click') {
        const t = targetAt(pts[0])
        t?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: pts[0].x, clientY: pts[0].y, button: 2 }))
      } else {
        const n = action === 'double_click' ? 2 : 1
        for (let i = 0; i < n; i++) {
          const t = fire('pointerdown', pts[0], 1, mods)
          await sleep(40)
          fire('pointerup', pts[0], 0, mods, t)
          t?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: pts[0].x, clientY: pts[0].y, detail: i + 1, ...mods }))
          if (n === 2) {
            await sleep(70)
            if (i === 1) t?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: pts[0].x, clientY: pts[0].y, detail: 2, ...mods }))
          }
        }
      }
    })
    return { action, points: pts.length, tool }
  }

  // ------------------------------------------------------------ what's on screen

  /** What the app is showing right now, in words and ids. */
  screen() {
    const app = this.app
    const { state, board, camera } = app
    const v = camera.viewportWorld()
    const r = (n: number) => Math.round(n)
    const focus = state.focus.peek()
    const path = focus ? [...board.ancestors(focus)].reverse().concat(board.get(focus)!).map((i) => ({ id: i.id, type: i.type, title: itemTitle(board, i) })) : []
    const sel = [...state.selection.peek()].map((id) => board.get(id)).filter(Boolean) as Item[]
    const visible = [...app.renderer.index.query(v)].map((id) => board.get(id)).filter((i): i is Item => !!i && i.type !== 'ink' && (i.parentId ?? null) === focus)
    const ptr = this.buddy.boardPointer
    const pw = ptr ? this.buddy.toWorld(ptr) : null
    const under = pw ? app.renderer.hitTest(pw, 6, { includeLocked: true }) : undefined
    return {
      board: (app as any).opts?.boardName,
      library: app.library?.isOpen ? 'open (the board is behind it)' : 'closed',
      insideOf: path,
      page: state.page.peek(),
      fullscreen: state.fullscreen.peek(),
      tool: state.tool.peek(),
      editing: state.editing.peek(),
      selection: sel.map((i) => ({ id: i.id, type: i.type, title: itemTitle(board, i) })),
      view: { x: r(v.x), y: r(v.y), w: r(v.w), h: r(v.h), zoom: Math.round(camera.z * 1000) / 1000 },
      window: { w: window.innerWidth, h: window.innerHeight },
      inView: visible.slice(0, 40).map((i) => ({ id: i.id, type: i.type, title: itemTitle(board, i) })),
      inViewMore: Math.max(0, visible.length - 40),
      personPointer: pw ? { x: r(pw.x), y: r(pw.y), over: under ? { id: under.id, type: under.type, title: itemTitle(board, under) } : null } : null,
      open: {
        search: app.nav.finder.isOpen,
        connections: app.travel.isOpen,
        menu: app.menu.isOpen,
        shortcuts: app.sheet.isOpen,
        comment: app.comments.isOpen,
        grid: state.grid.peek(),
      },
      bookmarks: app.nav.bookmarks.list().map((x) => x.name),
    }
  }

  /** Point at something and say a word about it: "this one". */
  async pointAt(a: { ids?: string[]; at?: Vec; say?: string }) {
    const ids = (a.ids ?? []).filter((id) => this.app.board.has(id))
    const where = ids.length ? this.at(ids) : a.at ? this.buddy.toClient(a.at) : null
    if (!where) throw new CommandError('Pass ids (that exist) or at.')
    const text = a.say?.trim() || 'Here'
    const ms = Math.max(2500, Math.min(8000, text.length * 70))
    // It stays pointing while the agent carries on; it comes back when the agent is done.
    await this.buddy.act(where, text, () => {})
    this.buddy.say(text, 'action', ms)
    return { ok: true, pointedAt: ids.length ? ids : a.at }
  }
}

const boardHref = (name: string) => `${location.pathname}?board=${encodeURIComponent(name)}${new URLSearchParams(location.search).has('live') ? '&live=1' : ''}${viaParam()}`

const center = (b: Box): Vec => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })

const nextFrame = () => new Promise((r) => requestAnimationFrame(r))

/** Points along a path, at most `step` px apart. */
const resample = (pts: Vec[], step: number): Vec[] => {
  const out: Vec[] = [pts[0]]
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]
    const b = pts[i]
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step))
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n })
  }
  return out
}
/** The element under a point, looking through the companion and its conversation (the agent works on the app, not on its own chat). */
/** The element under a point, looking through the companion itself. */
const targetAt = (p: Vec): Element | null => document.elementsFromPoint(p.x, p.y).find((e) => !e.closest('.riff-buddy, .riff-buddy-chat')) ?? null

/** The agent's own pointer id, so it never mixes with the person's mouse. */
const AGENT_POINTER = 4242
let downTarget: Element | null = null

const fire = (type: 'pointerdown' | 'pointermove' | 'pointerup', p: Vec, buttons: number, mods: Record<string, boolean>, target?: Element | null) => {
  const t = target ?? (type === 'pointerdown' ? targetAt(p) : downTarget) ?? targetAt(p)
  if (type === 'pointerdown') downTarget = t
  t?.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y, pointerId: AGENT_POINTER, pointerType: 'mouse', isPrimary: true, button: type === 'pointermove' ? -1 : 0, buttons, pressure: buttons ? 0.5 : 0, ...mods }))
  if (type === 'pointerup') downTarget = null
  return t
}

const KEY_CODES: Record<string, [string, string]> = {
  escape: ['Escape', 'Escape'],
  esc: ['Escape', 'Escape'],
  enter: ['Enter', 'Enter'],
  return: ['Enter', 'Enter'],
  tab: ['Tab', 'Tab'],
  space: [' ', 'Space'],
  backspace: ['Backspace', 'Backspace'],
  delete: ['Delete', 'Delete'],
  left: ['ArrowLeft', 'ArrowLeft'],
  right: ['ArrowRight', 'ArrowRight'],
  up: ['ArrowUp', 'ArrowUp'],
  down: ['ArrowDown', 'ArrowDown'],
  arrowleft: ['ArrowLeft', 'ArrowLeft'],
  arrowright: ['ArrowRight', 'ArrowRight'],
  arrowup: ['ArrowUp', 'ArrowUp'],
  arrowdown: ['ArrowDown', 'ArrowDown'],
  '[': ['[', 'BracketLeft'],
  ']': [']', 'BracketRight'],
  '/': ['/', 'Slash'],
  '?': ['?', 'Slash'],
  "'": ["'", 'Quote'],
  '`': ['`', 'Backquote'],
  '=': ['=', 'Equal'],
  '+': ['+', 'Equal'],
  '-': ['-', 'Minus'],
}

const keyInfo = (name: string): { key: string; code: string } => {
  const k = KEY_CODES[name.toLowerCase()]
  if (k) return { key: k[0], code: k[1] }
  if (/^[a-z]$/i.test(name)) return { key: name.toLowerCase(), code: `Key${name.toUpperCase()}` }
  if (/^[0-9]$/.test(name)) return { key: name, code: `Digit${name}` }
  if (/^f[0-9]{1,2}$/i.test(name)) return { key: name.toUpperCase(), code: name.toUpperCase() }
  return { key: name, code: '' }
}
