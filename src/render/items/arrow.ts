import type { ArrowItem, Board, Item } from '../../core/board'
import { arrowGeometry, arrowHeadSvg, dashArray, headInset, type ArrowHead } from '../../core/arrows'
import type { Vec } from '../../core/geom'
import { applyFrame, baseEl, type ItemView } from './types'
import { Label } from './label'

const SVG = 'http://www.w3.org/2000/svg'

/** Pull `tip` back towards `from` by `d`, so the line ends inside a filled head. */
const inset = (from: Vec, tip: Vec, d: number): Vec => {
  if (!d) return tip
  const len = Math.hypot(tip.x - from.x, tip.y - from.y) || 1
  return { x: tip.x - ((tip.x - from.x) / len) * d, y: tip.y - ((tip.y - from.y) / len) * d }
}

/** Build the SVG markup for an arrow in world coordinates. Shared with export. */
export const arrowSvg = (ar: ArrowItem) => {
  const route = ar.route ?? 'straight'
  const bend = ar.bend ?? 0
  const axis = ar.axis ?? 'x'
  const sh = (ar.startHead ?? 'none') as ArrowHead
  const eh = (ar.endHead ?? 'none') as ArrowHead
  // Shorten the drawn line under filled heads; the geometry used for heads stays the same.
  const g = arrowGeometry({ a: ar.a, b: ar.b, route, bend, axis })
  const a = inset(g.startFrom, ar.a, headInset(sh, ar.size))
  const b = inset(g.endFrom, ar.b, headInset(eh, ar.size))
  const line = a === ar.a && b === ar.b ? g : arrowGeometry({ a, b, route, bend, axis })
  const da = dashArray(ar.dash, ar.size)
  const body = `<path d="${line.d}" fill="none"${da ? ` stroke-dasharray="${da}"` : ''}/>`
  const heads = arrowHeadSvg(sh, g.startFrom, ar.a, ar.size, ar.color) + arrowHeadSvg(eh, g.endFrom, ar.b, ar.size, ar.color)
  return { body, heads, mid: g.mid }
}

/** A straight, curved or elbow arrow or line, with an optional label at its middle. */
export class ArrowView implements ItemView {
  readonly el: HTMLElement
  private svg: SVGSVGElement
  private g: SVGGElement
  private label: Label
  private prev?: ArrowItem

  constructor(item: ArrowItem, board: Board) {
    this.el = baseEl(item)
    this.svg = document.createElementNS(SVG, 'svg')
    this.g = document.createElementNS(SVG, 'g')
    this.svg.append(this.g)
    this.label = new Label(board, item.id, 'riff-arrow-label')
    this.el.append(this.svg, this.label.el)
    this.update(item)
  }

  update(item: Item) {
    const ar = item as ArrowItem
    applyFrame(this.el, ar, this.prev)
    this.svg.setAttribute('width', String(ar.w))
    this.svg.setAttribute('height', String(ar.h))
    this.svg.setAttribute('viewBox', `${ar.x} ${ar.y} ${ar.w} ${ar.h}`)
    this.svg.setAttribute('stroke', ar.color)
    this.svg.setAttribute('stroke-width', String(ar.size))
    const { body, heads, mid } = arrowSvg(ar)
    this.g.innerHTML = body + heads
    this.label.el.style.left = mid.x - ar.x + 'px'
    this.label.el.style.top = mid.y - ar.y + 'px'
    this.label.el.style.color = ar.color
    this.label.el.style.fontSize = (ar.fontSize ?? 16) + 'px'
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
