/**
 * Views for item types from extensions (~/.riff/extensions), and the
 * placeholder an item shows when its extension isn't loaded. The placeholder
 * never changes the item, so its data is still there when the extension is.
 */
import type { CustomItem, Item } from '../../core/board'
import { applyFrame, baseEl, type ItemView } from './types'

/** What an extension's `mount` returns. */
export interface MountedItem {
  update?(item: Item): void
  editing?(on: boolean): void
  destroy?(): void
}
export type Mount = (el: HTMLElement, item: Item) => MountedItem | void

const plain = <T>(v: T): T => structuredClone(v)

export class MountedView implements ItemView {
  readonly el: HTMLElement
  private body: HTMLDivElement
  private handle: MountedItem = {}
  private prev?: Item

  constructor(
    item: Item,
    mount: Mount,
    private fail: (e: unknown) => void,
  ) {
    this.el = baseEl(item)
    this.el.classList.add('riff-ext')
    this.body = document.createElement('div')
    this.body.className = 'riff-ext-body'
    this.el.append(this.body)
    applyFrame(this.el, item)
    this.prev = item
    try {
      this.handle = mount(this.body, plain(item)) || {}
    } catch (e) {
      this.broken(e)
    }
  }

  private broken(e: unknown) {
    this.handle = {}
    this.body.replaceChildren(Object.assign(document.createElement('div'), { className: 'riff-ext-error', textContent: `This item failed to draw: ${e instanceof Error ? e.message : String(e)}` }))
    this.fail(e)
  }

  update(item: Item) {
    applyFrame(this.el, item, this.prev)
    this.prev = item
    try {
      this.handle.update?.(plain(item))
    } catch (e) {
      this.broken(e)
    }
  }

  setEditing(on: boolean) {
    this.el.classList.toggle('editing', on)
    try {
      this.handle.editing?.(on)
    } catch (e) {
      this.broken(e)
    }
  }

  destroy() {
    try {
      this.handle.destroy?.()
    } catch {}
    this.el.remove()
  }
}

/** An item whose type isn't known here: says what it needs, keeps its data. */
export class PlaceholderView implements ItemView {
  readonly el: HTMLElement
  private prev?: Item

  constructor(item: Item) {
    this.el = baseEl(item)
    this.el.classList.add('riff-placeholder')
    const name = item.type === 'custom' ? (item as CustomItem).custom : item.type
    const b = document.createElement('b')
    b.textContent = name
    const s = document.createElement('span')
    s.textContent = `Needs the extension that adds “${name}” items`
    this.el.append(b, s)
    this.update(item)
  }

  update(item: Item) {
    applyFrame(this.el, item, this.prev)
    this.prev = item
  }

  destroy() {
    this.el.remove()
  }
}
