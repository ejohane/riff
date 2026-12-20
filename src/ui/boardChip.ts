/**
 * The board button, top left: the Riff logo opens the library, and the board's
 * name is its title, which you click to rename in place. Enter or clicking away
 * keeps the new name, Esc puts the old one back. A name that can't be used
 * (taken, empty) says why under the field and keeps you editing.
 */
import { RIFF_ICON_SMALL } from './brand'

export interface BoardChipOptions {
  openLibrary: () => void
  /** Rename the open board. Resolves to the name it got; throws with a readable message when it can't. */
  rename: (to: string) => Promise<string>
}

export class BoardChip {
  readonly el: HTMLDivElement
  private name: string
  private title: HTMLButtonElement
  private input: HTMLInputElement | null = null
  private error: HTMLDivElement
  private saving = false

  constructor(
    name: string,
    private opts: BoardChipOptions,
  ) {
    this.name = name
    const el = (this.el = document.createElement('div'))
    el.className = 'riff-boardchip'
    el.dataset.testid = 'board-chip'
    // The board underneath never sees presses meant for the button.
    el.addEventListener('pointerdown', (e) => e.stopPropagation())

    const logo = document.createElement('button')
    logo.className = 'riff-boardchip-logo'
    logo.dataset.testid = 'board-library'
    logo.title = 'All boards (Cmd+O)'
    logo.setAttribute('aria-label', 'All boards')
    logo.innerHTML = RIFF_ICON_SMALL
    logo.addEventListener('click', () => opts.openLibrary())

    const title = (this.title = document.createElement('button'))
    title.className = 'riff-boardchip-title'
    title.dataset.testid = 'board-title'
    title.title = 'Rename board'
    title.textContent = name
    title.addEventListener('click', () => this.edit())

    this.error = document.createElement('div')
    this.error.className = 'riff-boardchip-error'
    this.error.setAttribute('role', 'alert')
    this.error.hidden = true

    el.append(logo, title, this.error)
  }

  get editing() {
    return !!this.input
  }

  setName(name: string) {
    this.name = name
    this.title.textContent = name
  }

  /** Start renaming: the title becomes a field holding the name, all of it selected. */
  edit() {
    if (this.input) return
    const input = (this.input = document.createElement('input'))
    input.className = 'riff-boardchip-input'
    input.dataset.testid = 'board-title-input'
    input.value = this.name
    input.spellcheck = false
    input.setAttribute('aria-label', 'Board name')
    input.maxLength = 120
    input.addEventListener('input', () => {
      this.fit(input)
      this.showError('')
    })
    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') {
        e.preventDefault()
        void this.commit()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        this.finish()
      }
    })
    input.addEventListener('blur', () => {
      if (!this.saving) void this.commit(true)
    })
    this.el.classList.add('editing')
    this.title.replaceWith(input)
    this.fit(input)
    input.focus({ preventScroll: true })
    input.select()
  }

  /** The field grows and shrinks with the name, so the button keeps its shape. */
  private fit(input: HTMLInputElement) {
    const probe = (BoardChip.probe ??= document.createElement('span'))
    probe.className = 'riff-boardchip-probe'
    probe.textContent = input.value || ' '
    this.el.append(probe)
    // Text width, plus the field's padding (8 + 8) and a caret's worth of room.
    input.style.width = `${Math.ceil(probe.getBoundingClientRect().width) + 20}px`
    probe.remove()
  }
  private static probe?: HTMLSpanElement

  private async commit(blurred = false) {
    const input = this.input
    if (!input || this.saving) return
    const raw = input.value
    if (raw.replace(/\s+/g, ' ').trim() === this.name) return this.finish()
    this.saving = true
    input.readOnly = true
    try {
      const to = await this.opts.rename(raw)
      this.saving = false
      this.setName(to)
      this.finish()
    } catch (e) {
      this.saving = false
      input.readOnly = false
      // Clicked away with a name that can't be used: keep the old one rather than trap the person.
      if (blurred) {
        this.finish()
        return
      }
      this.showError((e as Error).message || "Couldn't rename the board.")
      input.focus({ preventScroll: true })
      input.select()
    }
  }

  private finish() {
    const input = this.input
    if (!input) return
    this.input = null
    this.showError('')
    this.el.classList.remove('editing')
    input.replaceWith(this.title)
    // Back to the board, so shortcuts work again straight away.
    ;(document.querySelector('.riff-viewport') as HTMLElement | null)?.focus({ preventScroll: true })
  }

  private showError(msg: string) {
    this.error.textContent = msg
    this.error.hidden = !msg
  }
}
