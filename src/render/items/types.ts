import type { Board, Item } from '../../core/board'

export interface ItemView {
  readonly el: HTMLElement
  update(item: Item): void
  /** Embeds: whether the live content is loaded or a lightweight placeholder shows. */
  setLive?(live: boolean): void
  /** Notes, documents and embeds: whether the content takes pointer and keyboard input. */
  setEditing?(on: boolean): void
  /** Called once zooming stops, for views that draw at screen resolution. */
  zoomSettled?(): void
  destroy(): void
}

export interface ViewContext {
  board: Board
}

export const applyFrame = (el: HTMLElement, item: Item, prev?: Item) => {
  const s = item.s ?? 1
  if (!prev || prev.x !== item.x || prev.y !== item.y || prev.rot !== item.rot || prev.s !== item.s || (item.rot && (prev.w !== item.w || prev.h !== item.h))) {
    // Origin is the top-left corner; rotation turns about the centre.
    let t = `translate(${item.x}px, ${item.y}px)`
    if (item.rot) t += ` translate(${item.w / 2}px, ${item.h / 2}px) rotate(${item.rot}rad) translate(${-item.w / 2}px, ${-item.h / 2}px)`
    if (s !== 1) t += ` scale(${s})`
    el.style.transform = t
  }
  if (!prev || prev.locked !== item.locked) el.classList.toggle('locked', !!item.locked)
  if (!prev || prev.w !== item.w || prev.s !== item.s) el.style.width = item.w / s + 'px'
  if (!prev || prev.h !== item.h || prev.s !== item.s) el.style.height = item.h / s + 'px'
  if (!prev || prev.z !== item.z) el.style.zIndex = String(item.z)
}

export const baseEl = (item: Item) => {
  const el = document.createElement('div')
  el.className = `riff-item riff-${item.type}`
  el.dataset.id = item.id
  return el
}
