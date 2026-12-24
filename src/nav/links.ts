import { effect } from '@preact/signals-core'
import { itemBox, type Item } from '../core/board'
import type { Navigator } from './navigator'
import { NAV_ICONS } from './navigator'

/**
 * A small badge on the corner of every item that links somewhere, naming
 * where it goes. Click it to follow the link. Badges sit above the board in
 * screen space, so they stay the same size at any zoom.
 */
export class LinkBadges {
  readonly el: HTMLDivElement
  private badges = new Map<string, HTMLButtonElement>()
  private linked: Item[] | null = null
  private raf = 0

  constructor(
    container: HTMLElement,
    private nav: Navigator,
  ) {
    this.el = document.createElement('div')
    this.el.className = 'riff-links'
    container.append(this.el)
    const app = nav.app
    app.board.onChange(() => {
      this.linked = null
      this.schedule()
    })
    nav.bookmarks.onChange(() => {
      this.linked = null
      this.schedule()
    })
    effect(() => {
      void app.camera.state.value
      void app.camera.viewport.value
      void app.state.focus.value
      void app.state.fullscreen.value
      void app.state.editing.value
      this.schedule()
    })
  }

  /** A name it shows was looked up. */
  refresh() {
    this.schedule()
  }

  private schedule() {
    if (this.raf) return
    this.raf = requestAnimationFrame(() => {
      this.raf = 0
      this.update()
    })
  }

  private update() {
    const app = this.nav.app
    if (!this.linked) {
      this.linked = app.board.all().filter((i) => i.link)
      for (const [id, b] of this.badges) {
        if (!this.linked.some((i) => i.id === id)) {
          b.remove()
          this.badges.delete(id)
        }
      }
    }
    const { w: W, h: H } = app.camera.viewport.peek()
    const z = app.camera.z
    for (const it of this.linked) {
      let b = this.badges.get(it.id)
      const box = itemBox(it)
      const tr = app.camera.worldToScreen({ x: box.x + box.w, y: box.y })
      const show =
        box.w * z >= 24 &&
        tr.x > -40 && tr.y > -40 && tr.x - box.w * z < W + 40 && tr.y < H + 40 &&
        !app.renderer.hidden(it.id) &&
        app.renderer.showsAt(it.id, { x: box.x + box.w, y: box.y }) &&
        !app.renderer.outsideFullscreen(it) &&
        !app.renderer.outsidePage(it) &&
        app.state.editing.peek() !== it.id
      if (!show) {
        if (b) b.hidden = true
        continue
      }
      if (!b) {
        b = document.createElement('button')
        b.className = 'riff-link-badge'
        b.dataset.testid = 'link-badge'
        b.dataset.id = it.id
        b.addEventListener('pointerdown', (e) => e.stopPropagation())
        b.addEventListener('click', (e) => {
          e.stopPropagation()
          const cur = app.board.get(it.id)
          if (cur?.link) this.nav.follow(cur.link)
        })
        this.el.append(b)
        this.badges.set(it.id, b)
      }
      const t = this.nav.linkTarget(it.link!)
      const key = `${t.label}|${t.missing}`
      if (b.dataset.key !== key) {
        b.dataset.key = key
        b.innerHTML = NAV_ICONS.link + '<span></span>'
        b.querySelector('span')!.textContent = t.label.length > 28 ? t.label.slice(0, 27) + '…' : t.label
        b.title = t.missing ? 'The place this linked to has been deleted' : `Go to ${t.label}`
        b.classList.toggle('missing', t.missing)
      }
      b.hidden = false
      b.style.transform = `translate(${Math.round(tr.x)}px, ${Math.round(tr.y)}px) translate(-100%, -50%)`
    }
  }

  /** A ring that settles around an item once you arrive at it. */
  pulse(id: string, delayMs: number) {
    const app = this.nav.app
    const ring = document.createElement('div')
    ring.className = 'riff-arrive'
    ring.dataset.testid = 'arrive'
    this.el.append(ring)
    const t0 = performance.now()
    const step = () => {
      const it = app.board.get(id)
      const t = performance.now() - t0
      if (!it || t > delayMs + 1400) return ring.remove()
      const b = itemBox(it)
      const a = app.camera.worldToScreen({ x: b.x, y: b.y })
      const c = app.camera.worldToScreen({ x: b.x + b.w, y: b.y + b.h })
      ring.style.transform = `translate(${a.x - 6}px, ${a.y - 6}px)`
      ring.style.width = c.x - a.x + 12 + 'px'
      ring.style.height = c.y - a.y + 12 + 'px'
      if (t >= delayMs && !ring.classList.contains('on')) ring.classList.add('on')
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }
}
