/**
 * An app on the board runs in a locked-down frame: scripts only, no network,
 * no access to Riff or the page (sandbox without same-origin, plus a content
 * policy). It talks to Riff through one small object, `riff`, that the frame
 * gets before the app's own code:
 *
 *   riff.state             the app's saved state (plain JSON)
 *   riff.setState(patch)   save fields (one undo step; synced; agents see it)
 *   riff.onState(fn)       called now and whenever the state changes: its own
 *                          setState, undo, another tab, an agent
 *   riff.things(query, fn) the notes, documents… a query asks for, now and
 *                          whenever they change; returns how to stop
 *   riff.update(id, {…})   change what one says, its colour or its fields
 *   riff.add({…})          put a new one on the board
 *   riff.show(thing)       take the person to it
 *   riff.onInputs(fn)      what arrows pointing at this app bring
 *   riff.output(value)     what arrows from this app carry to other apps
 *
 * The last six are answered by apps/host.ts. The frame sits inside another
 * one that only Riff writes: a page can't stop a frame it holds from going to
 * another address, unless a policy above the frame says so, and there one can.
 *
 * Like embeds, the frame only runs while the app is on screen and big enough;
 * otherwise a card with its title shows. Double-click to use it.
 */
import type { AppItem, Board, Item } from '../../core/board'
import { defineItemView } from '../itemViews'
import { applyFrame, baseEl, type ItemView } from './types'

const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'"
/** Looking a name up is a way to send it: off, and it can't be turned on again. */
const HEAD = `<meta charset="utf-8"><meta http-equiv="x-dns-prefetch-control" content="off"><meta http-equiv="Content-Security-Policy" content="${POLICY}">`

/** The page the frame loads: the policy, the bridge, then the app's own HTML. */
export const appDocument = (html: string, state: Record<string, unknown>) => {
  const json = JSON.stringify(state ?? {}).replace(/</g, '\\u003c')
  const bridge = `${HEAD}<script>(() => {
  let state = ${json}
  const subs = [], inputSubs = [], watches = new Map(), calls = new Map()
  let inputs = null, seq = 0
  const plain = (v) => JSON.parse(JSON.stringify(v === undefined ? null : v))
  const idOf = (t) => (t && typeof t === 'object' ? t.id : t)
  const riffPage = parent.parent
  const send = (m) => riffPage.postMessage(Object.assign({ riffApp: 1 }, m), '*')
  const report = (e) => send({ error: String((e && e.message) || e) })
  const call = (what, args) => new Promise((ok, no) => {
    const id = ++seq
    calls.set(id, { ok, no })
    send({ call: id, do: what, args: plain(args) })
  })
  window.riff = Object.freeze({
    get state() { return state },
    setState(patch) {
      if (!patch || typeof patch !== 'object') throw new Error('setState takes an object of fields')
      state = Object.assign({}, state, JSON.parse(JSON.stringify(patch)))
      send({ setState: patch })
      for (const fn of subs) try { fn(state) } catch (e) { console.error(e) }
    },
    onState(fn) { subs.push(fn); try { fn(state) } catch (e) { console.error(e) } },
    things(query, fn) {
      if (typeof query === 'function') { fn = query; query = {} }
      if (typeof fn !== 'function') throw new Error('things takes a query and a function to call with the list')
      const id = ++seq
      watches.set(id, fn)
      send({ watch: id, query: plain(query) })
      return () => { watches.delete(id); send({ unwatch: id }) }
    },
    update: (id, patch) => call('update', Object.assign({}, patch, { id: idOf(id) })),
    add: (thing) => call('add', thing),
    show: (t) => call('show', typeof t === 'object' ? { id: t.id, board: t.board } : { id: t }),
    onInputs(fn) {
      inputSubs.push(fn)
      if (inputs) try { fn(inputs) } catch (e) { console.error(e) }
      send({ wantInputs: 1 })
    },
    output(value) { send({ output: value === undefined ? null : plain(value) }) },
  })
  addEventListener('message', (e) => {
    const m = e.data
    if (e.source !== riffPage || !m || !m.riffApp) return
    const run = (fns, ...a) => { for (const fn of fns) try { fn(...a) } catch (err) { console.error(err); report(err) } }
    if (m.state) { state = m.state; run(subs, state) }
    else if (m.rows) { const fn = watches.get(m.rows); if (fn) run([fn], m.list, { allBoards: m.allBoards }) }
    else if (m.inputs) { inputs = m.inputs; run(inputSubs, inputs) }
    else if (m.reply) {
      const c = calls.get(m.reply)
      calls.delete(m.reply)
      if (c) m.error ? c.no(new Error(m.error)) : c.ok(m.value)
    }
  })
  // Peer-to-peer connections aren't covered by the policy: take them away.
  for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) try { delete window[k]; Object.defineProperty(window, k, { value: undefined }) } catch {}
  // Forms have nowhere to go. An app that forgets to say so would be stopped for trying to leave.
  addEventListener('submit', (e) => e.preventDefault())
  HTMLFormElement.prototype.submit = () => {}
  // Esc leaves the app, as it leaves a document.
  addEventListener('keydown', (e) => { if (e.key === 'Escape') send({ escape: 1 }) })
  addEventListener('error', (e) => report(e.message))
  addEventListener('unhandledrejection', (e) => report(e.reason))
  send({ hello: 1 })
})()</script>`
  // Riff's own head comes first, always, so the policy is in the real <head>
  // before any of the app's markup. The app's own <!doctype>, <html> and <head>
  // after it still work: the parser folds them into this document.
  return `<!doctype html><html><head>${bridge}<style>html,body{margin:0;font:14px system-ui,sans-serif}</style></head>${html}`
}

const SANDBOX = 'allow-scripts allow-forms allow-modals'
const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** The frame around the app's: nothing but Riff's policy, which holds for wherever the app's frame tries to go. */
const outerDocument = (inner: string) => `<!doctype html><html><head>${HEAD}<style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%;display:block}</style></head><body><script>
  // The app's own page loads once. Again means it tried to leave.
  let loads = 0
  const loaded = () => { if (++loads > 1) parent.postMessage({ riffApp: 1, left: 1 }, '*') }
</script><iframe sandbox="${SANDBOX}" referrerpolicy="no-referrer" onload="loaded()" srcdoc="${attr(inner)}"></iframe></body></html>`

/** What an app can say to Riff. All of it is the app's word: check it. */
export interface AppMessage {
  setState?: Record<string, unknown>
  escape?: number
  error?: string
  hello?: number
  watch?: number
  unwatch?: number
  query?: unknown
  call?: number
  do?: string
  args?: unknown
  output?: unknown
  wantInputs?: number
}

/** What Riff does for apps beyond their own state. Set once by the App. */
export interface AppServices {
  message(view: AppView, m: AppMessage): void
  stopped(view: AppView): void
}
let services: AppServices | null = null
export const setAppServices = (s: AppServices) => (services = s)

const views = new Set<AppView>()
let listening = false
const listen = () => {
  if (listening) return
  listening = true
  addEventListener('message', (e) => {
    if (!e.source || !e.data || e.data.riffApp !== 1) return
    for (const v of views) {
      if (e.source === v.appWindow) return v.onMessage(e.data)
      if (e.source === v.frameWindow) return void (e.data.left && v.leftPage())
    }
  })
}

export class AppView implements ItemView {
  readonly el: HTMLElement
  private bar: HTMLDivElement
  private body: HTMLDivElement
  private card: HTMLDivElement
  private frame: HTMLIFrameElement | null = null
  private prev?: AppItem
  private live = false
  /** The state as the frame last knew it, so its own changes aren't sent back to it. */
  private frameState = ''
  /** The state its page was written with. */
  private loadedState = ''
  /** The last error the app reported, shown on its bar. */
  lastError = ''

  constructor(
    item: AppItem,
    private board: Board,
  ) {
    listen()
    this.el = baseEl(item)
    this.bar = document.createElement('div')
    this.bar.className = 'riff-app-bar'
    this.body = document.createElement('div')
    this.body.className = 'riff-app-body'
    this.card = document.createElement('div')
    this.card.className = 'riff-app-card'
    this.body.append(this.card)
    this.el.append(this.bar, this.body)
    this.update(item)
  }

  update(item: Item) {
    const a = item as AppItem
    const p = this.prev
    applyFrame(this.el, a, p)
    if (!p || p.title !== a.title) {
      this.bar.textContent = a.title || 'Untitled app'
      this.card.textContent = a.title || 'Untitled app'
    }
    this.prev = a
    // New HTML gets a fresh start, even after the old page was stopped.
    if (p && p.html !== a.html && this.live) return this.load()
    if (!this.frame) return
    if (!p || p.state !== a.state) {
      const json = JSON.stringify(a.state ?? {})
      if (json !== this.frameState) {
        this.frameState = json
        this.post({ state: a.state ?? {} })
      }
    }
  }

  private load() {
    if (!this.prev) return
    this.dropFrame()
    this.el.classList.add('live')
    this.card.textContent = this.prev.title || 'Untitled app'
    delete this.bar.dataset.error
    this.makeFrame()
  }

  private makeFrame() {
    const a = this.prev!
    const f = document.createElement('iframe')
    f.setAttribute('sandbox', SANDBOX)
    // Riff's frame can't leave either.
    let loads = 0
    f.addEventListener('load', () => ++loads > 1 && this.frame === f && this.leftPage())
    f.referrerPolicy = 'no-referrer'
    f.title = a.title || 'App'
    this.frameState = this.loadedState = JSON.stringify(a.state ?? {})
    f.srcdoc = outerDocument(appDocument(a.html, a.state))
    this.frame = f
    this.body.append(f)
    views.add(this)
  }

  private dropFrame() {
    if (!this.frame) return
    views.delete(this)
    services?.stopped(this)
    this.frame.remove()
    this.frame = null
    this.ask(null)
  }

  get item() {
    return this.prev
  }
  get frameWindow() {
    return this.frame?.contentWindow ?? null
  }
  /** The app's own frame, inside Riff's. */
  get appWindow() {
    return this.frame?.contentWindow?.[0] ?? null
  }

  post(m: object) {
    this.appWindow?.postMessage({ riffApp: 1, ...m }, '*')
  }

  /** Show, or take away, the question whether this app may read the person's other boards. */
  ask(allow: (() => void) | null) {
    this.el.querySelector('.riff-app-ask')?.remove()
    if (!allow) return
    const q = Object.assign(document.createElement('div'), { className: 'riff-app-ask', textContent: 'Wants to read all your boards' })
    const yes = Object.assign(document.createElement('button'), { textContent: 'Allow' })
    yes.dataset.testid = 'app-allow'
    for (const ev of ['pointerdown', 'dblclick']) yes.addEventListener(ev, (e) => e.stopPropagation())
    yes.addEventListener('click', (e) => (e.stopPropagation(), allow()))
    q.append(yes)
    this.bar.after(q)
  }

  /** The app tried to leave its page: take the frame down and say so. */
  leftPage() {
    this.dropFrame()
    this.el.classList.remove('live')
    this.error('it tried to open another page, so it was stopped')
    this.card.textContent = `${this.prev?.title || 'Untitled app'} was stopped: it tried to open another page.`
  }

  onMessage(m: AppMessage) {
    const a = this.prev
    if (!a) return
    if (m.setState && typeof m.setState === 'object') {
      const cur = this.board.get(a.id)
      if (cur?.type !== 'app') return
      const state = { ...cur.state, ...m.setState }
      this.frameState = JSON.stringify(state)
      // Each change the app makes is its own undo step.
      this.board.stopCapturing()
      this.board.update(a.id, { state })
      this.board.stopCapturing()
    } else if (m.escape) {
      this.el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    } else if (m.error) this.error(String(m.error).slice(0, 500))
    else if (m.hello) {
      // Changed between writing the page and its start.
      const json = JSON.stringify(a.state ?? {})
      if (json !== this.loadedState) this.post({ state: a.state ?? {} })
    } else services?.message(this, m)
  }

  error(message: string) {
    this.lastError = message
    this.bar.dataset.error = message
    this.bar.title = `This app hit an error: ${message}`
  }

  get isLive() {
    return this.live
  }

  setLive(live: boolean) {
    if (live === this.live) return
    this.live = live
    if (live) {
      this.makeFrame()
      this.el.classList.add('live')
    } else {
      this.dropFrame()
      this.el.classList.remove('live')
    }
  }

  setEditing(on: boolean) {
    this.el.classList.toggle('editing', on)
    if (on) (this.frame?.focus(), this.appWindow?.focus())
  }

  destroy() {
    this.setLive(false)
    this.el.remove()
  }
}

// The app's view, added like any item type's.
defineItemView('app', (item, ctx) => new AppView(item as AppItem, ctx.board))
