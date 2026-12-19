import type { Board, Item, ShapeItem } from '../../core/board'
import { dashArray } from '../../core/arrows'
import { shapePath } from '../../core/shapes'
import { applyFrame, baseEl, type ItemView } from './types'
import { Label } from './label'

const SVG = 'http://www.w3.org/2000/svg'

/** Any shape kind, drawn as one SVG path so the outline stays crisp at any zoom. */
export class ShapeView implements ItemView {
  readonly el: HTMLElement
  private svg: SVGSVGElement
  private outline: SVGPathElement
  private label: Label
  private prev?: ShapeItem

  constructor(item: ShapeItem, board: Board) {
    this.el = baseEl(item)
    this.svg = document.createElementNS(SVG, 'svg')
    this.outline = document.createElementNS(SVG, 'path')
    this.outline.classList.add('outline')
    this.outline.setAttribute('stroke-linejoin', 'round')
    this.outline.setAttribute('stroke-linecap', 'round')
    this.svg.append(this.outline)
    this.label = new Label(board, item.id, 'riff-label')
    this.el.append(this.svg, this.label.el)
    this.update(item)
  }

  update(item: Item) {
    const s = item as ShapeItem
    const p = this.prev
    const size = s.size ?? 2.5
    applyFrame(this.el, s, p)
    if (!p || p.kind !== s.kind || p.w !== s.w || p.h !== s.h || p.size !== s.size) {
      this.svg.setAttribute('width', String(s.w))
      this.svg.setAttribute('height', String(s.h))
      this.svg.setAttribute('viewBox', `0 0 ${s.w} ${s.h}`)
      this.outline.setAttribute('d', shapePath(s.kind, s.w, s.h, size / 2))
      this.outline.setAttribute('stroke-width', String(size))
    }
    if (!p || p.dash !== s.dash || p.size !== s.size) {
      const da = dashArray(s.dash, size)
      if (da) this.outline.setAttribute('stroke-dasharray', da)
      else this.outline.removeAttribute('stroke-dasharray')
    }
    if (!p || p.color !== s.color || p.fill !== s.fill || p.kind !== s.kind) {
      this.el.style.setProperty('--c', s.color)
      this.el.dataset.fill = s.fill
      this.el.dataset.kind = s.kind
    }
    if (!p || p.fontSize !== s.fontSize) this.label.el.style.fontSize = (s.fontSize ?? 18) + 'px'
    if (!p || p.align !== s.align) this.label.el.dataset.align = s.align ?? 'middle'
    this.label.set(s.text)
    this.prev = s
  }

  setEditing(on: boolean) {
    this.el.classList.toggle('editing', on)
    this.label.setEditing(on)
  }

  destroy() {
    this.el.remove()
  }
}
