import type { ArrowItem, Board, Item } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'
import { Label } from './label'

const SVG = 'http://www.w3.org/2000/svg'

export const arrowHeadPoints = (from: { x: number; y: number }, tip: { x: number; y: number }, size: number) => {
  const ang = Math.atan2(tip.y - from.y, tip.x - from.x)
  const len = 10 + size * 2.4
  const spread = 0.45
  const p1 = { x: tip.x - Math.cos(ang - spread) * len, y: tip.y - Math.sin(ang - spread) * len }
  const p2 = { x: tip.x - Math.cos(ang + spread) * len, y: tip.y - Math.sin(ang + spread) * len }
  return `${p1.x},${p1.y} ${tip.x},${tip.y} ${p2.x},${p2.y}`
}

/** A straight arrow or line, with an optional label at its middle. */
export class ArrowView implements ItemView {
  readonly el: HTMLElement
  private svg: SVGSVGElement
  private line: SVGLineElement
  private headStart: SVGPolylineElement
  private headEnd: SVGPolylineElement
  private label: Label
  private prev?: ArrowItem

  constructor(item: ArrowItem, board: Board) {
    this.el = baseEl(item)
    this.svg = document.createElementNS(SVG, 'svg')
    this.line = document.createElementNS(SVG, 'line')
    this.headStart = document.createElementNS(SVG, 'polyline')
    this.headEnd = document.createElementNS(SVG, 'polyline')
    this.svg.append(this.line, this.headStart, this.headEnd)
    this.label = new Label(board, item.id, 'riff-arrow-label')
    this.el.append(this.svg, this.label.el)
    this.update(item)
  }

  update(item: Item) {
    const ar = item as ArrowItem
    applyFrame(this.el, ar, this.prev)
    const a = { x: ar.a.x - ar.x, y: ar.a.y - ar.y }
    const b = { x: ar.b.x - ar.x, y: ar.b.y - ar.y }
    this.svg.setAttribute('width', String(ar.w))
    this.svg.setAttribute('height', String(ar.h))
    this.svg.setAttribute('viewBox', `0 0 ${ar.w} ${ar.h}`)
    this.svg.setAttribute('stroke', ar.color)
    this.svg.setAttribute('stroke-width', String(ar.size))
    this.line.setAttribute('x1', String(a.x))
    this.line.setAttribute('y1', String(a.y))
    this.line.setAttribute('x2', String(b.x))
    this.line.setAttribute('y2', String(b.y))
    this.headEnd.style.display = ar.endHead === 'arrow' ? '' : 'none'
    this.headStart.style.display = ar.startHead === 'arrow' ? '' : 'none'
    if (ar.endHead === 'arrow') this.headEnd.setAttribute('points', arrowHeadPoints(a, b, ar.size))
    if (ar.startHead === 'arrow') this.headStart.setAttribute('points', arrowHeadPoints(b, a, ar.size))
    this.label.el.style.left = (a.x + b.x) / 2 + 'px'
    this.label.el.style.top = (a.y + b.y) / 2 + 'px'
    this.label.el.style.color = ar.color
    this.label.set(ar.text ?? '')
    this.prev = ar
  }

  setEditing(on: boolean) {
    this.el.classList.toggle('editing', on)
    this.label.setEditing(on)
  }

  destroy() {
    this.el.remove()
  }
}
