import type { Board, Item, ShapeItem } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'
import { Label } from './label'

const SVG = 'http://www.w3.org/2000/svg'
const STROKE = 2.5

/** Rectangle, ellipse or diamond, drawn as SVG so the outline stays crisp at any zoom. */
export class ShapeView implements ItemView {
  readonly el: HTMLElement
  private svg: SVGSVGElement
  private outline: SVGElement | null = null
  private label: Label
  private prev?: ShapeItem

  constructor(item: ShapeItem, board: Board) {
    this.el = baseEl(item)
    this.svg = document.createElementNS(SVG, 'svg')
    this.label = new Label(board, item.id, 'riff-label')
    this.el.append(this.svg, this.label.el)
    this.update(item)
  }

  update(item: Item) {
    const s = item as ShapeItem
    const p = this.prev
    applyFrame(this.el, s, p)
    if (!p || p.kind !== s.kind || p.w !== s.w || p.h !== s.h) this.draw(s)
    if (!p || p.color !== s.color || p.fill !== s.fill || p.kind !== s.kind) {
      this.el.style.setProperty('--c', s.color)
      this.el.dataset.fill = s.fill
    }
    this.label.set(s.text)
    this.prev = s
  }

  private draw(s: ShapeItem) {
    const { w, h } = s
    const i = STROKE / 2
    this.svg.setAttribute('width', String(w))
    this.svg.setAttribute('height', String(h))
    this.svg.setAttribute('viewBox', `0 0 ${w} ${h}`)
    let el: SVGElement
    if (s.kind === 'ellipse') {
      el = document.createElementNS(SVG, 'ellipse')
      el.setAttribute('cx', String(w / 2))
      el.setAttribute('cy', String(h / 2))
      el.setAttribute('rx', String(Math.max(0, w / 2 - i)))
      el.setAttribute('ry', String(Math.max(0, h / 2 - i)))
    } else if (s.kind === 'diamond') {
      el = document.createElementNS(SVG, 'polygon')
      el.setAttribute('points', `${w / 2},${i} ${w - i},${h / 2} ${w / 2},${h - i} ${i},${h / 2}`)
      el.setAttribute('stroke-linejoin', 'round')
    } else {
      el = document.createElementNS(SVG, 'rect')
      el.setAttribute('x', String(i))
      el.setAttribute('y', String(i))
      el.setAttribute('width', String(Math.max(0, w - STROKE)))
      el.setAttribute('height', String(Math.max(0, h - STROKE)))
      el.setAttribute('rx', String(Math.min(8, w / 4, h / 4)))
    }
    el.setAttribute('stroke-width', String(STROKE))
    el.classList.add('outline')
    if (this.outline) this.outline.replaceWith(el)
    else this.svg.append(el)
    this.outline = el
  }

  setEditing(on: boolean) {
    this.el.classList.toggle('editing', on)
    this.label.setEditing(on)
  }

  destroy() {
    this.el.remove()
  }
}
