import { effect } from '@preact/signals-core'
import { itemBox, type Item } from '../core/board'
import type { Navigator } from './navigator'

/**
 * An item's fields (status, owner, due…) as small labels on its bottom left
 * corner, so what a tracker says about a note shows on the note. The same
 * size at any zoom, and gone when the item is too small to carry them.
 */
export class FieldChips {
  readonly el: HTMLDivElement
  private rows = new Map<string, HTMLDivElement>()
  private items: Item[] | null = null
  private raf = 0

  constructor(
    container: HTMLElement,
    private nav: Navigator,
  ) {
    this.el = document.createElement('div')
    this.el.className = 'riff-links riff-fields'
    container.append(this.el)
    const app = nav.app
    app.board.onChange(() => {
      this.items = null
      this.schedule()
    })
    effect(() => {
      void app.camera.state.value
      void app.camera.viewport.value
      void app.state.focus.value
      void app.state.fullscreen.value
      this.schedule()
    })
  }

  private schedule() {
    this.raf ||= requestAnimationFrame(() => {
      this.raf = 0
      this.update()
    })
  }

  private update() {
    const app = this.nav.app
    this.items ??= app.board.all().filter((i) => i.fields && Object.values(i.fields).some((v) => v !== '' && v !== false))
    const { w: W, h: H } = app.camera.viewport.peek()
    const z = app.camera.z
    const shown = new Set<string>()
    for (const it of this.items) {
      const box = itemBox(it)
      const at = { x: box.x, y: box.y + box.h }
      const p = app.camera.worldToScreen(at)
      const w = box.w * z
      if (w < 90 || p.x + w < 0 || p.x > W || p.y < 0 || p.y > H + 20) continue
      if (app.renderer.hidden(it.id) || !app.renderer.showsAt(it.id, at) || app.renderer.outsideFullscreen(it) || app.renderer.outsidePage(it)) continue
      shown.add(it.id)
      let row = this.rows.get(it.id)
      if (!row) {
        row = document.createElement('div')
        row.className = 'riff-field-row'
        row.dataset.testid = 'fields'
        row.dataset.id = it.id
        this.el.append(row)
        this.rows.set(it.id, row)
      }
      const json = JSON.stringify(it.fields)
      if (row.dataset.key !== json) {
        row.dataset.key = json
        row.replaceChildren(
          ...Object.entries(it.fields!)
            .filter(([, v]) => v !== '' && v !== false)
            .slice(0, 6)
            // A yes says its name; anything else its value.
            .map(([k, v]) => Object.assign(document.createElement('span'), { textContent: v === true ? k : String(v), title: `${k}: ${v}` })),
        )
      }
      // Room is left at the right for the badge of a shared thing.
      row.style.maxWidth = `${Math.round(w - (it.thing ? 60 : 12))}px`
      row.style.transform = `translate(${Math.round(p.x + 6)}px, ${Math.round(p.y)}px) translateY(-50%)`
    }
    for (const [id, row] of this.rows)
      if (!shown.has(id)) {
        row.remove()
        this.rows.delete(id)
      }
  }
}
