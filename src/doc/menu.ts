import type { DocBlock } from './blocks'

/**
 * A list of blocks to pick from, in screen space (so it stays readable at any
 * zoom). Used by the / menu and by the format bar's block picker.
 */
export class BlockMenu {
  readonly el: HTMLDivElement
  private items: DocBlock[] = []
  private index = 0
  private onPick: (b: DocBlock) => void = () => {}

  constructor() {
    const el = (this.el = document.createElement('div'))
    el.className = 'riff-docmenu'
    el.dataset.testid = 'doc-menu'
    el.setAttribute('role', 'listbox')
    el.hidden = true
    // Keep the editor's focus and selection while clicking the menu.
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    el.addEventListener('mousedown', (e) => e.preventDefault())
    document.body.append(el)
  }

  get isOpen() {
    return !this.el.hidden
  }

  show(items: DocBlock[], at: { x: number; y: number; above?: number }, onPick: (b: DocBlock) => void, activeId?: string) {
    this.items = items
    this.onPick = onPick
    this.index = Math.max(0, activeId ? items.findIndex((b) => b.id === activeId) : 0)
    this.render()
    this.el.hidden = false
    // Below the caret if it fits, otherwise above it.
    const h = this.el.offsetHeight
    const w = this.el.offsetWidth
    let y = at.y + 6
    if (y + h > window.innerHeight - 8 && at.above !== undefined) y = Math.max(8, at.above - h - 6)
    const x = Math.min(window.innerWidth - w - 8, Math.max(8, at.x))
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(Math.min(y, window.innerHeight - h - 8))}px)`
  }

  hide() {
    this.el.hidden = true
  }

  private render() {
    this.el.replaceChildren()
    if (!this.items.length) {
      const none = document.createElement('div')
      none.className = 'riff-docmenu-empty'
      none.textContent = 'No matching blocks'
      this.el.append(none)
      return
    }
    this.items.forEach((b, i) => {
      const row = document.createElement('button')
      row.type = 'button'
      row.className = 'riff-docmenu-item' + (i === this.index ? ' active' : '')
      row.dataset.block = b.id
      row.setAttribute('role', 'option')
      row.innerHTML = `<span class="riff-docmenu-icon">${b.icon}</span><span class="riff-docmenu-label"></span><kbd></kbd>`
      row.querySelector('.riff-docmenu-label')!.textContent = b.label
      row.querySelector('kbd')!.textContent = b.hint
      row.addEventListener('click', () => this.onPick(b))
      row.addEventListener('pointermove', () => {
        if (this.index !== i) {
          this.index = i
          this.mark()
        }
      })
      this.el.append(row)
    })
  }

  private mark() {
    this.el.querySelectorAll('.riff-docmenu-item').forEach((r, i) => r.classList.toggle('active', i === this.index))
    this.el.querySelectorAll('.riff-docmenu-item')[this.index]?.scrollIntoView({ block: 'nearest' })
  }

  /** Arrow keys, Enter and Escape. Returns whether the key was used. */
  key(e: KeyboardEvent): boolean {
    if (!this.isOpen) return false
    const n = this.items.length
    if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) this.index = n ? (this.index + 1) % n : 0
    else if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) this.index = n ? (this.index - 1 + n) % n : 0
    else if (e.key === 'Enter' || e.key === 'Tab') {
      const b = this.items[this.index]
      if (!b) return false
      this.onPick(b)
      return true
    } else if (e.key === 'Escape') {
      this.hide()
      return true
    } else return false
    this.mark()
    return true
  }
}

let shared: BlockMenu | null = null
export const blockMenu = () => (shared ??= new BlockMenu())
