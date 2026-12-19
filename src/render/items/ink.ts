import type { InkItem, Item } from '../../core/board'
import { inkPath } from '../ink'
import { applyFrame, baseEl, type ItemView } from './types'

const SVG = 'http://www.w3.org/2000/svg'

export class InkView implements ItemView {
  readonly el: HTMLElement
  private svg: SVGSVGElement
  private path: SVGPathElement
  private prev?: InkItem

  constructor(item: InkItem) {
    this.el = baseEl(item)
    this.svg = document.createElementNS(SVG, 'svg')
    this.path = document.createElementNS(SVG, 'path')
    this.svg.append(this.path)
    this.el.append(this.svg)
    this.update(item)
  }

  update(item: Item) {
    const ink = item as InkItem
    const prev = this.prev
    applyFrame(this.el, ink, prev)
    if (!prev || prev.w !== ink.w || prev.h !== ink.h) {
      this.svg.setAttribute('width', String(ink.w))
      this.svg.setAttribute('height', String(ink.h))
      this.svg.setAttribute('viewBox', `0 0 ${ink.w} ${ink.h}`)
    }
    if (!prev || prev.points !== ink.points || prev.size !== ink.size)
      this.path.setAttribute('d', inkPath(ink.points, ink.size, ink.simulatePressure, ink.highlight))
    if (!prev || prev.color !== ink.color) this.path.setAttribute('fill', ink.color)
    if (!prev || prev.highlight !== ink.highlight) this.el.classList.toggle('highlight', !!ink.highlight)
    this.prev = ink
  }

  destroy() {
    this.el.remove()
  }
}
