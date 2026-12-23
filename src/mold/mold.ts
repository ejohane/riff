/**
 * Riff, molded by you: settings and extensions from your ~/.riff folder.
 *
 * Riff's local server watches the folder and sends its contents here whenever
 * a file changes; this applies the settings and (re)loads extensions on the
 * spot, without a reload. An extension that fails is switched off by itself
 * and named at the top of the board. ?safe in the address turns all of it off.
 */
import type { App } from '../app'
import type { Item } from '../core/board'
import { LOCAL_ORIGIN } from '../core/board'
import { STROKE_SIZES, type ToolId } from '../core/state'
import { applyOps, type BoardOp } from '../agent/boardTools'
import { isHosted } from '../sync/hosted'
import { menuSections, type Entry } from '../ui/menu'
import { defineItemType, itemTypeNamed, removeItemType, type ItemTypeSpec } from '../core/itemTypes'
import { defineItemView, removeItemView } from '../render/itemViews'
import { MountedView, type MountedItem } from '../render/items/custom'
import { COLOR_VARS, keyMatches, parseKeys, parseSettings, showKeys, type Settings } from './settings'
import './mold.css'

/** What the server sends: see server/riffHome.ts. */
interface HomeState {
  dir: string
  safe: boolean
  settings: string | null
  /** style.css, or null. */
  css?: string | null
  extensions: { name: string; version: string; code: string | null; error: string | null }[]
  history: boolean
  rev: number
}

export interface Command {
  id: string
  label: string
  /** A default key, like "Mod+Shift+K". settings.json shortcuts win over it. */
  keys?: string
  /** Hide the command when this says no (e.g. nothing selected). */
  when?: () => boolean
  /** Also a button on the toolbar: true, a short text or emoji, or an <svg> icon. */
  button?: boolean | string
  run: () => unknown
}

interface Loaded {
  name: string
  version: string
  url: string
  commands: Map<string, Command>
  /** Item types it added. */
  types: Set<string>
  /** CSS it added with riff.addStyle. */
  styles: HTMLStyleElement[]
  cleanup: (() => void) | null
}

/** What an extension passes to riff.addItemType. */
export interface ItemTypeInput extends Omit<ItemTypeSpec, 'svg'> {
  /**
   * Draw one item into `el` (it is already sized and placed). Return update()
   * to redraw when the item changes, editing(on) for when you double-click
   * into it, and destroy() to clean up.
   */
  mount(el: HTMLElement, item: Item, ctx: ItemContext): MountedItem | void
  svg?: ItemTypeSpec['svg']
}

/** What a mounted item can do to itself. */
export interface ItemContext {
  id: string
  /** Change fields of the item's data (one undo step each, unless inside a command). */
  setData(patch: Record<string, unknown>): void
  /** The item as it is now. */
  get(): Item | undefined
}

export type ExtensionStatus = { name: string; state: 'on' | 'off' | 'failed'; error?: string }

const TOOLS: ToolId[] = ['select', 'draw', 'highlight', 'eraser', 'hand', 'shape', 'arrow', 'line', 'text', 'note', 'comment']

const plain = <T>(v: T): T => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)))

export class Mold {
  /** Talking to a Riff server that has a ~/.riff folder. */
  connected = false
  /** Settings and extensions are switched off (?safe, or RIFF_SAFE=1). */
  safe = new URLSearchParams(location.search).has('safe')
  dir = '~/.riff'
  settings: Settings = {}
  /** Extensions by file name, as they stand. For the tests and the proof page. */
  readonly status = new Map<string, ExtensionStatus>()
  private loaded = new Map<string, Loaded>()
  /** A version that failed stays off until the file changes. */
  private failedVersion = new Map<string, string>()
  private appliedSettings: string | null | undefined = undefined
  private lastState: HomeState | null = null
  private syncing: Promise<void> = Promise.resolve()
  private notices: HTMLDivElement
  private events: EventSource | null = null
  private history: HistoryPanel | null = null
  /** Bumps after each change is applied, for the tests. */
  rev = 0

  private container: HTMLElement

  constructor(
    private app: App,
    container: HTMLElement,
  ) {
    this.notices = document.createElement('div')
    this.notices.className = 'riff-notices'
    this.notices.dataset.testid = 'notices'
    this.notices.addEventListener('pointerdown', (e) => e.stopPropagation())
    container.append(this.notices)
    this.container = container
    window.addEventListener('error', (e) => this.blame(e.error ?? e.message, e.filename))
    window.addEventListener('unhandledrejection', (e) => this.blame(e.reason))
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && this.history?.isOpen) {
          e.stopImmediatePropagation()
          this.history.close()
        }
      },
      true,
    )
  }

  async start() {
    if (!isHosted()) return
    let first: HomeState
    try {
      const r = await fetch('/riff/home', { cache: 'no-store' })
      if (!r.ok) return
      first = await r.json()
    } catch {
      return
    }
    this.connected = true
    this.dir = first.dir
    await this.apply(first, true)
    this.events = new EventSource('/riff/home/events')
    this.events.onmessage = (m) => {
      try {
        void this.apply(JSON.parse(m.data), false)
      } catch {}
    }
    // The server came back (restarted): fetch again in case something changed meanwhile.
    this.events.onopen = () => {
      if (this.lastState) void fetch('/riff/home', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((s) => s && this.apply(s, false))
    }
  }

  private apply(state: HomeState, first: boolean, force = false): Promise<void> {
    // One change at a time, in order.
    this.syncing = this.syncing.then(() => this.applyNow(state, first, force))
    return this.syncing
  }

  private async applyNow(state: HomeState, first: boolean, force: boolean) {
    if (this.lastState && state.rev <= this.lastState.rev && !first && !force) return
    this.lastState = state
    if (state.safe) this.safe = true
    if (this.safe) {
      this.showSafeNotice(state.safe)
      this.rev++
      this.report(state.rev)
      return
    }
    // Settings.
    if (state.settings !== this.appliedSettings) {
      const { settings, problems } = parseSettings(state.settings)
      this.settings = settings
      this.applySettings(settings)
      this.settingsProblems = problems
      if (problems.length) this.notice('settings', 'warn', `settings.json: ${problems.join(' ')}`, [])
      else this.dismiss('settings')
      if (!first && this.appliedSettings !== undefined) this.toast('Settings updated')
      this.appliedSettings = state.settings
    }
    this.applyCss(state.css ?? null)
    // Extensions.
    const disabled = new Set(this.settings.disabled ?? [])
    const files = new Map(state.extensions.map((f) => [f.name, f]))
    for (const [name, l] of this.loaded) {
      const f = files.get(name)
      if (!f || f.version !== l.version || disabled.has(name)) {
        this.unload(name)
        if (!f) {
          this.status.delete(name)
          this.dismiss(`ext:${name}`)
          if (!first) this.toast(`Removed ${name}`)
        }
      }
    }
    // Files that are gone: forget them, failures included.
    for (const name of [...this.status.keys()])
      if (!files.has(name)) {
        this.status.delete(name)
        this.failedVersion.delete(name)
        this.dismiss(`ext:${name}`)
      }
    for (const f of state.extensions) {
      if (disabled.has(f.name)) {
        this.status.set(f.name, { name: f.name, state: 'off' })
        this.dismiss(`ext:${f.name}`)
        continue
      }
      if (this.loaded.has(f.name)) continue
      if (this.failedVersion.get(f.name) === f.version) continue
      if (f.error || !f.code) {
        this.fail(f.name, f.version, f.error ?? 'It could not be read.')
        continue
      }
      const was = this.status.get(f.name)?.state
      if (await this.load(f.name, f.version, f.code)) {
        this.dismiss(`ext:${f.name}`)
        if (!first) this.toast(was === 'on' ? `Reloaded ${f.name}` : `Loaded ${f.name}`)
      }
    }
    // style.css stays last, whatever the extensions added.
    if (this.cssEl?.isConnected) document.head.append(this.cssEl)
    this.refreshShortcutSheet()
    this.refreshButtons()
    // Riff's own parts may have moved: comments pinned on them follow.
    window.dispatchEvent(new Event('riff-chrome'))
    this.rev++
    // A moment later, so an item that fails while first drawing is counted.
    window.setTimeout(() => this.report(state.rev), 150)
  }

  // Settings -----------------------------------------------------------------

  private applySettings(s: Settings) {
    const root = document.documentElement
    if (s.theme === 'dark') root.dataset.theme = 'dark'
    else delete root.dataset.theme
    if (s.toolbar && s.toolbar !== 'bottom') root.dataset.toolbar = s.toolbar
    else delete root.dataset.toolbar
    for (const [key, cssVar] of Object.entries(COLOR_VARS)) {
      const v = s.colors?.[key as keyof typeof COLOR_VARS]
      if (v) root.style.setProperty(cssVar, v)
      else root.style.removeProperty(cssVar)
    }
    const d = s.defaults
    const st = this.app.state
    if (d?.color) st.color.value = d.color
    if (d?.stroke) st.strokeSize.value = STROKE_SIZES[d.stroke]
    if (d?.fill) st.fill.value = d.fill
    if (d?.dash) st.dash.value = d.dash
    if (d?.textSize) st.textSize.value = d.textSize
    if (d?.shape) st.shapeKind.value = d.shape
    if (d?.route) st.route.value = d.route
  }

  // Extensions ---------------------------------------------------------------

  private async load(name: string, version: string, code: string): Promise<boolean> {
    const url = URL.createObjectURL(new Blob([`${code}\n//# sourceURL=riff-extension:///${name}`], { type: 'text/javascript' }))
    const l: Loaded = { name, version, url, commands: new Map(), types: new Set(), styles: [], cleanup: null }
    this.loaded.set(name, l)
    try {
      const mod = await import(/* @vite-ignore */ url)
      const init = mod.default
      if (typeof init !== 'function') throw new Error('It should export a default function: export default function (riff) { … }')
      const ret = await init(this.api(l))
      if (typeof ret === 'function') l.cleanup = ret
      // Switched off while loading (one of its items failed to draw).
      await Promise.resolve()
      if (this.loaded.get(name) !== l) {
        try {
          if (typeof ret === 'function') ret()
        } catch {}
        return false
      }
      this.status.set(name, { name, state: 'on' })
      return true
    } catch (e) {
      this.unload(name)
      this.fail(name, version, message(e))
      return false
    }
  }

  private unload(name: string) {
    const l = this.loaded.get(name)
    if (!l) return
    this.loaded.delete(name)
    try {
      l.cleanup?.()
    } catch {}
    // Its items stay on the board, as placeholders, until it is back.
    for (const t of l.types) {
      removeItemView(t)
      removeItemType(t)
    }
    for (const st of l.styles) st.remove()
    URL.revokeObjectURL(l.url)
  }

  private fail(name: string, version: string, why: string) {
    this.failedVersion.set(name, version)
    this.status.set(name, { name, state: 'failed', error: why })
    this.notice(`ext:${name}`, 'error', `${name} failed and is switched off: ${why}`, [
      {
        label: 'Try again',
        run: () => {
          this.failedVersion.delete(name)
          this.dismiss(`ext:${name}`)
          if (this.lastState) void this.apply(this.lastState, false, true)
        },
      },
    ])
  }

  /** An item of this extension's type threw while drawing: switch the extension off. */
  private drawFailed(l: Loaded, e: unknown) {
    if (this.loaded.get(l.name) !== l) return
    // After this frame: the renderer is in the middle of drawing.
    queueMicrotask(() => {
      if (this.loaded.get(l.name) !== l) return
      this.unload(l.name)
      this.fail(l.name, l.version, `an item failed to draw: ${message(e)}`)
      this.refreshShortcutSheet()
      this.refreshButtons()
      if (this.lastState) this.report(this.lastState.rev)
    })
  }

  /** An error nobody caught: if it came from an extension, switch that extension off. */
  private blame(err: unknown, filename?: string) {
    const where = `${filename ?? ''}\n${err instanceof Error ? err.stack ?? '' : ''}`
    for (const l of this.loaded.values()) {
      if (where.includes(l.url) || where.includes(`riff-extension:///${l.name}`)) {
        this.unload(l.name)
        this.fail(l.name, l.version, message(err))
        this.refreshShortcutSheet()
        this.refreshButtons()
        if (this.lastState) this.report(this.lastState.rev)
        return
      }
    }
  }

  /** What an extension gets: version 0, small on purpose. */
  private api(l: Loaded) {
    const app = this.app
    const board = app.board
    return Object.freeze({
      version: 0,
      addCommand: (c: Command) => {
        if (!c || typeof c.id !== 'string' || !c.id || typeof c.label !== 'string' || typeof c.run !== 'function')
          throw new Error('addCommand needs { id, label, run }.')
        if (c.keys && !parseKeys(c.keys)) throw new Error(`"${c.keys}" isn't a key combination Riff understands. Try "Mod+Shift+K".`)
        for (const other of this.loaded.values()) if (other !== l && other.commands.has(c.id)) throw new Error(`The command id "${c.id}" is already used by ${other.name}.`)
        l.commands.set(c.id, { ...c })
      },
      addItemType: (input: ItemTypeInput) => {
        if (!input || typeof input.mount !== 'function') throw new Error('addItemType needs { type, label, mount(el, item, ctx) }.')
        const { mount, ...spec } = input
        const owner = [...this.loaded.values()].find((o) => o !== l && o.types.has(spec.type))
        if (owner) throw new Error(`The item type "${spec.type}" is already added by ${owner.name}.`)
        defineItemType(spec as ItemTypeSpec)
        l.types.add(spec.type)
        defineItemView(spec.type, (item) => {
          const ctx: ItemContext = {
            id: item.id,
            setData: (patch) => {
              const cur = board.get(item.id)
              if (cur?.type !== 'custom') return
              const data: Record<string, unknown> = { ...cur.data }
              for (const [k, v] of Object.entries(patch ?? {})) v === null || v === undefined ? delete data[k] : (data[k] = v)
              // Each change from inside an item is its own undo step.
              board.stopCapturing()
              board.update(item.id, { data })
              board.stopCapturing()
            },
            get: () => {
              const it = board.get(item.id)
              return it && plain(it)
            },
          }
          return new MountedView(item, (el, it) => mount(el, it, ctx), (e) => this.drawFailed(l, e))
        })
        // A command to add one, in the menu and in search.
        l.commands.set(`add-${spec.type}`, { id: `add-${spec.type}`, label: `Add ${spec.label.toLowerCase()}`, run: () => void app.addCustom(spec.type) })
      },
      add: (type: string, opts: { x?: number; y?: number; data?: Record<string, unknown> } = {}) => {
        if (!itemTypeNamed(type)) throw new Error(`No item type "${type}". Add it first with riff.addItemType.`)
        return app.addCustom(type, opts.data ?? {}, opts.x !== undefined && opts.y !== undefined ? { x: opts.x, y: opts.y } : undefined)
      },
      setData: (id: string, patch: Record<string, unknown>) => {
        const cur = board.get(id)
        if (cur?.type !== 'custom') throw new Error(`"${id}" isn't an extension's item.`)
        const data: Record<string, unknown> = { ...cur.data }
        for (const [k, v] of Object.entries(patch ?? {})) v === null || v === undefined ? delete data[k] : (data[k] = v)
        board.update(id, { data })
      },
      items: (): Item[] => board.all().map(plain),
      selection: (): Item[] => app.selectedItems().map(plain),
      get: (id: string): Item | undefined => {
        const it = board.get(id)
        return it && plain(it)
      },
      update: (id: string, patch: Partial<Item>) => {
        if (!board.get(id)) throw new Error(`No item "${id}".`)
        const { id: _id, type: _type, ...rest } = (patch ?? {}) as Partial<Item>
        board.update(id, rest)
      },
      apply: (ops: BoardOp[]) => applyOps(board, ops, LOCAL_ORIGIN),
      select: (ids: string[]) => app.state.select(ids.filter((id) => board.has(id))),
      zoomToFit: () => app.zoomToFit(),
      zoomToSelection: () => app.zoomToSelection(),
      connections: async (id = '', board = app.boardName) => {
        const [a] = (await app.boards?.around([{ board, id }], { name: app.boardName, board: app.board }, 60)) ?? []
        return a ? a.near.map((n) => ({ ...n.thing, why: n.why })) : []
      },
      followConnections: (id = '', board = app.boardName) => void app.travel.open({ board, id }),
      notify: (text: string) => this.toast(String(text)),
      addStyle: (css: string) => {
        const st = document.createElement('style')
        st.dataset.riffExtension = l.name
        st.textContent = String(css)
        // Before ~/.riff/style.css, which always has the last word.
        document.head.insertBefore(st, this.cssEl?.isConnected ? this.cssEl : null)
        l.styles.push(st)
      },
    })
  }

  // Commands -----------------------------------------------------------------

  /** Every command your extensions added. */
  commands(): (Command & { source: string })[] {
    const out: (Command & { source: string })[] = []
    for (const l of this.loaded.values()) for (const c of l.commands.values()) out.push({ ...c, source: l.name })
    return out
  }

  /** The key a command answers to: from settings.json first, else its own. */
  keysFor(id: string): string | undefined {
    for (const [k, v] of Object.entries(this.settings.shortcuts ?? {})) if (v === id) return k
    return this.commands().find((c) => c.id === id)?.keys
  }

  private visible(c: Command) {
    try {
      return !c.when || !!c.when()
    } catch {
      return false
    }
  }

  /** For the right-click menu. */
  menuEntries(): Entry[] {
    if (this.safe) return []
    return this.commands().map((c) => {
      const keys = this.keysFor(c.id)
      return { id: `ext-${c.id}`, label: c.label, keys: keys ? showKeys(keys) : undefined, show: () => this.visible(c), run: () => void this.runCommand(c.id) }
    })
  }

  /** Commands whose name matches, for search (Cmd+K). */
  findCommands(q: string): { id: string; label: string; keys?: string; run: () => void }[] {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean)
    if (!terms.length) return []
    const all: { id: string; label: string; keys?: string; run: () => void }[] = []
    for (const c of this.commands())
      if (this.visible(c)) all.push({ id: c.id, label: c.label, keys: this.keysFor(c.id), run: () => void this.runCommand(c.id) })
    for (const sec of menuSections(this.app))
      for (const e of sec) if ((!e.show || e.show()) && e.id !== 'settings-history') all.push({ id: e.id, label: e.label, keys: undefined, run: e.run })
    return all.filter((c) => terms.every((t) => c.label.toLowerCase().includes(t))).slice(0, 6)
  }

  /** Run any command by id: yours, "tool:<name>", or a built-in menu entry. False when there is no such command here. */
  runCommand(id: string): boolean {
    const mine = this.commands().find((c) => c.id === id)
    if (mine) {
      if (!this.visible(mine)) return true
      const board = this.app.board
      board.stopCapturing()
      try {
        let result: unknown
        // Everything a command changes is one undo step.
        board.transact(() => (result = mine.run()))
        if (result && typeof (result as Promise<unknown>).then === 'function')
          (result as Promise<unknown>).catch((e) => this.commandFailed(mine, e)).finally(() => board.stopCapturing())
      } catch (e) {
        this.commandFailed(mine, e)
      }
      board.stopCapturing()
      return true
    }
    if (id.startsWith('tool:')) {
      const t = id.slice(5) as ToolId
      if (!TOOLS.includes(t)) return false
      this.app.state.tool.value = t
      return true
    }
    for (const sec of menuSections(this.app))
      for (const e of sec)
        if (e.id === id) {
          if (!e.show || e.show()) e.run()
          return true
        }
    return false
  }

  private commandFailed(c: Command & { source: string }, e: unknown) {
    this.notice(`cmd:${c.id}`, 'error', `“${c.label}” (${c.source}) failed: ${message(e)}`, [])
  }

  /** Your keys, checked before Riff's own. True when one matched. */
  handleKey(e: KeyboardEvent): boolean {
    if (this.safe || !this.connected) return false
    const bindings: [string, string][] = Object.entries(this.settings.shortcuts ?? {})
    for (const c of this.commands()) if (c.keys) bindings.push([c.keys, c.id])
    for (const [keys, id] of bindings) {
      const combo = parseKeys(keys)
      if (!combo || !keyMatches(e, combo)) continue
      e.preventDefault()
      if (!this.runCommand(id)) this.notice(`key:${keys}`, 'warn', `settings.json: ${keys} is set to "${id}", but there is no such command.`, [])
      return true
    }
    return false
  }

  /** Commands with button: on the toolbar, after Riff's own buttons. */
  private refreshButtons() {
    const bar = this.container.querySelector('.riff-toolbar')
    if (!bar) return
    let group = bar.querySelector<HTMLDivElement>('.riff-yours')
    const mine = this.safe ? [] : this.commands().filter((c) => c.button)
    if (!mine.length) return void group?.remove()
    if (!group) {
      group = document.createElement('div')
      group.className = 'riff-yours'
      group.dataset.testid = 'your-buttons'
      bar.append(group)
    }
    group.replaceChildren(
      ...mine.map((c) => {
        const b = document.createElement('button')
        b.className = 'riff-btn riff-your-btn'
        b.dataset.testid = `your-${c.id}`
        const keys = this.keysFor(c.id)
        b.title = keys ? `${c.label} (${showKeys(keys)})` : c.label
        b.setAttribute('aria-label', c.label)
        const face = typeof c.button === 'string' ? c.button.trim() : ''
        if (face.startsWith('<svg')) b.innerHTML = face
        else b.textContent = face || c.label.slice(0, 2)
        b.addEventListener('pointerdown', (e) => e.stopPropagation())
        b.addEventListener('click', () => void this.runCommand(c.id))
        return b
      }),
    )
  }

  /** Tell the server what came of this version of the folder, for agents that changed it. */
  private report(rev: number) {
    const extensions = [...this.status.values()].map((x) => ({ name: x.name, state: x.state, ...(x.error ? { error: x.error } : {}) }))
    void fetch('/riff/home/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rev, settingsProblems: this.settingsProblems, extensions }) }).catch(() => {})
  }

  private settingsProblems: string[] = []
  private appliedCss: string | null | undefined = undefined
  private cssEl: HTMLStyleElement | null = null

  /** ~/.riff/style.css, on top of Riff's own styles. */
  private applyCss(css: string | null) {
    if (css === this.appliedCss) return
    this.appliedCss = css
    if (!css) return void (this.cssEl?.remove(), (this.cssEl = null))
    if (!this.cssEl) {
      this.cssEl = document.createElement('style')
      this.cssEl.dataset.testid = 'your-style'
    }
    this.cssEl.textContent = css
    // Last in the head, so it wins over Riff's own (and extensions') CSS.
    document.head.append(this.cssEl)
  }

  private refreshShortcutSheet() {
    const rows: [string, string][] = []
    const seen = new Set<string>()
    for (const c of this.commands()) {
      seen.add(c.id)
      const k = this.keysFor(c.id)
      rows.push([c.label, k ? showKeys(k) : 'menu'])
    }
    for (const [k, id] of Object.entries(this.settings.shortcuts ?? {})) if (!seen.has(id)) rows.push([id.startsWith('tool:') ? `${id.slice(5)} tool` : id, showKeys(k)])
    this.app.sheet?.setYours(rows)
  }

  // History ------------------------------------------------------------------

  openHistory() {
    // Made on first use, so the page has no hidden dialog until then.
    this.history ??= new HistoryPanel(this.container, this)
    void this.history.open()
  }

  // Notices ------------------------------------------------------------------

  notice(key: string, kind: 'error' | 'warn' | 'info', text: string, actions: { label: string; run: () => void }[], ttl = 0) {
    let el = this.notices.querySelector<HTMLDivElement>(`[data-key="${CSS.escape(key)}"]`)
    if (!el) {
      el = document.createElement('div')
      el.dataset.key = key
      this.notices.append(el)
    }
    el.className = `riff-notice ${kind}`
    el.dataset.testid = `notice-${kind}`
    const span = document.createElement('span')
    span.textContent = text
    el.replaceChildren(span)
    for (const a of actions) {
      const b = document.createElement('button')
      b.textContent = a.label
      b.addEventListener('click', a.run)
      el.append(b)
    }
    if (!ttl) {
      const x = document.createElement('button')
      x.className = 'x'
      x.setAttribute('aria-label', 'Dismiss')
      x.textContent = '✕'
      x.addEventListener('click', () => this.dismiss(key))
      el.append(x)
    } else {
      const mine = el
      window.setTimeout(() => mine.isConnected && mine.dataset.key === key && mine.remove(), ttl)
    }
  }

  dismiss(key: string) {
    this.notices.querySelector(`[data-key="${CSS.escape(key)}"]`)?.remove()
  }

  toast(text: string) {
    this.notice(`toast:${Date.now()}:${Math.random()}`, 'info', text, [], 2600)
  }

  private showSafeNotice(fromServer: boolean) {
    this.notice(
      'safe',
      'warn',
      fromServer
        ? `Safe mode: Riff was started with RIFF_SAFE=1, so the settings and extensions in ${this.dir} are off.`
        : `Safe mode: the settings and extensions in ${this.dir} are off.`,
      [
        { label: 'Settings history', run: () => this.openHistory() },
        ...(fromServer
          ? []
          : [
            {
              label: 'Turn them back on',
              run: () => {
                const u = new URL(location.href)
                u.searchParams.delete('safe')
                location.href = u.href
              },
            },
          ]),
      ],
    )
  }
}

const message = (e: unknown) => (e instanceof Error ? e.message : typeof e === 'string' ? e : JSON.stringify(e)) || 'unknown error'

const ago = (at: number) => {
  const s = Math.max(0, (Date.now() - at) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** Every recorded version of ~/.riff, newest first, with a way back to each. */
class HistoryPanel {
  readonly el: HTMLDivElement
  private list: HTMLDivElement
  isOpen = false

  constructor(
    container: HTMLElement,
    private mold: Mold,
  ) {
    this.el = document.createElement('div')
    this.el.className = 'riff-sheet-backdrop'
    this.el.hidden = true
    this.el.dataset.testid = 'settings-history'
    const card = document.createElement('div')
    card.className = 'riff-sheet riff-history'
    card.setAttribute('role', 'dialog')
    card.setAttribute('aria-label', 'Settings history')
    const header = document.createElement('header')
    const h2 = document.createElement('h2')
    h2.textContent = 'Settings history'
    const close = document.createElement('button')
    close.className = 'riff-btn'
    close.setAttribute('aria-label', 'Close')
    close.textContent = '✕'
    close.addEventListener('click', () => this.close())
    header.append(h2, close)
    const sub = document.createElement('p')
    sub.className = 'riff-history-sub'
    sub.textContent = `Every change to ${mold.dir}, whoever made it. Going back is itself recorded, so it can be undone too.`
    this.list = document.createElement('div')
    this.list.className = 'riff-history-list'
    card.append(header, sub, this.list)
    this.el.append(card)
    this.el.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      if (e.target === this.el) this.close()
    })
    container.append(this.el)
  }

  async open() {
    this.isOpen = true
    this.el.hidden = false
    ;(this.el.querySelector('.riff-history-sub') as HTMLElement).textContent =
      `Every change to ${this.mold.dir}, whoever made it. Going back is itself recorded, so it can be undone too.`
    this.list.textContent = 'Loading…'
    try {
      const r = await fetch('/riff/home/history', { cache: 'no-store' })
      this.render(await r.json())
    } catch (e) {
      this.list.textContent = `Couldn't load the history: ${message(e)}`
    }
  }

  close() {
    this.isOpen = false
    this.el.hidden = true
  }

  private render(h: { enabled: boolean; entries: { id: string; at: number; message: string }[]; error?: string }) {
    this.list.replaceChildren()
    if (h.error) return void (this.list.textContent = h.error)
    if (!h.enabled) return void (this.list.textContent = 'No history: Riff records changes with git, and git is not installed on this computer.')
    h.entries.forEach((e, i) => {
      const row = document.createElement('div')
      row.className = 'riff-history-row'
      row.dataset.testid = 'history-row'
      const what = document.createElement('div')
      const msg = document.createElement('b')
      msg.textContent = e.message
      const when = document.createElement('small')
      when.textContent = i === 0 ? `${ago(e.at)} · now` : ago(e.at)
      what.append(msg, when)
      row.append(what)
      if (i > 0) {
        const b = document.createElement('button')
        b.textContent = 'Go back to this'
        b.dataset.testid = 'history-restore'
        b.addEventListener('click', async () => {
          b.disabled = true
          b.textContent = 'Going back…'
          try {
            const r = await fetch('/riff/home/history', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ restore: e.id }) })
            const out = await r.json()
            if (!r.ok) throw new Error(out.error ?? r.statusText)
            this.render(out)
            this.mold.toast(`Went back to “${e.message}”`)
          } catch (err) {
            b.disabled = false
            b.textContent = 'Go back to this'
            this.mold.notice('history', 'error', `Couldn't go back: ${message(err)}`, [])
          }
        })
        row.append(b)
      }
      this.list.append(row)
    })
  }
}
