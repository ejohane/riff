import type { Board, Item } from '../../core/board'

export interface ItemView {
  readonly el: HTMLElement
  update(item: Item): void
  /** Embeds: whether the live content is loaded or a lightweight placeholder shows. */
  setLive?(live: boolean): void
  /** Notes, documents and embeds: whether the content takes pointer and keyboard input. */
  setEditing?(on: boolean): void
  destroy(): void
}

export interface ViewContext {
  board: Board
}

export const applyFrame = (el: HTMLElement, item: Item, prev?: Item) => {
  if (!prev || prev.x !== item.x || prev.y !== item.y || prev.rot !== item.rot)
    el.style.transform = item.rot ? `translate(${item.x}px, ${item.y}px) rotate(${item.rot}rad)` : `translate(${item.x}px, ${item.y}px)`
  if (!prev || prev.locked !== item.locked) el.classList.toggle('locked', !!item.locked)
  if (!prev || prev.w !== item.w) el.style.width = item.w + 'px'
  if (!prev || prev.h !== item.h) el.style.height = item.h + 'px'
  if (!prev || prev.z !== item.z) el.style.zIndex = String(item.z)
}

export const baseEl = (item: Item) => {
  const el = document.createElement('div')
  el.className = `riff-item riff-${item.type}`
  el.dataset.id = item.id
  return el
}
