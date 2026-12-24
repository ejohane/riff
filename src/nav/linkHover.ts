import { parseItemLink } from '../agent/libraryTools'
import type { Navigator } from './navigator'
import { TYPE_LABEL } from './search'

const LINK = '.riff-item a[href^="riff:"]'

/**
 * Links to things, wherever they are written. While you write a click follows
 * one (dragging across it still selects). Resting on one shows what it leads
 * to: the thing's name now, where it is, and how it starts.
 */
export class LinkHover {
  private card: HTMLDivElement
  private timer = 0
  private over: HTMLElement | null = null

  constructor(
    container: HTMLElement,
    private nav: Navigator,
  ) {
    this.card = document.createElement('div')
    this.card.className = 'riff-linkhover'
    this.card.dataset.testid = 'link-hover'
    this.card.hidden = true
    container.append(this.card)
    const at = (e: Event) => (e.target as Element | null)?.closest?.<HTMLElement>(LINK) ?? null
    document.addEventListener(
      'click',
      (e) => {
        const a = at(e)
        if (!a) return
        // Never as a web address: the browser doesn't know riff://.
        e.preventDefault()
        if (e.button !== 0 || !a.closest('.editing') || !getSelection()?.isCollapsed) return
        e.stopPropagation()
        this.hide()
        nav.follow(a.getAttribute('href')!)
      },
      true,
    )
    document.addEventListener('pointerover', (e) => {
      const a = e.pointerType === 'touch' ? null : at(e)
      if (a === this.over) return
      this.hide()
      this.over = a
      if (a) this.timer = window.setTimeout(() => void this.show(a), 280)
    })
    for (const ev of ['pointerdown', 'wheel', 'keydown'] as const) window.addEventListener(ev, () => this.hide(), { passive: true, capture: true })
  }

  private hide() {
    clearTimeout(this.timer)
    this.over = null
    this.card.hidden = true
  }

  private async show(a: HTMLElement) {
    const ref = parseItemLink(a.getAttribute('href')!)
    if (!ref || !this.nav.app.boards) return
    const t = await this.nav.find({ board: ref.board, id: ref.id ?? '' })
    if (this.over !== a || !a.isConnected) return
    const line = (cls: string, text: string) => Object.assign(document.createElement('div'), { className: cls, textContent: text })
    if (!t) this.card.replaceChildren(line('riff-linkhover-where', 'What this linked to has been deleted'))
    else {
      const where = t.id ? [TYPE_LABEL[t.type], [t.board === this.nav.app.boardName ? 'this board' : t.board, ...t.path].join(' › ')].join(' · ') : 'Board'
      this.card.replaceChildren(line('riff-linkhover-title', t.title), line('riff-linkhover-where', where), ...(t.text ? [line('riff-linkhover-text', t.text)] : []))
    }
    this.card.hidden = false
    const r = a.getClientRects()[0] ?? a.getBoundingClientRect()
    const { offsetWidth: w, offsetHeight: h } = this.card
    const y = r.bottom + 8 + h > innerHeight - 8 ? r.top - h - 8 : r.bottom + 8
    this.card.style.transform = `translate(${Math.round(Math.min(innerWidth - w - 8, Math.max(8, r.left)))}px, ${Math.round(Math.max(8, y))}px)`
  }
}
