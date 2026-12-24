import { effect } from '@preact/signals-core'
import { itemBox, type Item } from '../core/board'
import type { Navigator } from './navigator'
import { itemTitle } from './search'
import type { Place } from '../library/store'

const ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="4" y="4" width="11" height="11" rx="2.5"/><path d="M9 18.5A1.5 1.5 0 0 0 10.5 20H17.5A2.5 2.5 0 0 0 20 17.5V10.5A1.5 1.5 0 0 0 18.5 9"/></svg>'

/**
 * A small badge on every item that is on other boards too, saying how many.
 * Click it to see which, go there, or make this one separate.
 */
export class SharedBadges {
  readonly el: HTMLDivElement
  private panel: HTMLDivElement
  private badges = new Map<string, HTMLButtonElement>()
  private shared: Item[] | null = null
  private places: Record<string, Place[]> = {}
  private raf = 0
  private asking = 0
  private openFor: string | null = null

  constructor(
    container: HTMLElement,
    private nav: Navigator,
  ) {
    this.el = document.createElement('div')
    this.el.className = 'riff-links riff-shared'
    this.panel = document.createElement('div')
    this.panel.className = 'riff-shared-panel'
    this.panel.dataset.testid = 'shared-panel'
    this.panel.hidden = true
    this.panel.addEventListener('pointerdown', (e) => e.stopPropagation())
    this.panel.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Escape') this.close(true)
    })
    container.append(this.el, this.panel)
    const app = nav.app
    app.board.onChange(() => {
      this.shared = null
      this.schedule()
    })
    window.addEventListener('pointerdown', () => this.close())
    effect(() => {
      void app.camera.state.value
      void app.camera.viewport.value
      void app.state.focus.value
      void app.state.fullscreen.value
      void app.state.editing.value
      this.schedule()
    })
  }

  /** Ask again where things are: something was put on a board or taken off one. */
  refresh = async () => {
    const ids = [...this.nav.app.board.thingIds()]
    const n = ++this.asking
    if (!ids.length || !this.nav.app.canShare) return
    const r = await this.nav.app.boards!.places(ids).catch(() => null)
    if (!r || n !== this.asking) return
    this.places = r
    this.schedule()
    if (this.openFor) this.fill()
  }

  private others(it: Item) {
    const here = this.nav.app.boardName
    return (this.places[it.thing!] ?? []).filter((p) => p.board !== here || p.id !== it.id)
  }

  private schedule() {
    this.raf ||= requestAnimationFrame(() => {
      this.raf = 0
      this.update()
    })
  }

  private update() {
    const app = this.nav.app
    if (!this.shared) {
      this.shared = app.board.all().filter((i) => i.thing)
      if (this.shared.some((i) => !this.places[i.thing!])) void this.refresh()
    }
    // Only what is somewhere else as well: the last one left is an ordinary item again.
    const show = new Map(this.shared.map((i) => [i.id, this.others(i)] as const).filter(([, o]) => o.length))
    for (const [id, b] of this.badges)
      if (!show.has(id)) {
        b.remove()
        this.badges.delete(id)
      }
    const { w: W, h: H } = app.camera.viewport.peek()
    const z = app.camera.z
    for (const it of this.shared) {
      const others = show.get(it.id)
      if (!others) continue
      const box = itemBox(it)
      const at = { x: box.x + box.w, y: box.y + box.h }
      const p = app.camera.worldToScreen(at)
      const seen =
        box.w * z >= 60 && p.x > -20 && p.y > -20 && p.x < W + 60 && p.y < H + 20 &&
        !app.renderer.hidden(it.id) && app.renderer.showsAt(it.id, at) && !app.renderer.outsideFullscreen(it) && !app.renderer.outsidePage(it)
      let b = this.badges.get(it.id)
      if (!seen) {
        if (b) b.hidden = true
        continue
      }
      if (!b) {
        b = document.createElement('button')
        b.className = 'riff-shared-badge'
        b.dataset.testid = 'shared-badge'
        b.dataset.id = it.id
        b.innerHTML = ICON + '<span></span>'
        b.addEventListener('pointerdown', (e) => e.stopPropagation())
        b.addEventListener('click', (e) => {
          e.stopPropagation()
          this.openFor === it.id ? this.close() : this.open(it.id)
        })
        this.el.append(b)
        this.badges.set(it.id, b)
      }
      const boards = new Set([...others.map((o) => o.board), app.boardName]).size
      b.querySelector('span')!.textContent = String(others.length + 1)
      b.title = boards > 1 ? `On ${boards} boards. A change here shows on all of them.` : `On this board ${others.length + 1} times. A change to one shows in all of them.`
      b.setAttribute('aria-label', b.title)
      b.hidden = false
      b.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y)}px) translate(-100%, -50%)`
      if (this.openFor === it.id) this.panel.style.transform = `translate(${Math.round(Math.max(8, Math.min(W - 268, p.x - 260)))}px, ${Math.round(Math.max(8, Math.min(H - this.panel.offsetHeight - 8, p.y + 18)))}px)`
    }
    if (this.openFor && !show.has(this.openFor)) this.close()
  }

  /** List where an item is. */
  open(id: string) {
    this.openFor = id
    this.panel.hidden = false
    this.fill()
    this.panel.querySelector('button')?.focus({ preventScroll: true })
    void this.refresh()
  }

  close(refocus = false) {
    if (!this.openFor) return
    this.openFor = null
    this.panel.hidden = true
    if (refocus) this.nav.app.renderer.root.focus({ preventScroll: true })
  }

  private fill() {
    const app = this.nav.app
    const it = app.board.get(this.openFor!)
    if (!it?.thing) return this.close()
    const head = Object.assign(document.createElement('div'), { className: 'riff-shared-head', textContent: 'Also on' })
    const rows = this.others(it).map((p) => {
      const b = document.createElement('button')
      b.dataset.testid = 'shared-place'
      b.dataset.board = p.board
      b.append(Object.assign(document.createElement('b'), { textContent: p.board === app.boardName ? 'This board' : p.board }))
      if (p.path.length) b.append(Object.assign(document.createElement('span'), { textContent: p.path.join(' › ') }))
      b.addEventListener('click', () => {
        this.close()
        p.board === app.boardName ? this.nav.goToItem(p.id) : this.nav.goToBoard(p.board, p.id)
      })
      return b
    })
    const apart = Object.assign(document.createElement('button'), { className: 'riff-shared-apart', textContent: 'Make this one separate' })
    apart.dataset.testid = 'make-separate'
    apart.title = 'Keep what it says now. Changes here no longer show elsewhere.'
    apart.addEventListener('click', () => {
      this.close(true)
      this.nav.separate([it.id])
    })
    this.panel.setAttribute('aria-label', `Where “${itemTitle(app.board, it)}” is`)
    this.panel.replaceChildren(head, ...rows, apart)
    this.schedule()
  }
}
