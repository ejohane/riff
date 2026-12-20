/**
 * An app on the board runs in a locked-down frame: scripts only, no network,
 * no access to Riff, the page or your other boards (sandbox without
 * same-origin, plus a content policy). It talks to Riff through one small
 * object, `riff`, that the frame gets before the app's own code:
 *
 *   riff.state             the app's saved state (plain JSON)
 *   riff.setState(patch)   save fields (one undo step; synced; agents see it)
 *   riff.onState(fn)       called now and whenever the state changes: its own
 *                          setState, undo, another tab, an agent
 *
 * Like embeds, the frame only runs while the app is on screen and big enough;
 * otherwise a card with its title shows. Double-click to use it.
 */
import type { AppItem, Board, Item } from '../../core/board'
import { defineItemView } from '../itemViews'
import { applyFrame, baseEl, type ItemView } from './types'

const POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'"

/** The page the frame loads: the policy, the bridge, then the app's own HTML. */
export const appDocument = (html: string, state: Record<string, unknown>) => {
  const json = JSON.stringify(state ?? {}).replace(/</g, '\\u003c')
  const bridge = `<meta http-equiv="Content-Security-Policy" content="${POLICY}"><script>(() => {
  let state = ${json}
  const subs = []
  const send = (m) => parent.postMessage(Object.assign({ riffApp: 1 }, m), '*')
  window.riff = Object.freeze({
    get state() { return state },
    setState(patch) {
      if (!patch || typeof patch !== 'object') throw new Error('setState takes an object of fields')
      state = Object.assign({}, state, JSON.parse(JSON.stringify(patch)))
      send({ setState: patch })
      for (const fn of subs) try { fn(state) } catch (e) { console.error(e) }
    },
    onState(fn) { subs.push(fn); try { fn(state) } catch (e) { console.error(e) } },
  })
  addEventListener('message', (e) => {
    if (e.source !== parent || !e.data || !e.data.riffApp || !e.data.state) return
    state = e.data.state
    for (const fn of subs) try { fn(state) } catch (err) { console.error(err) }
  })
  // Peer-to-peer connections aren't covered by the policy: take them away.
  for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel']) try { delete window[k]; Object.defineProperty(window, k, { value: undefined }) } catch {}
  // Esc leaves the app, as it leaves a document.
  addEventListener('keydown', (e) => { if (e.key === 'Escape') send({ escape: 1 }) })
  addEventListener('error', (e) => send({ error: String(e.message || e) }))
})()</script>`
  // Riff's own head comes first, always, so the policy is in the real <head>
  // before any of the app's markup. The app's own <!doctype>, <html> and <head>
  // after it still work: the parser folds them into this document.
  return `<!doctype html><html><head><meta charset="utf-8">${bridge}<style>html,body{margin:0;font:14px system-ui,sans-serif}</style></head>${html}`
}

const views = new Map<Window, AppView>()
let listening = false
const listen = () => {
  if (listening) return
  listening = true
  addEventListener('message', (e) => {
    const v = e.source && views.get(e.source as Window)
    if (v && e.data && e.data.riffApp === 1) v.onMessage(e.data)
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
        this.frame.contentWindow?.postMessage({ riffApp: 1, state: a.state ?? {} }, '*')
      }
    }
  }

  private load() {
    if (!this.prev) return
    if (this.frame?.contentWindow) views.delete(this.frame.contentWindow)
    this.frame?.remove()
    this.el.classList.add('live')
    this.card.textContent = this.prev.title || 'Untitled app'
    delete this.bar.dataset.error
    this.makeFrame()
  }

  private makeFrame() {
    const a = this.prev!
    const f = document.createElement('iframe')
    f.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals')
    // Where supported (Chromium), the frame may only ever hold a page that accepts this policy:
    // the app can't navigate itself to another site.
    f.setAttribute('csp', POLICY)
    let loads = 0
    f.addEventListener('load', () => {
      // The app's own page loads once. A second load means it navigated away: stop it.
      if (++loads > 1 && this.frame === f) this.leftPage()
    })
    f.referrerPolicy = 'no-referrer'
    f.title = a.title || 'App'
    this.frameState = JSON.stringify(a.state ?? {})
    f.srcdoc = appDocument(a.html, a.state)
    this.frame = f
    this.body.append(f)
    if (f.contentWindow) views.set(f.contentWindow, this)
  }

  /** The app tried to leave its page: take the frame down and say so. */
  private leftPage() {
    if (this.frame?.contentWindow) views.delete(this.frame.contentWindow)
    this.frame?.remove()
    this.frame = null
    this.el.classList.remove('live')
    this.onMessage({ error: 'it tried to open another page, so it was stopped' })
    this.card.textContent = `${this.prev?.title || 'Untitled app'} was stopped: it tried to open another page.`
  }

  onMessage(m: { setState?: Record<string, unknown>; escape?: number; error?: string }) {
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
    } else if (m.error) {
      this.lastError = m.error
      this.bar.dataset.error = m.error
      this.bar.title = `This app hit an error: ${m.error}`
    }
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
      if (this.frame?.contentWindow) views.delete(this.frame.contentWindow)
      this.frame?.remove()
      this.frame = null
      this.el.classList.remove('live')
    }
  }

  setEditing(on: boolean) {
    this.el.classList.toggle('editing', on)
    if (on) this.frame?.focus()
  }

  destroy() {
    this.setLive(false)
    this.el.remove()
  }
}

// The app's view, added like any item type's.
defineItemView('app', (item, ctx) => new AppView(item as AppItem, ctx.board))
